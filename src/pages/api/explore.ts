import type { APIRoute } from "astro";
import { gatherContext, type ExploreRequest } from "../../lib/server/context";
import { systemPrompt, userPrompt } from "../../lib/server/prompt";
import { fallbackProgram } from "../../lib/server/fallback";
import { env, llmConfig } from "../../lib/server/env";
import { chat, thinkFilter } from "../../lib/server/llm";

export const prerender = false;

// Streams OpenUI Lang as plain text. Any OpenAI-compatible endpoint works
// (Groq by default; OpenUI Gateway, OpenAI, OpenRouter, a local server...).
export const POST: APIRoute = async ({ request }) => {
  let req: ExploreRequest;
  try {
    req = await request.json();
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  let ctx: Awaited<ReturnType<typeof gatherContext>>;
  try {
    ctx = await gatherContext(req);
  } catch (e) {
    return new Response(String(e), { status: 400 });
  }

  const enc = new TextEncoder();

  // a stream the browser may abandon at any time (a new question, closing the journal): every write
  // checks first, so an abandoned answer can never throw inside the server and take it down
  const safeStream = (run: (push: (s: string) => void, isOpen: () => boolean) => Promise<void>, onCancel?: () => void) => {
    let open = true;
    return new ReadableStream({
      async start(c) {
        const push = (s: string) => {
          if (!open || !s) return;
          try {
            c.enqueue(enc.encode(s));
          } catch {
            open = false;
          }
        };
        try {
          await run(push, () => open);
        } catch (e) {
          console.warn("[explore] stream stopped:", String(e).slice(0, 160));
        }
        if (open) {
          open = false;
          try {
            c.close();
          } catch {}
        }
      },
      cancel() {
        open = false;
        onCancel?.();
      },
    });
  };

  const streamText = (text: string) =>
    safeStream(async (push, isOpen) => {
      // reveal statement by statement so the UI still streams in
      for (const line of text.split("\n")) {
        if (!isOpen()) return;
        push(line + "\n");
        await new Promise((r) => setTimeout(r, 45));
      }
    });

  const head = (mode: string, extra: Record<string, string> = {}) => ({
    "Content-Type": "text/plain; charset=utf-8",
    "X-Theworlder-Mode": mode,
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v.replace(/[^\x20-\x7e]/g, " ").slice(0, 200)])),
  });
  const storyNote = ctx.story ? `${ctx.story.photos.length} photos` : req.intent === "detail" ? "not found" : "";

  if (!llmConfig().key && !env("NEBIUS_API_KEY")) {
    return new Response(streamText(await fallbackProgram(req, ctx)), { headers: head("offline", { "X-Theworlder-Reason": "LLM_API_KEY not found by the server", "X-Theworlder-Story": storyNote }) });
  }

  // keep the request small: the last exchange only, with earlier screens reduced to their titles
  const history = (req.history ?? []).slice(-2).map((m) => ({
    role: m.role,
    content: m.role === "assistant" ? summariseProgram(m.content) : String(m.content).slice(0, 300),
  }));
  const messages = [{ role: "system", content: systemPrompt() }, ...history, { role: "user", content: userPrompt(req, ctx) }];

  const got = await chat({ tier: "screen", messages, maxTokens: 2600, stream: true, timeoutMs: 9000, deadline: Date.now() + 14000 });
  const tried = got.attempts.map((a) => `${a.model}:${a.status}`).join(" ");

  if (!got.res) {
    // every model is resting: answer from real data, and say so on the screen
    const program = withBusyNote(await fallbackProgram(req, ctx));
    return new Response(streamText(program), { headers: head("fallback", { "X-Theworlder-Reason": tried || "no model available", "X-Theworlder-Story": storyNote }) });
  }

  const reader = got.res.body!.getReader();
  const dec = new TextDecoder();
  const strip = thinkFilter();
  const out = safeStream(
    async (push, isOpen) => {
      let buf = "";
      while (isOpen()) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const line = p.trim();
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          try {
            const delta = JSON.parse(data).choices?.[0]?.delta?.content;
            if (delta) push(strip(delta));
          } catch {}
        }
      }
      reader.cancel().catch(() => {});
    },
    () => reader.cancel().catch(() => {}),
  );
  return new Response(out, { headers: head("live", { "X-Theworlder-Model": `${got.route.provider}/${got.route.model}`, "X-Theworlder-Tried": tried, "X-Theworlder-Story": storyNote }) });
};

/** "root = Journey("Lagos nights", "...", [...])" → `(showed "Lagos nights")`: enough to continue a thread. */
function summariseProgram(p: string) {
  const m = String(p).match(/root\s*=\s*\w+\(\s*"([^"]{0,80})"/);
  const scenario = String(p).match(/Scenario\(\s*"([^"]{0,200})"/);
  return `(showed a screen titled "${m?.[1] ?? "untitled"}"${scenario ? `; game step: ${scenario[1]}` : ""})`;
}

/** Puts a small "the AI is catching its breath" callout at the top of a data-only screen. */
function withBusyNote(program: string) {
  const lines = program.split("\n");
  const i = lines.findIndex((l) => /^root\s*=\s*Journey\(/.test(l));
  if (i < 0) return program;
  lines[i] = lines[i].replace(/\[\s*/, "[busyNote, ").replace(/\[busyNote, \]/, "[busyNote]");
  lines.push(`busyNote = Callout("Our storyteller is catching its breath, so this page is built straight from open data. Ask again in a minute for the full story.", "tip")`);
  return lines.join("\n");
}
