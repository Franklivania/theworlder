import countries from "../../data/countries.json";
import { placeStory } from "./sources";
import citiesRaw from "../../data/cities.json";

export type Intent = "places" | "food" | "phrases" | "survive" | "itinerary" | "ask" | "continue" | "detail";

export interface ExploreRequest {
  cca2: string;
  intent: Intent;
  city?: { name: string; lat: number; lon: number };
  question?: string;
  place?: { title: string; lat?: number; lon?: number; kind?: string };
  history?: { role: "user" | "assistant"; content: string }[];
}

type Country = (typeof countries)[number];
const UA = { "User-Agent": "theworlder/0.1 (OpenUI buildathon demo)", "Api-User-Agent": "theworlder/0.1" };

export function findCountry(cca2: string): Country | undefined {
  return (countries as Country[]).find((c) => c.cca2 === cca2);
}

export function topCities(cca2: string, n = 4) {
  return (citiesRaw as [string, string, number, number, number, number][])
    .filter((c) => c[1] === cca2)
    .sort((a, b) => b[5] - a[5] || b[4] - a[4])
    .slice(0, n)
    .map(([name, , lat, lon, pop, cap]) => ({ name, lat, lon, pop, capital: cap === 1 }));
}

async function json(url: string, ms = 5000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function wikiSummary(title: string) {
  const j = await json(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  return j?.extract ? String(j.extract) : null;
}

const SKIP = /bomb|attack|massacre|shooting|killing|murder|riot|coup|crash|disaster|accident|explosion|kidnap|prison break|insurg|uprising|protest|election|siege|assassin|hijack|stampede|earthquake|flood|outbreak|battle|scandal|trial|arrest|raid|station|airport|school|university|hospital|district|ward|constituency|bridge|road|street|railway|line|interchange|council|company|bank|hotel|apartment|tower block|office/i;

export async function nearbyPlaces(lat: number, lon: number, radius = 10000, limit = 40) {
  const j = await json(
    `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}%7C${lon}&gsradius=${radius}&gslimit=${limit}&format=json&origin=*`,
  );
  const items: { title: string; lat: number; lon: number }[] = (j?.query?.geosearch ?? []).map((g: { title: string; lat: number; lon: number }) => ({
    title: g.title,
    lat: Number(g.lat.toFixed(4)),
    lon: Number(g.lon.toFixed(4)),
  }));
  return items.filter((p) => !SKIP.test(p.title)).slice(0, 18);
}

export async function gatherContext(req: ExploreRequest) {
  const c = findCountry(req.cca2);
  if (!c) throw new Error("Unknown country");
  const cities = topCities(req.cca2, 4);
  const focus = req.city ?? cities.find((x) => x.capital) ?? cities[0] ?? { name: c.capital ?? c.name, lat: c.centroid[1], lon: c.centroid[0] };

  const needPlaces = ["places", "itinerary", "survive", "ask"].includes(req.intent);
  const [summary, focusSummary, places, extra] = await Promise.all([
    wikiSummary(c.name),
    req.city ? wikiSummary(req.city.name) : Promise.resolve(null),
    needPlaces ? nearbyPlaces(focus.lat, focus.lon) : Promise.resolve([]),
    needPlaces && !req.city && cities[1] ? nearbyPlaces(cities[1].lat, cities[1].lon, 8000, 20) : Promise.resolve([]),
  ]);

  const story = req.intent === "detail" && req.place?.title ? await placeStory(req.place.title, req.place) : null;

  return {
    story: story
      ? {
          title: story.title,
          description: story.description,
          text: story.paragraphs.join("\n\n").slice(0, 4200),
          lat: story.lat,
          lon: story.lon,
          wiki: story.title,
          photos: story.photos,
          nearby: story.nearby.map((n) => ({ title: n.title, kind: n.tag, lat: n.lat, lon: n.lon, blurb: n.blurb.slice(0, 120) })),
        }
      : null,
    country: {
      name: c.name,
      official: c.official,
      capital: c.capital,
      region: c.region,
      subregion: c.subregion,
      languages: c.languages,
      currency: c.currency,
      timezones: c.utcOffsets,
      demonym: c.demonym,
      summary: summary?.slice(0, 900) ?? null,
    },
    focus: { name: focus.name, lat: focus.lat, lon: focus.lon, summary: focusSummary?.slice(0, 600) ?? null },
    majorCities: cities,
    realPlacesNearFocus: places,
    realPlacesElsewhere: extra.map((p) => ({ ...p, near: cities[1]?.name })),
  };
}
