import { chat } from "./llm";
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
export async function curate(cards: Card[], place: string, budgetMs = 4000): Promise<Record<string, string>> {
  if (!cards.length || budgetMs < 1200) return {};
  const items = cards.slice(0, 14).map((c) => ({ id: c.id, kind: c.kind, title: c.title, about: (c.blurb || c.tag || "").slice(0, 200), when: c.when }));
  try {
    const got = await chat({
      tier: "caption",
      json: true,
      temperature: 0.6,
      maxTokens: 900,
      timeoutMs: budgetMs,
      deadline: Date.now() + budgetMs,
      messages: [
        {
          role: "system",
          content:
            "You write captions for postcards from a place. For each item write ONE caption of at most 16 words saying how locals celebrate, eat, gather or experience it (use the 'about' text; never invent facts, dates or names). Plain, sensory, no emoji, in English. Reply with ONLY a JSON object mapping each id to its caption.",
        },
        { role: "user", content: `Place: ${place}\nItems: ${JSON.stringify(items)}` },
      ],
    });
    if (!got.res) return {};
    const body = await Promise.race([got.res.json(), new Promise((_, no) => setTimeout(() => no(new Error("slow")), Math.max(800, budgetMs)))]);
    const text: string = (body as any)?.choices?.[0]?.message?.content ?? "";
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === "string" && v.length < 160) out[k] = v;
    return out;
  } catch {
    return {};
  }
}
