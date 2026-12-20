import { env } from "./env";
import type { Card } from "./sources";

/**
 * Monid (monid.ai): one key and one balance for many live data tools. We use three:
 *   serpapi    /google/events        real upcoming events in a place           ~$0.015 a call
 *   litescrape /google/maps          real places (hotels, restaurants) + photos ~$0.00015 a call
 *   sft        /free/youtube/search  YouTube videos                             free tier
 * Set MONID_API_KEY to turn them on. Without it the app uses its free open-data sources.
 */
const BASE = "https://api.monid.ai/v1";

export const monidOn = () => !!env("MONID_API_KEY");

type Shape = (p: Record<string, unknown>) => Record<string, unknown>;
// endpoints differ in how they take input; the first shape an endpoint accepts is remembered
const SHAPES: Record<"GET" | "POST", Shape[]> = {
  GET: [(p) => ({ queryParams: p }), (p) => p],
  POST: [(p) => p, (p) => ({ body: p }), (p) => ({ queryParams: p })],
};
// the input shapes these endpoints take (checked against the live API on 20 Dec 2026)
const shapeFor = new Map<string, number>([
  ["serpapi/google/events", 0],
  ["litescrape/google/maps", 0],
  ["sft/free/youtube/search", 0],
]);
// a lookup keeps running after a caller stops waiting, so a slow answer still lands in the cache
const inflight = new Map<string, Promise<unknown | null>>();
const BACKGROUND_MS = 20000;
const cache = new Map<string, { t: number; v: unknown }>();
export const monidLog: { at: string; endpoint: string; status: string; ms: number }[] = [];

function log(endpoint: string, status: string, t0: number) {
  monidLog.unshift({ at: new Date().toISOString(), endpoint, status, ms: Date.now() - t0 });
  monidLog.length = Math.min(monidLog.length, 20);
}

type RunOpts = { method: "GET" | "POST"; timeoutMs: number; maxCost: number };

/** Waits up to opts.timeoutMs for an answer; the lookup itself may run on for up to 20 s and fill the cache. */
export async function monidRun(provider: string, endpoint: string, params: Record<string, unknown>, opts: RunOpts): Promise<unknown | null> {
  const key = env("MONID_API_KEY");
  if (!key) return null;
  const ck = `${provider}${endpoint}` + JSON.stringify(params);
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.t < 1000 * 60 * 60) return hit.v;
  let run = inflight.get(ck);
  if (!run) {
    run = runOnce(key, provider, endpoint, params, ck, { ...opts, timeoutMs: Math.max(opts.timeoutMs, BACKGROUND_MS) }).finally(() => inflight.delete(ck));
    inflight.set(ck, run);
  }
  return Promise.race([run, new Promise<null>((ok) => setTimeout(() => ok(null), opts.timeoutMs))]);
}

async function runOnce(key: string, provider: string, endpoint: string, params: Record<string, unknown>, ck: string, opts: RunOpts): Promise<unknown | null> {
  const id = `${provider}${endpoint}`;
  const t0 = Date.now();
  const deadline = t0 + opts.timeoutMs;
  const shapes = SHAPES[opts.method];
  const order = shapeFor.has(id) ? [shapeFor.get(id)!] : shapes.map((_, i) => i);
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  for (const i of order) {
    if (Date.now() > deadline) break;
    try {
      const r = await fetch(`${BASE}/run`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider, endpoint, input: shapes[i](params), maxCost: opts.maxCost }),
        signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
      });
      let j: any = await r.json().catch(() => null);
      // input the endpoint did not accept: try the next shape (validation errors are not charged)
      if (r.status === 400 && !shapeFor.has(id)) {
        log(id, `400 shape ${i}: ${String(j?.message ?? "").slice(0, 240)}`, t0);
        continue;
      }
      // slower providers answer later: poll until the deadline
      while (r.status === 202 && j?.runId && Date.now() < deadline) {
        await new Promise((ok) => setTimeout(ok, 700));
        const p = await fetch(`${BASE}/runs/${j.runId}`, { headers, signal: AbortSignal.timeout(Math.max(800, deadline - Date.now())) }).catch(() => null);
        j = p ? await p.json().catch(() => j) : j;
        if (j?.status && !["READY", "RUNNING", "QUEUED"].includes(j.status)) break;
      }
      const provStatus = j?.providerResponse?.httpStatus;
      if (j?.status === "COMPLETED" && (!provStatus || provStatus < 400) && j.output != null) {
        shapeFor.set(id, i);
        cache.set(ck, { t: Date.now(), v: j.output });
        if (cache.size > 300) cache.delete(cache.keys().next().value as string);
        log(id, `ok shape ${i}`, t0);
        return j.output;
      }
      log(id, `${r.status} ${j?.status ?? ""} provider ${provStatus ?? "-"} ${String(j?.message ?? j?.errorCode ?? "").slice(0, 80)}`, t0);
      if (r.status !== 400) return null;
    } catch (e) {
      log(id, `error ${String(e).slice(0, 80)}`, t0);
      return null;
    }
  }
  return null;
}

