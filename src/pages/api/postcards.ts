import type { APIRoute } from "astro";
import { findCountry, topCities } from "../../lib/server/context";
import { cityCards, commonsPhotos, commonsVideos, dedupe, eventCards, foodCards, sightCards, stayCards, wikiFind, wikiNear, type Card, type Kind } from "../../lib/server/sources";
import { curate, firstSentence } from "../../lib/server/curate";
import { llmConfig } from "../../lib/server/env";
import { monidEvents, monidOn, monidPlaces, monidVideos } from "../../lib/server/monid";

export const prerender = false;

const q = (s: unknown) => JSON.stringify(String(s ?? ""));
const num = (n: unknown) => (Number.isFinite(Number(n)) ? Number(Number(n).toFixed(4)) : 0);

// Returns an OpenUI Lang program (a Deck of Postcards). The components render it on the client, so
// the model's captions and the real photos, videos and places arrive through the same language.
// Netlify ends a function after ~10 s: every source gets a slice of this budget and a slow source is
// simply left out of the deck rather than taking the whole request down with it.
const BUDGET = 8500;
const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((ok) => setTimeout(() => ok(fallback), Math.max(0, ms)))]);

export const GET: APIRoute = async ({ url }) => {
  const started = Date.now();
  const left = () => BUDGET - (Date.now() - started);
  const cca2 = (url.searchParams.get("cca2") ?? "").toUpperCase();
  const kind = (url.searchParams.get("kind") ?? "") as Kind | "mix" | "";
  const cityName = url.searchParams.get("city") ?? "";
  const country = findCountry(cca2);
  if (!country) return new Response("Unknown country", { status: 400 });

  const centre = { lat: country.centroid[1], lon: country.centroid[0] };
  const majors = topCities(cca2, 8);
  const capital = majors.find((c) => c.capital) ?? majors[0];
  const inCity = !!cityName;
  // a state / province: centred on its biggest town (hub) when the client knows it
  const isRegion = url.searchParams.get("scope") === "region";
  const hubLat = url.searchParams.get("hubLat");
  const at = inCity
    ? isRegion && hubLat
      ? { lat: num(hubLat), lon: num(url.searchParams.get("hubLon")) }
      : { lat: num(url.searchParams.get("lat")), lon: num(url.searchParams.get("lon")) }
    : capital
      ? { lat: capital.lat, lon: capital.lon }
      : centre;
  const place = inCity ? cityName : country.name;
  const want: Kind | "mix" = kind || (inCity ? "mix" : "city");

  const sights = () =>
    isRegion
      ? Promise.all([wikiFind(`${cityName} ${country.name} landmarks attractions heritage`, 14), wikiNear(at.lat, at.lon, 10000, 20)]).then((r) => {
          const all = dedupe(r.flat());
          return [...all.filter((c) => c.img), ...all.filter((c) => !c.img)].slice(0, 24);
        })
      : inCity
      ? sightCards(at.lat, at.lon, country.name, false)
      : Promise.all([wikiFind(`tourist attractions landmarks heritage ${country.name}`, 14), ...majors.slice(0, 3).map((c) => wikiNear(c.lat, c.lon, 6000, 14))]).then((r) => {
          const all = dedupe(r.flat());
          return [...all.filter((c) => c.img), ...all.filter((c) => !c.img)].slice(0, 24);
        });
  const live = monidOn();
  const area = isRegion ? `${cityName}, ${country.name}` : inCity ? `${cityName}, ${country.name}` : country.name;
  const events = async () => {
    const [m, base] = await Promise.all([live ? within(monidEvents(isRegion ? (url.searchParams.get("hubName") || cityName) : place, country.name, at, 5200), 5400, []) : Promise.resolve([]), eventCards(cca2, country.name, place, at)]);
    return dedupe([...m, ...base]);
  };
  const stays = async () => {
    // Google Maps through Monid can take ~8 s; OpenStreetMap runs alongside as the fallback. A slow lookup
    // keeps going in the background (see monid.ts), so opening the city usually warms this tab already.
    const [m, osm] = await Promise.all([live ? within(monidPlaces(`hotels in ${area}`, "stay", at, 7000), 7200, []) : Promise.resolve([]), within(stayCards(at.lat, at.lon), 4000, [])]);
    return m.length ? m : osm;
  };
  const food = async () => {
    const [m, dishes] = await Promise.all([live ? within(monidPlaces(`best local restaurants in ${area}`, "food", at, 7000), 7200, []) : Promise.resolve([]), foodCards(country.name, at)]);
    // dishes first, then real places to eat them
    return dedupe([...dishes.slice(0, 6), ...m.slice(0, 6).map((c) => ({ ...c, tag: c.tag || "Where to eat" })), ...dishes.slice(6)]);
  };
  const ytVideos = () => (live ? within(monidVideos(`${area} festival culture daily life`, at, 5000), 5200, []) : Promise.resolve([]));
  const videos = async () => {
    const yt = await ytVideos();
    if (yt.length >= 4) return yt;
    const [v, p] = await Promise.all([commonsVideos(`${place} ${inCity ? country.name : ""}`.trim(), 6), commonsPhotos(`${place} ${inCity ? country.name : ""} life OR market OR street OR festival`.trim(), 8)]);
    // Commons search is loose: keep media that actually names this place or country
    const named = new RegExp(`(${[place, cityName, country.name].filter(Boolean).map((x) => x.split(/[ ,]/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i");
    const pad = [...v, ...p].filter((c) => named.test(`${c.title} ${c.blurb}`)).map((c) => ({ ...c, lat: c.lat ?? at.lat, lon: c.lon ?? at.lon }));
    return [...yt, ...pad];
  };

  let cards: Card[] = [];
  if (want === "city") cards = await cityCards(majors, country.name);
  else if (want === "sight") cards = await sights();
  else if (want === "food") cards = await food();
  else if (want === "stay") cards = await stays();
  else if (want === "event") cards = await events();
  else if (want === "video" || want === "photo") cards = await videos();
  else {
    const slice = 5600;
    const [ev, si, fo, st, vi] = await Promise.all([within(events(), slice, []), within(sights(), slice, []), within(food(), slice, []), within(stays(), slice, []), within(videos(), slice, [])]);
    const withImg = (l: Card[], n: number) => [...l.filter((c) => c.img || c.video), ...l.filter((c) => !c.img && !c.video)].slice(0, n);
    cards = dedupe([...withImg(ev, 2), ...withImg(si, 3), ...withImg(fo, 2), ...withImg(vi, 2), ...withImg(st, 1), ...withImg(si.slice(3), 2), ...withImg(fo.slice(2), 2)]).slice(0, 12);
  }

  cards = cards.slice(0, 24);
  // captions only with the time that is left; without it the cards keep their source's first line
  const captions = want === "stay" ? {} : await curate(cards, `${place}, ${country.name}`, Math.min(3500, left() - 500));
  const captioned = Object.keys(captions).length > 0;

  const lines: string[] = [];
  lines.push(`root = Deck(${q(place)}, ${q(inCity ? country.name : country.subregion ?? country.region ?? "")}, ${q(want)}, [${cards.map((_, i) => `c${i}`).join(", ")}])`);
  cards.forEach((c, i) => {
    const caption = captions[c.id] || firstSentence(c.blurb || c.tag || "");
    lines.push(
      `c${i} = Postcard(${q(c.kind)}, ${q(c.title)}, ${q(caption)}, ${num(c.lat ?? at.lat)}, ${num(c.lon ?? at.lon)}, ${q(c.img)}, ${q(c.video)}, ${q(c.url)}, ${q(c.tag)}, ${q(c.when)}, ${q(c.credit)})`,
    );
  });

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Theworlder-Mode": captioned ? "live" : llmConfig().key ? "fallback" : "offline",
      "X-Theworlder-Count": String(cards.length),
      "X-Theworlder-Ms": String(Date.now() - started),
      "X-Theworlder-Monid": live ? "on" : "off",
    },
  });
};
