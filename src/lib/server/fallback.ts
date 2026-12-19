import type { ExploreRequest } from "./context";
import type { gatherContext } from "./context";

// Deterministic OpenUI Lang built straight from the real data, used when no LLM key is
// configured (or the model call fails) so the experience never dead-ends.

type Ctx = Awaited<ReturnType<typeof gatherContext>>;
const q = (s: unknown) => JSON.stringify(String(s ?? ""));

export function fallbackProgram(req: ExploreRequest, ctx: Ctx): string {
  const { country, focus } = ctx;
  const places = [...ctx.realPlacesNearFocus, ...ctx.realPlacesElsewhere].slice(0, 6);
  const lines: string[] = [];
  const blocks: string[] = [];

  if (req.intent === "survive" || req.intent === "continue") {
    const step = req.intent === "continue" ? Math.min(4, (Number(/step":(\d)/.exec(req.question ?? "")?.[1]) || 1) + 1) : 1;
    const spot = places[(step - 1) % Math.max(1, places.length)];
    lines.push(`root = Journey(${q(`A day in ${focus.name}`)}, ${q("Choose well, traveller")}, [facts, sc, tip])`);
    lines.push(`facts = FactRow([f1, f2, f3])`);
    lines.push(`f1 = Fact("Money", ${q(country.currency[0] ?? "Local currency")})`);
    lines.push(`f2 = Fact("Language", ${q(country.languages.slice(0, 2).join(", "))})`);
    lines.push(`f3 = Fact("Clock", ${q(country.timezones.join(" / "))})`);
    lines.push(
      `sc = Scenario(${q(spot ? `Morning near ${spot.title}` : `Morning in ${focus.name}`)}, ${step}, 4, ${q(
        `You step out near ${spot?.title ?? focus.name}. A local vendor waves you over, the street is busy and you need cash, directions and breakfast.`,
      )}, [c1, c2, c3])`,
    );
    lines.push(`c1 = Choice("Greet first, then ask for help in the local language", "The vendor beams, points you the right way and adds a little extra to your breakfast.", 3)`);
    lines.push(`c2 = Choice("Pull out your phone map and keep walking", "You get there eventually, a little lost and a little hungry.", 0)`);
    lines.push(`c3 = Choice("Flash a big note and haggle loudly", "Nobody has change, and the price somehow went up.", -2)`);
    lines.push(`tip = Callout("Set LLM_API_KEY to let theworlder write a fresh, fully local scenario every time.", "tip")`);
    return lines.join("\n");
  }

  blocks.push("weather", "grid", "tip", "next");
  lines.push(`root = Journey(${q(`${focus.name}, ${country.name}`)}, ${q(country.subregion ?? country.region ?? "")}, [${blocks.join(", ")}])`);
  lines.push(`weather = Weather(${q(focus.name)}, ${focus.lat}, ${focus.lon})`);
  lines.push(`grid = PlaceGrid("Real places nearby", [${places.map((_, i) => `p${i}`).join(", ")}])`);
  places.forEach((p, i) => lines.push(`p${i} = PlaceCard(${q(p.title)}, "Nearby", ${q(`A real place close to ${focus.name}. Fly there and look around.`)}, ${p.lat}, ${p.lon}, ${q(p.title)})`));
  lines.push(`tip = Callout(${q(country.summary ? country.summary.split(". ").slice(0, 2).join(". ") + "." : `Explore ${country.name}.`)}, "story")`);
  lines.push(`next = ButtonRow([b1, b2])`);
  const other = ctx.majorCities.find((c) => c.name !== focus.name);
  lines.push(`b1 = AmbientButton("Survive a day here", @ToAssistant("Start the survive-a-day game"))`);
  lines.push(other ? `b2 = AmbientButton(${q(`Fly to ${other.name}`)}, @FlyTo(${other.lat}, ${other.lon}))` : `b2 = AmbientButton("Taste the food", @ToAssistant("Show me the food"))`);
  return lines.join("\n");
}
