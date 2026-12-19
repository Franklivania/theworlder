import { env, llmConfig } from "./env";

/**
 * Every model we may talk to, tried in order. Groq limits tokens per minute *per model*, so when one
 * model is busy (429) we rest it for exactly as long as Groq says and move to the next. Nebius Token
 * Factory (OpenAI-compatible) is the backup when every Groq model is resting.
 *
 *   LLM_API_KEY / LLM_BASE_URL / LLM_MODEL   the primary provider (Groq by default)
 *   LLM_MODELS        optional comma list that replaces the default Groq rotation
 *   NEBIUS_API_KEY    optional backup provider
 *   NEBIUS_MODELS     optional comma list (default: DeepSeek V4.1 Flash)
 */
export interface Route {
  provider: "groq" | "nebius" | "custom";
  base: string;
  key: string;
  model: string;
}

export type Tier = "screen" | "caption";

// Order matters: each model has its own tokens-per-minute budget on Groq. Models a key can't use
// (404) are skipped for 10 minutes automatically, so listing extra ones costs one quick request.
const GROQ_SCREEN = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
// short JSON captions: the smaller model first so captions rarely touch the conversation's budget
const GROQ_CAPTION = ["openai/gpt-oss-20b", "qwen/qwen3.8-27b", "llama-3.1-8b-instant", "openai/gpt-oss-120b"];
const NEBIUS_BASE = "https://api.tokenfactory.nebius.com/v1";

const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function routes(tier: Tier): Route[] {
  const { key, base, model } = llmConfig();
  const out: Route[] = [];
  if (key) {
    const isGroq = /groq\.com/.test(base);
    const custom = list(env("LLM_MODELS"));
    const models = custom.length ? custom : isGroq ? (tier === "caption" ? GROQ_CAPTION : [model, ...GROQ_SCREEN]) : [model];
    for (const m of new Set(models)) out.push({ provider: isGroq ? "groq" : "custom", base, key, model: m });
  }
  const nk = env("NEBIUS_API_KEY");
  if (nk) {
    const nm = list(env("NEBIUS_MODELS"));
    for (const m of nm.length ? nm : ["deepseek-ai/DeepSeek-V4.1-Flash-1017"]) out.push({ provider: "nebius", base: NEBIUS_BASE, key: nk, model: m });
  }
  return out;
}

// model → time it may be used again (per server instance)
const resting = new Map<string, number>();
const restKey = (r: Route) => `${r.provider}:${r.model}`;

function restFor(r: Route, res: Response | null, body: string) {
  let s = Number(res?.headers.get("retry-after"));
  if (!s) {
    const m = body.match(/try again in ([\d.]+)\s*(ms|s|m)/i);
    if (m) s = Number(m[1]) / (m[2] === "ms" ? 1000 : m[2] === "m" ? 1 / 60 : 1);
  }
  if (!s || !Number.isFinite(s)) s = res?.status === 429 ? 20 : 30;
  // a daily limit can say "try again in 40m": cap at 10 minutes, we retry then
  resting.set(restKey(r), Date.now() + Math.min(600, s + 0.5) * 1000);
}

/** Model-specific knobs: keep reasoning short and out of the visible answer. */
function extras(r: Route) {
  if (r.model.includes("gpt-oss")) return { reasoning_effort: "low" };
  if (r.provider === "groq" && /qwen/i.test(r.model)) return { reasoning_format: "hidden" };
  return {};
}

export interface Attempt {
  model: string;
  provider: string;
  status: number | string;
  ms: number;
}

/**
 * One chat completion, trying each available model until one answers. Returns the live Response (for
 * streaming or JSON) and which model served it, or null with the reasons every model gave.
 */
export async function chat(opts: {
  tier: Tier;
  messages: { role: string; content: string }[];
  maxTokens: number;
  temperature?: number;
  stream?: boolean;
  json?: boolean;
  timeoutMs?: number; // per attempt, until the first byte
  deadline?: number; // epoch ms: never start an attempt after this
}): Promise<{ res: Response; route: Route; attempts: Attempt[] } | { res: null; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  const all = routes(opts.tier);
  const now = Date.now();
  // resting models go last (one may wake up while the others are tried), not away
  const ordered = [...all.filter((r) => (resting.get(restKey(r)) ?? 0) <= now), ...all.filter((r) => (resting.get(restKey(r)) ?? 0) > now)];
  for (const r of ordered) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    if ((resting.get(restKey(r)) ?? 0) > Date.now()) {
      attempts.push({ model: r.model, provider: r.provider, status: "resting", ms: 0 });
      continue;
    }
    const t0 = Date.now();
    const ctl = new AbortController();
    const budget = Math.max(1500, Math.min(opts.timeoutMs ?? 12000, opts.deadline ? opts.deadline - Date.now() : Infinity));
    const timer = setTimeout(() => ctl.abort(), budget);
    let res: Response | null = null;
    try {
      res = await fetch(`${r.base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${r.key}` },
        body: JSON.stringify({
          model: r.model,
          messages: opts.messages,
          stream: !!opts.stream,
          temperature: opts.temperature ?? 0.7,
          max_tokens: opts.maxTokens,
          ...(opts.json ? { response_format: { type: "json_object" } } : {}),
          ...extras(r),
        }),
        signal: ctl.signal,
      });
    } catch {
      res = null;
    } finally {
      clearTimeout(timer); // the timer only guards the wait for the first byte
    }
    if (res?.ok && (res.body || !opts.stream)) {
      attempts.push({ model: r.model, provider: r.provider, status: res.status, ms: Date.now() - t0 });
      return { res, route: r, attempts };
    }
    const body = res ? await res.text().catch(() => "") : "";
    attempts.push({ model: r.model, provider: r.provider, status: res?.status ?? "timeout", ms: Date.now() - t0 });
    if (!res || res.status === 429 || res.status >= 500) restFor(r, res, body);
    else if (res.status === 400 || res.status === 404) {
      // a model this provider doesn't offer (renamed, retired, or not on this plan): skip it for a while
      resting.set(restKey(r), Date.now() + 10 * 60 * 1000);
    } else if (res.status === 401 || res.status === 403) {
      // a bad key fails every model of that provider alike
      for (const o of all) if (o.provider === r.provider) resting.set(restKey(o), Date.now() + 60 * 1000);
    }
    console.warn(`[llm] ${r.provider}/${r.model} → ${res?.status ?? "no response"} ${body.slice(0, 160)}`);
  }
  return { res: null, attempts };
}

/** Removes `<think>…</think>` reasoning that some models write into the answer itself. */
export function thinkFilter() {
  let inside = false;
  let carry = "";
  return (chunk: string) => {
    let s = carry + chunk;
    carry = "";
    let out = "";
    for (;;) {
      if (inside) {
        const end = s.indexOf("</think>");
        if (end < 0) {
          carry = s.slice(-8);
          return out;
        }
        s = s.slice(end + 8);
        inside = false;
      } else {
        const start = s.indexOf("<think>");
        if (start < 0) {
          // keep a possible partial tag for the next chunk
          const keep = s.lastIndexOf("<");
          if (keep >= 0 && keep > s.length - 8) {
            carry = s.slice(keep);
            return out + s.slice(0, keep);
          }
          return out + s;
        }
        out += s.slice(0, start);
        s = s.slice(start + 7);
        inside = true;
      }
    }
  };
}

export function restingSnapshot() {
  const now = Date.now();
  return [...resting.entries()].filter(([, t]) => t > now).map(([k, t]) => ({ model: k, wakesInS: Math.round((t - now) / 1000) }));
}
