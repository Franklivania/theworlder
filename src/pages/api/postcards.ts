import type { APIRoute } from "astro";
import { findCountry, topCities } from "../../lib/server/context";
import { cityCards, commonsPhotos, commonsVideos, dedupe, eventCards, foodCards, sightCards, stayCards, wikiFind, wikiNear, type Card, type Kind } from "../../lib/server/sources";
import { curate, firstSentence } from "../../lib/server/curate";
import { llmConfig } from "../../lib/server/env";

export const prerender = false;

const q = (s: unknown) => JSON.stringify(String(s ?? ""));
const num = (n: unknown) => (Number.isFinite(Number(n)) ? Number(Number(n).toFixed(4)) : 0);

// Returns an OpenUI Lang program (a Deck of Postcards). The components render it on the client, so
// the model's captions and the real photos, videos and places arrive through the same language.
export const GET: APIRoute = async ({ url }) => {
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
  const videos = async () => {
    const [v, p] = await Promise.all([commonsVideos(`${place} ${inCity ? country.name : ""}`.trim(), 6), commonsPhotos(`${place} ${inCity ? country.name : ""} life OR market OR street OR festival`.trim(), 8)]);
    const pad = [...v, ...p].map((c) => ({ ...c, lat: c.lat ?? at.lat, lon: c.lon ?? at.lon }));
    return v.length < 2 ? [...pad, ...(await commonsVideos(country.name, 4)).map((c) => ({ ...c, lat: at.lat, lon: at.lon }))] : pad;
  };

  let cards: Card[] = [];
  if (want === "city") cards = await cityCards(majors, country.name);
  else if (want === "sight") cards = await sights();
  else if (want === "food") cards = await foodCards(country.name, at);
  else if (want === "stay") cards = await stayCards(at.lat, at.lon);
  else if (want === "event") cards = await eventCards(cca2, country.name, place, at);
  else if (want === "video" || want === "photo") cards = await videos();
  else {
    const [ev, si, fo, st, vi] = await Promise.all([eventCards(cca2, country.name, place, at), sights(), foodCards(country.name, at), stayCards(at.lat, at.lon), videos()]);
    const withImg = (l: Card[], n: number) => [...l.filter((c) => c.img || c.video), ...l.filter((c) => !c.img && !c.video)].slice(0, n);
    cards = dedupe([...withImg(ev, 2), ...withImg(si, 3), ...withImg(fo, 2), ...withImg(vi, 2), ...withImg(st, 1), ...withImg(si.slice(3), 2), ...withImg(fo.slice(2), 2)]).slice(0, 12);
  }

  cards = cards.slice(0, 24);
  const captions = want === "stay" ? {} : await curate(cards, `${place}, ${country.name}`);
  const live = Object.keys(captions).length > 0;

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
      "X-Theworlder-Mode": live ? "live" : llmConfig().key ? "fallback" : "offline",
      "X-Theworlder-Count": String(cards.length),
    },
  });
};
