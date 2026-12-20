import type { APIRoute } from "astro";
import { llmConfig } from "../../lib/server/env";
import { restingSnapshot, routes } from "../../lib/server/llm";
import { monidEvents, monidLog, monidOn, monidPlaces, monidVideos } from "../../lib/server/monid";
import { commonsVideos, eventCards, foodCards, placeStory, sightCards, sourceFailures, stayCards, wikiNear } from "../../lib/server/sources";

export const prerender = false;

// GET /api/health -> tells you (without revealing the key) whether the AI is configured and reachable.
// GET /api/health?probe=1 -> also times every model and data source from wherever the app is hosted.
export const GET: APIRoute = async ({ url }) => {
  const { key, base, model } = llmConfig();
  const out: Record<string, unknown> = {
    keyPresent: !!key,
    keyLength: key?.length ?? 0,
    base,
    model,
    monid: monidOn(),
    models: routes("screen").map((r) => `${r.provider}/${r.model}`),
    resting: restingSnapshot(),
  };
  if (url.searchParams.get("probe")) {
    out.probe = await probe(url.searchParams.get("probe") === "models", Number(url.searchParams.get("monidMs")) || 7000);
    return new Response(JSON.stringify(out, null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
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

const timed = async <T,>(label: string, p: () => Promise<T>, show: (v: T) => unknown, ms = 8000) => {
  const t0 = Date.now();
  try {
    const v = await Promise.race([p(), new Promise<never>((_, no) => setTimeout(() => no(new Error(`over ${ms} ms`)), ms))]);
    return { label, ms: Date.now() - t0, result: show(v) };
  } catch (e) {
    return { label, ms: Date.now() - t0, error: String(e).slice(0, 200) };
  }
};

async function probe(withModels: boolean, monidMs = 7000) {
  const at = { lat: 6.4541, lon: 3.3947 }; // Lagos
  const jobs: Promise<unknown>[] = [
    timed("wikipedia story (Olumo Rock)", () => placeStory("Olumo Rock"), (s) => (s ? { title: s.title, paragraphs: s.paragraphs.length, photos: s.photos.length, nearby: s.nearby.length } : null)),
    timed("wikipedia nearby", () => wikiNear(at.lat, at.lon, 6000, 10), (l) => l.length),
    timed("wikipedia sights (40 nearby)", () => sightCards(at.lat, at.lon, "Nigeria", false), (l) => l.length),
    timed("wikidata dishes", () => foodCards("Nigeria", at), (l) => l.length),
    timed("holidays + festivals", () => eventCards("NG", "Nigeria", "Lagos", at), (l) => l.length),
    timed("commons videos", () => commonsVideos("Lagos Nigeria", 4), (l) => l.map((c) => c.title)),
    timed("openstreetmap stays", () => stayCards(at.lat, at.lon), (l) => l.length, 9000),
  ];
  if (monidOn()) {
    jobs.push(
      timed("monid google events", () => monidEvents("Lagos", "Nigeria", at, monidMs), (l) => l.slice(0, 3).map((c) => `${c.title} · ${c.when ?? ""} · img:${!!c.img}`), monidMs + 500),
      timed("monid google maps hotels", () => monidPlaces("hotels in Lagos, Nigeria", "stay", at, monidMs), (l) => l.slice(0, 3).map((c) => `${c.title} · ${c.blurb} · img:${!!c.img}`), monidMs + 500),
      timed("monid youtube", () => monidVideos("Lagos Nigeria festival", at, monidMs), (l) => l.slice(0, 3).map((c) => `${c.title} · img:${!!c.img}`), monidMs + 500),
    );
  }
  if (withModels) {
    // one tiny request per model: shows which models this key can use right now
    for (const r of routes("screen")) {
      jobs.push(
        timed(`model ${r.provider}/${r.model}`, async () => {
          const res = await fetch(`${r.base}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${r.key}` },
            body: JSON.stringify({ model: r.model, messages: [{ role: "user", content: "Reply with: ok" }], max_tokens: 30 }),
            signal: AbortSignal.timeout(7000),
          });
          return { status: res.status, remainingTokensPerMinute: res.headers.get("x-ratelimit-remaining-tokens"), limit: res.headers.get("x-ratelimit-limit-tokens"), body: res.ok ? "" : (await res.text()).slice(0, 160) };
        }, (v) => v),
      );
    }
  }
  const results = await Promise.all(jobs);
  return { results, monidLog: monidLog.slice(0, 10), sourceFailures: sourceFailures.slice(0, 10) };
}
