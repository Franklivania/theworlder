import type { ExploreRequest } from "./context";
import type { gatherContext } from "./context";
import ambience from "../../data/ambience.json";
import { answerCards, eventCards, foodCards, wikiNear, type Card } from "./sources";
import { firstSentence } from "./curate";

// Deterministic OpenUI Lang built straight from real data. It runs when no LLM key is reachable,
// and it reads the question: different questions return different, real answers.

type Ctx = Awaited<ReturnType<typeof gatherContext>>;
const q = (s: unknown) => JSON.stringify(String(s ?? ""));
const num = (n: unknown) => (Number.isFinite(Number(n)) ? Number(Number(n).toFixed(4)) : 0);

const ROUTES: [RegExp, ExploreRequest["intent"]][] = [
  [/\b(eat|food|dish|dishes|cuisine|drink|breakfast|lunch|dinner|snack|delicious|taste|restaurant)\b/i, "food"],
  [/\b(speak|language|phrase|phrases|say|greet|hello|translate|word)\b/i, "phrases"],
  [/\b(itinerary|plan|days?|trip|schedule|route)\b/i, "itinerary"],
  [/\b(survive|game|play)\b/i, "survive"],
];

function placeLines(places: Card[], focusName: string, lines: string[], ids: string[]) {
  places.forEach((p, i) => {
    ids.push(`p${i}`);
    lines.push(`p${i} = PlaceCard(${q(p.title)}, ${q(p.tag || "Place")}, ${q(firstSentence(p.blurb, 100) || `Near ${focusName}.`)}, ${num(p.lat)}, ${num(p.lon)}, ${q(p.title)})`);
  });
}

