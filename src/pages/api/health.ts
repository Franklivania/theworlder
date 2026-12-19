import type { APIRoute } from "astro";
import { llmConfig } from "../../lib/server/env";

export const prerender = false;

// GET /api/health -> tells you (without revealing the key) whether the AI is configured and reachable.
export const GET: APIRoute = async () => {
  const { key, base, model } = llmConfig();
  const out: Record<string, unknown> = { keyPresent: !!key, keyLength: key?.length ?? 0, base, model };
  if (key) {
    try {
      const r = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with: ok" }], max_tokens: 20 }),
        signal: AbortSignal.timeout(8000),
      });
      out.status = r.status;
      out.ok = r.ok;
      if (!r.ok) out.error = (await r.text()).slice(0, 300);
    } catch (e) {
      out.ok = false;
      out.error = String(e).slice(0, 200);
    }
  } else {
    out.ok = false;
    out.error = "LLM_API_KEY is not set. Put it in .env next to package.json and restart the dev server.";
  }
  return new Response(JSON.stringify(out, null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
};
