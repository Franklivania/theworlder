import { llmConfig } from "./env";
import type { Card } from "./sources";

/** First sentence, trimmed: the caption when no model is configured. */
export const firstSentence = (s: string, max = 120) => {
  const t = s.replace(/\s+/g, " ").trim();
  const m = t.match(/^.+?[.!?](\s|$)/);
  const out = (m ? m[0] : t).trim();
  return out.length > max ? out.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : out;
};

/**
 * One short, non-streaming model call that rewrites dry extracts into a vivid caption of how people
 * there actually celebrate, eat or live it. The model sees only titles and extracts from real sources
 * and returns captions keyed by id; it can never touch an image, link or coordinate.
 */
export async function curate(cards: Card[], place: string): Promise<Record<string, string>> {
  const { key, base, model } = llmConfig();
  if (!key || !cards.length) return {};
  const items = cards.slice(0, 14).map((c) => ({ id: c.id, kind: c.kind, title: c.title, about: (c.blurb || c.tag || "").slice(0, 220), when: c.when }));
  try {
    const r = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.6,
        max_tokens: 900,
        ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
        messages: [
          {
            role: "system",
            content:
              "You write captions for postcards from a place. For each item write ONE caption of at most 16 words saying how locals celebrate, eat, gather or experience it (use the 'about' text; never invent facts, dates or names). Plain, sensory, no emoji. Reply with ONLY a JSON object mapping each id to its caption.",
          },
          { role: "user", content: `Place: ${place}\nItems: ${JSON.stringify(items)}` },
        ],
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return {};
    const text: string = (await r.json())?.choices?.[0]?.message?.content ?? "";
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === "string" && v.length < 160) out[k] = v;
    return out;
  } catch {
    return {};
  }
}
