import type { APIRoute } from "astro";
import { gatherContext, type ExploreRequest } from "../../lib/server/context";
import { systemPrompt, userPrompt } from "../../lib/server/prompt";
import { fallbackProgram } from "../../lib/server/fallback";
import { llmConfig } from "../../lib/server/env";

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

  const { key, base, model } = llmConfig();
  const enc = new TextEncoder();

  const streamText = (text: string) =>
    new ReadableStream({
      async start(c) {
        // reveal statement by statement so the UI still streams in
        for (const line of text.split("\n")) {
          c.enqueue(enc.encode(line + "\n"));
          await new Promise((r) => setTimeout(r, 60));
        }
        c.close();
      },
    });

  const head = (mode: string, reason = "") => ({ "Content-Type": "text/plain; charset=utf-8", "X-Theworlder-Mode": mode, ...(reason ? { "X-Theworlder-Reason": reason.replace(/[^\x20-\x7e]/g, " ").slice(0, 160) } : {}) });
  if (!key) return new Response(streamText(await fallbackProgram(req, ctx)), { headers: head("offline", "LLM_API_KEY not found by the server") });

  const messages = [
    { role: "system", content: systemPrompt() },
    ...(req.history ?? []).slice(-4),
    { role: "user", content: userPrompt(req, ctx) },
  ];

  const upstream = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      temperature: 0.7,
      max_tokens: 3500,
      ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
    }),
  }).catch(() => null);

  if (!upstream || !upstream.ok || !upstream.body) {
    const detail = upstream ? await upstream.text().catch(() => "") : "network";
    console.warn("[explore] LLM failed, using fallback:", upstream?.status, detail.slice(0, 300));
    return new Response(streamText(await fallbackProgram(req, ctx)), { headers: head("fallback", `${upstream?.status ?? "network"} ${detail}`) });
  }

  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  const out = new ReadableStream({
    async start(c) {
      let buf = "";
      for (;;) {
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
            if (delta) c.enqueue(enc.encode(delta));
          } catch {}
        }
      }
      c.close();
    },
  });
  return new Response(out, { headers: head("live") });
};