const arr = (o: any, ...keys: string[]): any[] => {
  if (Array.isArray(o)) return o;
  for (const k of keys) if (Array.isArray(o?.[k])) return o[k];
  if (o && typeof o === "object") for (const v of Object.values(o)) if (Array.isArray(v) && v.length && typeof v[0] === "object") return v;
  return [];
};
const https = (u: unknown) => (typeof u === "string" && /^https:\/\//.test(u) ? u : undefined);
const id = (k: string, t: string) => `${k}:${t}`.toLowerCase().replace(/\s+/g, "-").slice(0, 80);

/** Real upcoming events in a place (concerts, festivals, markets) from Google Events. */
export async function monidEvents(place: string, country: string, at: { lat: number; lon: number }, timeoutMs = 5000): Promise<Card[]> {
  const out = await monidRun("serpapi", "/google/events", { q: `Events in ${place}, ${country}` }, { method: "GET", timeoutMs, maxCost: 0.02 });
  return arr(out, "events_results", "events")
    .filter((e) => e?.title)
    .slice(0, 8)
    .map((e): Card => ({
      id: id("event", e.title),
      kind: "event",
      title: String(e.title),
      blurb: String(e.description ?? [e.venue?.name, ...(e.address ?? [])].filter(Boolean).join(" · ")).slice(0, 220),
      img: https(e.image) ?? https(e.thumbnail),
      url: https(e.link),
      when: String(e.date?.when ?? e.date?.start_date ?? "").slice(0, 40) || undefined,
      tag: e.venue?.name ? String(e.venue.name).slice(0, 40) : "Live event",
      credit: "Google Events via Monid",
      lat: at.lat,
      lon: at.lon,
    }));
}

/** Real places around a point (hotels, restaurants…) with rating, address and a photo. */
export async function monidPlaces(query: string, kind: "stay" | "food" | "sight", at: { lat: number; lon: number }, timeoutMs = 5000): Promise<Card[]> {
  const out = await monidRun(
    "litescrape",
    "/google/maps",
    { type: "search", q: query, ll: `@${at.lat.toFixed(5)},${at.lon.toFixed(5)},14z` },
    { method: "GET", timeoutMs, maxCost: 0.002 },
  );
  return arr(out, "local_results", "places", "results")
    .filter((p) => p?.title)
    .slice(0, 10)
    .map((p): Card => {
      const g = p.gps_coordinates ?? p.coordinates ?? {};
      const stars = p.rating ? `${p.rating}★${p.reviews ? ` (${p.reviews})` : ""}` : "";
      const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.title)}${p.place_id ? `&query_place_id=${p.place_id}` : ""}`;
      return {
        id: id(kind, p.title),
        kind,
        title: String(p.title),
        blurb: [stars, p.type, p.address].filter(Boolean).join(" · ").slice(0, 200),
        img: https(p.thumbnail) ?? https(p.image) ?? https(p.photos?.[0]?.image),
        url: https(p.website) ?? maps,
        tag: String(p.type ?? (kind === "stay" ? "Stay" : "Place")).slice(0, 30),
        credit: "Google Maps via Monid",
        lat: Number(g.latitude ?? g.lat) || at.lat,
        lon: Number(g.longitude ?? g.lng ?? g.lon) || at.lon,
      };
    });
}

/** YouTube videos people made about a place or festival. */
export async function monidVideos(query: string, at: { lat: number; lon: number }, timeoutMs = 5000): Promise<Card[]> {
  const out = await monidRun("sft", "/free/youtube/search", { query }, { method: "POST", timeoutMs, maxCost: 0 });
  return arr(out, "videos", "results", "items")
    .filter((v) => v?.title && (v.url || v.id))
    .slice(0, 8)
    .map((v): Card => {
      const url = https(v.url) ?? `https://www.youtube.com/watch?v=${v.id}`;
      return {
        id: id("video", v.title),
        kind: "video",
        title: String(v.title).slice(0, 90),
        blurb: String(v.text ?? v.description ?? "").slice(0, 200),
        img: https(v.thumbnailUrl) ?? https(v.thumbnail) ?? (v.id ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : undefined),
        video: url, // a YouTube link: the postcard plays it inline
        url,
        tag: v.views ? `${Intl.NumberFormat("en", { notation: "compact" }).format(Number(v.views))} views` : "YouTube",
        credit: v.channel?.name ? String(v.channel.name).slice(0, 40) : "YouTube",
        lat: at.lat,
        lon: at.lon,
      };
    });
}