export async function fallbackProgram(req: ExploreRequest, ctx: Ctx): Promise<string> {
  const { country, focus } = ctx;
  const lines: string[] = [];
  const question = (req.question ?? "").trim();
  let intent = req.intent;
  if (intent === "ask" && question) {
    const hit = ROUTES.find(([re]) => re.test(question));
    if (hit) intent = hit[1];
  }
  const other = ctx.majorCities.find((c) => c.name !== focus.name);
  const buttons = (extra?: string) => {
    lines.push(`next = ButtonRow([b1, b2])`);
    lines.push(`b1 = AmbientButton(${q(extra ?? "Survive a day here")}, @ToAssistant(${q(extra ? `Tell me more about ${extra}` : "Start the survive-a-day game")}))`);
    lines.push(other ? `b2 = AmbientButton(${q(`Fly to ${other.name}`)}, @FlyTo(${other.lat}, ${other.lon}))` : `b2 = AmbientButton("Taste the food", @ToAssistant("Show me the food"))`);
  };

  if (intent === "survive" || intent === "continue") {
    const places = [...ctx.realPlacesNearFocus, ...ctx.realPlacesElsewhere];
    const step = intent === "continue" ? Math.min(4, (Number(/step":(\d)/.exec(question)?.[1]) || 1) + 1) : 1;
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
    lines.push(`tip = Callout("Offline mode: the AI isn't connected, so this day is a template. Connect it and every day is new.", "tip")`);
    return lines.join("\n");
  }

  if (intent === "food") {
    const dishes = (await foodCards(country.name, focus)).slice(0, 6);
    lines.push(`root = Journey(${q(`Eat in ${country.name}`)}, ${q("Real dishes, from Wikidata")}, [list, next])`);
    lines.push(`list = FoodList("What's on the table", [${dishes.map((_, i) => `d${i}`).join(", ")}])`);
    dishes.forEach((d, i) => lines.push(`d${i} = FoodCard(${q(d.title)}, ${q(firstSentence(d.blurb, 110) || "A dish the country is known for.")}, ${q(focus.name)}, [], ${q(d.title)})`));
    buttons();
    return lines.join("\n");
  }

  if (intent === "phrases") {
    const a = (ambience as Record<string, { greeting?: string; endonym?: string }>)[req.cca2];
    const lang = country.languages[0] ?? "Local";
    lines.push(`root = Journey(${q(`Speak ${lang}`)}, ${q("Start with a greeting")}, [book, tip, next])`);
    lines.push(`book = Phrasebook(${q("First words")}, ${q(lang)}, [ph])`);
    lines.push(`ph = Phrase(${q(a?.greeting?.split(" · ")[0] ?? "Hello")}, ${q("tap the speaker to hear it")}, "Hello", "Say it first, always")`);
    lines.push(`tip = Callout("Offline mode has one phrase. Connect the AI for a full phrasebook with pronunciation.", "tip")`);
    buttons();
    return lines.join("\n");
  }

  if (intent === "itinerary") {
    const near = (await wikiNear(focus.lat, focus.lon, 9000, 30)).filter((c) => c.img || c.blurb).slice(0, 9);
    const days = [0, 1, 2].map((d) => near.slice(d * 3, d * 3 + 3)).filter((d) => d.length);
    lines.push(`root = Journey(${q(`3 days from ${focus.name}`)}, ${q(country.name)}, [plan, next])`);
    lines.push(`plan = Itinerary("Three days", [${days.map((_, i) => `day${i}`).join(", ")}])`);
    let s = 0;
    days.forEach((d, i) => {
      lines.push(`day${i} = Day(${q(`Day ${i + 1}`)}, ${q(i === 0 ? "Arrive" : i === 1 ? "Wander" : "Linger")}, [${d.map((_, j) => `s${s + j}`).join(", ")}])`);
      d.forEach((p, j) => lines.push(`s${s + j} = Stop(${q(["Morning", "Afternoon", "Evening"][j] ?? "Later")}, ${q(p.title)}, ${q(firstSentence(p.blurb, 90))}, ${num(p.lat)}, ${num(p.lon)})`));
      s += d.length;
    });
    buttons();
    return lines.join("\n");
  }

  if (intent === "detail") {
    const st = ctx.story;
    if (!st) {
      lines.push(`root = Journey(${q(req.place?.title ?? country.name)}, ${q(country.name)}, [tip, next])`);
      lines.push(`tip = Callout(${q("This place has no article we can read yet. Try another card.")}, "tip")`);
      buttons();
      return lines.join("\n");
    }
    const blocks: string[] = [];
    if (st.photos.length) {
      blocks.push("gallery");
      lines.push(`gallery = Gallery([${st.photos.map((_, i) => `ph${i}`).join(", ")}])`);
      st.photos.forEach((ph, i) => lines.push(`ph${i} = Photo(${q(ph.src)}, ${q(ph.caption)}, ${q(ph.credit)})`));
    }
    const paras = st.text.split(/\n\n+/).filter(Boolean);
    const heads = ["What it is", "Its story", "Life around it", "Worth knowing", "More to know"];
    // two paragraphs per chapter keeps the page readable
    for (let i = 0, k = 0; i < paras.length && k < 4; i += 2, k++) {
      blocks.push(`s${k}`);
      lines.push(`s${k} = Story(${q(heads[k])}, ${q(paras.slice(i, i + 2).join("\n"))})`);
    }
    const facts: string[] = [];
    if (st.description) facts.push(`Fact("What", ${q(st.description.slice(0, 40))})`);
    facts.push(`Fact("Country", ${q(country.name)})`);
    if (st.lat != null && st.lon != null && (st.lat !== 0 || st.lon !== 0)) facts.push(`Fact("Where", ${q(`${num(st.lat).toFixed(2)}°, ${num(st.lon).toFixed(2)}°`)})`);
    blocks.push("facts");
    lines.push(`facts = FactRow([${facts.map((_, i) => `f${i}`).join(", ")}])`);
    facts.forEach((f, i) => lines.push(`f${i} = ${f}`));
    if (st.nearby.length) {
      blocks.push("around");
      const ids: string[] = [];
      st.nearby.slice(0, 4).forEach((n, i) => {
        ids.push(`n${i}`);
        lines.push(`n${i} = PlaceCard(${q(n.title)}, ${q(n.kind || "Nearby")}, ${q(firstSentence(n.blurb, 100) || "Close by.")}, ${num(n.lat)}, ${num(n.lon)}, ${q(n.title)})`);
      });
      lines.push(`around = PlaceGrid("Around it", [${ids.join(", ")}])`);
    }
    blocks.push("next");
    lines.push(`next = ButtonRow([g, a1])`);
    lines.push(st.lat != null && st.lon != null ? `g = AmbientButton("Fly there", @FlyTo(${num(st.lat)}, ${num(st.lon)}))` : `g = AmbientButton("What to eat here", @ToAssistant("What should I eat here?"))`);
    lines.push(`a1 = AmbientButton("Festivals here", @ToAssistant(${q(`What festivals do people in ${country.name} celebrate?`)}))`);
    lines.unshift(`root = Journey(${q(st.title)}, ${q(st.description || country.name)}, [${blocks.join(", ")}])`);
    return lines.join("\n");
  }

  if (intent === "ask" && question) {
    // the articles that actually answer the question, about this country, with photos
    const results = (await answerCards(question, country.name, country.demonym ?? undefined)).filter((r) => r.blurb);
    if (/\b(festival|event|holiday|celebrat|ceremony|carnival)\b/i.test(question)) {
      const ev = await eventCards(req.cca2, country.name, focus.name, focus);
      results.unshift(...ev.filter((e) => e.blurb));
    }
    const top = results[0];
    const rest = results.slice(1, 7);
    if (!top) {
      lines.push(`root = Journey(${q(question)}, ${q(country.name)}, [tip, next])`);
      lines.push(`tip = Callout(${q(`Nothing came back for that. Try a place, a dish or a festival in ${country.name}.`)}, "tip")`);
      buttons();
      return lines.join("\n");
    }
    const ids: string[] = [];
    lines.push(`root = Journey(${q(top.title)}, ${q(`About "${question}"`)}, [story${rest.length ? ", grid" : ""}, next])`);
    lines.push(`story = Callout(${q(top.blurb.slice(0, 320))}, "story")`);
    if (rest.length) {
      placeLines(rest, focus.name, lines, ids);
      lines.push(`grid = PlaceGrid("More on this", [${ids.join(", ")}])`);
    }
    buttons();
    return lines.join("\n");
  }

  // places (and anything else): real places near the focus with their own one-line descriptions
  const near = (await wikiNear(focus.lat, focus.lon, 10000, 40)).filter((c) => c.img || c.blurb);
  const places = [...near.filter((c) => c.img), ...near.filter((c) => !c.img)].slice(0, 6);
  const ids: string[] = [];
  lines.push(`root = Journey(${q(`${focus.name}, ${country.name}`)}, ${q(country.subregion ?? country.region ?? "")}, [weather, grid, tip, next])`);
  lines.push(`weather = Weather(${q(focus.name)}, ${focus.lat}, ${focus.lon})`);
  placeLines(places, focus.name, lines, ids);
  lines.push(`grid = PlaceGrid("Real places nearby", [${ids.join(", ")}])`);
  lines.push(`tip = Callout(${q(country.summary ? country.summary.split(". ").slice(0, 2).join(". ") + "." : `Explore ${country.name}.`)}, "story")`);
  buttons();
  return lines.join("\n");
}
