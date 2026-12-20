// Free, keyless sources that feed the postcards. Everything here is best-effort: each source has a
// short timeout, a cache, and fails to an empty list so one slow service never blanks the screen.

export type Kind = "city" | "sight" | "food" | "stay" | "event" | "video" | "photo";

export interface Card {
  id: string;
  kind: Kind;
  title: string;
  blurb: string;
  lat?: number;
  lon?: number;
  img?: string;
  video?: string;
  url?: string;
  tag?: string;
  when?: string;
  credit?: string;
}

const UA = { "User-Agent": "theworlder/0.3 (https://theworlder.grabby.lol; https://github.com/Franklivania) OpenUI-buildathon", "Api-User-Agent": "theworlder/0.3 (https://theworlder.grabby.lol)" };
const cache = new Map<string, { t: number; v: unknown }>();
const TTL = 1000 * 60 * 60;

/** The last few failed source requests, for /api/health?probe=1. */
export const sourceFailures: { at: string; host: string; what: string }[] = [];
function failLog(url: string, what: string) {
  let host = url;
  try {
    host = new URL(url).host + new URL(url).search.slice(0, 60);
  } catch {}
  sourceFailures.unshift({ at: new Date().toISOString(), host, what });
  sourceFailures.length = Math.min(sourceFailures.length, 15);
}

export async function getJson<T = any>(url: string, ms = 6000, init?: RequestInit): Promise<T | null> {
  const hit = cache.get(url + (init?.body ?? ""));
  if (hit && Date.now() - hit.t < TTL) return hit.v as T;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...init, headers: { ...UA, ...(init?.headers ?? {}) }, signal: ctl.signal });
    if (!r.ok) {
      failLog(url, `${r.status} ${(await r.text().catch(() => "")).slice(0, 120)}`);
      return null;
    }
    const v = (await r.json()) as T;
    cache.set(url + (init?.body ?? ""), { t: Date.now(), v });
    if (cache.size > 400) cache.delete(cache.keys().next().value as string);
    return v;
  } catch (e) {
    failLog(url, String(e).slice(0, 120));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
export const cardId = (kind: string, title: string) => `${kind}:${slug(title)}`;

// things that are events in the news, not places to visit
const INCIDENT = /bomb|attack|massacre|shooting|killing|murder|riot|coup|crash|disaster|accident|explosion|kidnap|abduction|prison break|insurg|uprising|protest|election|siege|assassin|hijack|stampede|fire of|earthquake|flood|outbreak|war\b|battle|scandal|trial|arrest|raid/i;
const DROP = /\b(station|airport|school|college|hospital|district|ward|constituency|road|street|railway|interchange|council|company|bank|apartment|office|local government|senatorial|federal capital|list of|disambiguation|municipality|county|province|prefecture|region)\b/i;

const WIKI = "https://en.wikipedia.org/w/api.php";
const PAGE_PROPS = "prop=pageimages|extracts|description|coordinates&piprop=thumbnail&pithumbsize=560&exintro=1&explaintext=1&exsentences=2&exlimit=max&colimit=max";

interface WikiPage {
  pageid: number;
  title: string;
  index?: number;
  description?: string;
  extract?: string;
  thumbnail?: { source: string };
  coordinates?: { lat: number; lon: number }[];
}

// never surface slurs, insults or adult content, whatever a search returns
export const OFFENSIVE = /\b(slur|pejorative|derogatory|ethnic insult|racial epithet|profanity|obscen|pornograph|sexual slang)\b/i;

function pageToCard(p: WikiPage, kind: Kind): Card | null {
  const text = `${p.title} ${p.description ?? ""}`;
  if (OFFENSIVE.test(`${text} ${(p.extract ?? "").slice(0, 200)}`)) return null;
  if (INCIDENT.test(text) || DROP.test(p.title) || DROP.test(p.description ?? "")) return null;
  const extract = (p.extract ?? "").replace(/\s*\([^)]*\)/g, "").trim();
  return {
    id: cardId(kind, p.title),
    kind,
    title: p.title.replace(/\s*\([^)]*\)$/, ""),
    blurb: extract || p.description || "",
    lat: p.coordinates?.[0]?.lat,
    lon: p.coordinates?.[0]?.lon,
    img: p.thumbnail?.source,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
    tag: p.description?.split(/[,;(]/)[0]?.slice(0, 28),
  };
}

const ordered = (j: { query?: { pages?: Record<string, WikiPage> } } | null) =>
  Object.values(j?.query?.pages ?? {}).sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

/** Wikipedia articles near a point, each with a photo and a two-sentence extract. */
export async function wikiNear(lat: number, lon: number, radius = 10000, limit = 40, kind: Kind = "sight"): Promise<Card[]> {
  const j = await getJson(`${WIKI}?action=query&format=json&origin=*&generator=geosearch&ggscoord=${lat}%7C${lon}&ggsradius=${radius}&ggslimit=${limit}&ggsnamespace=0&${PAGE_PROPS}`);
  return ordered(j)
    .map((p) => pageToCard(p, kind))
    .filter((c): c is Card => !!c);
}

/** Wikipedia full-text search, with photos and extracts. */
export async function wikiFind(query: string, limit = 8, kind: Kind = "sight"): Promise<Card[]> {
  const j = await getJson(`${WIKI}?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}&gsrnamespace=0&${PAGE_PROPS}`);
  return ordered(j)
    .map((p) => pageToCard(p, kind))
    .filter((c): c is Card => !!c);
}

/** One Commons photo or video search; returns playable media with posters. */
async function commons(search: string, limit: number, video: boolean, kind: Kind): Promise<Card[]> {
  const q = video ? `filetype:video ${search}` : `filetype:bitmap ${search}`;
  const j = await getJson<{ query?: { pages?: Record<string, any> } }>(
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${limit}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=560&iiextmetadatafilter=ImageDescription|Artist|LicenseShortName`,
    7000,
  );
  const out: Card[] = [];
  for (const p of Object.values(j?.query?.pages ?? {}).sort((a: any, b: any) => (a.index ?? 99) - (b.index ?? 99))) {
    const info = p.imageinfo?.[0];
    if (!info) continue;
    const mime: string = info.mime ?? "";
    if (video && !/webm|ogg|ogv/.test(mime)) continue;
    if (!video && !/jpeg|png/.test(mime)) continue;
    const title = String(p.title).replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ").replace(/\s+\d{4}.*$/, "").trim();
    if (/map|flag|logo|coat of arms|locator|diagram|svg|chart|screenshot|poster/i.test(title)) continue;
    const desc = String(info.extmetadata?.ImageDescription?.value ?? "").replace(/<[^>]+>/g, "").trim();
    out.push({
      id: cardId(kind, title),
      kind,
      title: title.slice(0, 70),
      blurb: desc.slice(0, 140),
      img: info.thumburl || (video ? undefined : info.url),
      video: video ? info.url : undefined,
      url: info.descriptionurl,
      credit: String(info.extmetadata?.Artist?.value ?? "").replace(/<[^>]+>/g, "").slice(0, 40) || "Wikimedia Commons",
    });
  }
  return out;
}
export const commonsVideos = (search: string, limit = 6) => commons(search, limit, true, "video");
export const commonsPhotos = (search: string, limit = 8) => commons(search, limit, false, "photo");

/** Public holidays that are coming up in a country (Nager.Date). */
async function holidays(cc: string) {
  return (await getJson<{ date: string; localName: string; name: string }[]>(`https://date.nager.at/api/v3/NextPublicHolidays/${cc}`, 5000)) ?? [];
}

const fmtDate = (iso: string) => {
  const d = new Date(iso + "T12:00:00Z");
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

/** Events: upcoming national holidays plus the festivals the place is known for, each with a photo. */
export async function eventCards(cc: string, country: string, place: string, at: { lat: number; lon: number }): Promise<Card[]> {
  const [hol, fest, vids] = await Promise.all([
    holidays(cc),
    wikiFind(`${place === country ? country : `${place} ${country}`} festival OR carnival OR celebration OR ceremony`, 8, "event"),
    commonsVideos(`${country} festival OR celebration OR parade OR dance`, 4),
  ]);
  const seen = new Set<string>();
  const uniqueHol = hol.filter((h) => (seen.has(h.name) ? false : (seen.add(h.name), true))).slice(0, 5);
  const holCards = await Promise.all(
    uniqueHol.map(async (h): Promise<Card> => {
      const found = (await Promise.race([wikiFind(`${h.name} ${country}`, 2, "event"), new Promise<Card[]>((ok) => setTimeout(() => ok([]), 2500))]))[0];
      return {
        id: cardId("event", h.name),
        kind: "event",
        title: h.localName && h.localName !== h.name ? h.localName : h.name,
        blurb: found?.blurb || h.name,
        lat: at.lat,
        lon: at.lon,
        img: found?.img,
        url: found?.url,
        when: fmtDate(h.date),
        tag: h.localName !== h.name ? h.name : "Public holiday",
      };
    }),
  );
  const festCards = fest.filter((f) => f.img).map((f) => ({ ...f, lat: f.lat ?? at.lat, lon: f.lon ?? at.lon, tag: f.tag ?? "Festival" }));
  const vidCards = vids.map((v) => ({ ...v, kind: "video" as Kind, lat: at.lat, lon: at.lon }));
  return dedupe([...holCards.filter((c) => c.img), ...festCards, ...vidCards.slice(0, 2), ...holCards.filter((c) => !c.img)]);
}

/** Dishes the country is known for: Wikidata first (with photos), Wikipedia search to fill gaps. */
const GENERIC_FOOD = /^(?:(?:list|outline|index|glossary|history) of\b|(?:national|traditional|staple|street|comfort|side|main|signature) (?:dish|dishes|food|foods)$|(?:dish|dishes|food|cuisine|cooking|meal|recipe)$)/i;

export async function foodCards(country: string, at: { lat: number; lon: number }): Promise<Card[]> {
  // the Wikipedia search runs alongside Wikidata, so a slow Wikidata never leaves the plate empty
  const search = wikiFind(`traditional dish of ${country} cuisine`, 10, "food");
  const base = await getJson<any>(`${WIKI}?action=query&format=json&origin=*&titles=${encodeURIComponent(country)}&redirects=1&prop=pageprops&ppprop=wikibase_item`);
  const qid = Object.values<any>(base?.query?.pages ?? {})[0]?.pageprops?.wikibase_item as string | undefined;
  let rows: Card[] = [];
  if (qid && /^Q\d+$/.test(qid)) {
    const sparql = `SELECT ?item ?itemLabel ?itemDescription ?img ?article WHERE { ?item wdt:P495 wd:${qid}. ?item wdt:P31 ?c. ?c wdt:P279* wd:Q746549. OPTIONAL{?item wdt:P18 ?img} OPTIONAL{?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>} SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 60`;
    const j = await getJson<any>(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, 3800, { headers: { Accept: "application/sparql-results+json" } });
    const seen = new Set<string>();
    for (const b of j?.results?.bindings ?? []) {
      const label: string = b.itemLabel?.value;
      if (!label || /^Q\d+$/.test(label) || seen.has(label)) continue;
      seen.add(label);
      const img = b.img?.value ? `${String(b.img.value).replace(/^http:/, "https:")}?width=560` : undefined;
      rows.push({ id: cardId("food", label), kind: "food", title: label, blurb: b.itemDescription?.value ?? "", img, url: b.article?.value, lat: at.lat, lon: at.lon, tag: "Dish" });
    }
    rows.sort((a, b) => Number(!!b.img) - Number(!!a.img));
  }
  if (rows.filter((r) => r.img).length < 6) {
    // a search can return general articles ("National dish", "List of …") whose photo is from anywhere
    const more = (await search).filter((m) => !GENERIC_FOOD.test(m.title.trim()));
    rows = dedupe([...rows, ...more.map((m) => ({ ...m, lat: at.lat, lon: at.lon, tag: "Dish" }))]);
  }
  return rows.slice(0, 14);
}

/** Places to stay near a point (OpenStreetMap). Names only, no photos: the client paints the card art. */
export async function stayCards(lat: number, lon: number): Promise<Card[]> {
  const q = `[out:json][timeout:10];(node["tourism"~"^(hotel|guest_house|hostel|resort)$"]["name"](around:9000,${lat},${lon});way["tourism"~"^(hotel|guest_house|hostel|resort)$"]["name"](around:9000,${lat},${lon}););out center 60;`;
  const j = await getJson<any>("https://overpass-api.de/api/interpreter", 4000, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  const els: any[] = j?.elements ?? [];
  const score = (t: any) => (t.stars ? Number(t.stars) || 0 : 0) * 2 + (t.website ? 2 : 0) + (t.wikidata ? 3 : 0) + (t.phone ? 1 : 0);
  return els
    .filter((e) => e.tags?.name)
    .sort((a, b) => score(b.tags) - score(a.tags))
    .slice(0, 14)
    .map((e): Card => {
      const t = e.tags;
      const kind = String(t.tourism).replace("_", " ");
      return {
        id: cardId("stay", `${t.name}-${e.id}`),
        kind: "stay",
        title: t.name,
        blurb: [t.stars ? `${t.stars}-star ${kind}` : kind, t["addr:street"]].filter(Boolean).join(" · "),
        lat: e.lat ?? e.center?.lat,
        lon: e.lon ?? e.center?.lon,
        url: t.website && /^https?:/.test(t.website) ? t.website : undefined,
        tag: kind,
      };
    });
}

/** The city postcards: one per major city with its own photo and a line about it. */
export async function cityCards(cities: { name: string; lat: number; lon: number; pop?: number; capital?: boolean }[], country: string): Promise<Card[]> {
  const out = await Promise.all(
    cities.map(async (c): Promise<Card> => {
      const found = (await wikiFind(`${c.name} ${country}`, 3, "city")).find((f) => f.title.toLowerCase().includes(c.name.toLowerCase().slice(0, 4)));
      return {
        id: cardId("city", c.name),
        kind: "city",
        title: c.name,
        blurb: found?.blurb ?? "",
        lat: c.lat,
        lon: c.lon,
        img: found?.img,
        url: found?.url,
        tag: c.capital ? "Capital" : c.pop ? `${c.pop >= 1e6 ? (c.pop / 1e6).toFixed(1) + "M" : Math.round(c.pop / 1000) + "k"}` : "City",
      };
    }),
  );
  return out;
}

export function dedupe(cards: Card[]): Card[] {
  const seen = new Set<string>();
  return cards.filter((c) => {
    const k = c.title.toLowerCase();
    if (seen.has(k) || seen.has(c.id)) return false;
    seen.add(k);
    seen.add(c.id);
    return true;
  });
}

/** Sights: nearby articles that have photos first, then the rest. */
export async function sightCards(lat: number, lon: number, country: string, wide: boolean): Promise<Card[]> {
  const [near, search] = await Promise.all([
    wikiNear(lat, lon, wide ? 10000 : 7000, 40),
    wide ? wikiFind(`tourist attractions landmarks heritage ${country}`, 12) : Promise.resolve([] as Card[]),
  ]);
  const all = dedupe([...near, ...search]);
  return [...all.filter((c) => c.img), ...all.filter((c) => !c.img)].slice(0, 24);
}


// ---------------------------------------------------------------------------
// A full story for one place: long text, a photo gallery and what is around it
// ---------------------------------------------------------------------------
export interface Photo {
  src: string;
  caption: string;
  credit: string;
}
export interface PlaceStory {
  title: string;
  description: string;
  paragraphs: string[];
  lat?: number;
  lon?: number;
  url: string;
  photos: Photo[];
  nearby: Card[];
}

const BAD_FILE = /\.(svg|gif|tif|tiff|pdf|ogg|oga|webm|ogv)$|logo|icon|flag|coat[_ ]of[_ ]arms|map|locator|seal|emblem|symbol|signature|commons-|wiki|edit|question|ambox|portal|disambig|blank|placeholder/i;

export async function placeStory(title: string, at?: { lat?: number; lon?: number }): Promise<PlaceStory | null> {
  const j = await getJson<any>(
    `${WIKI}?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(title)}&prop=extracts|description|coordinates|pageimages|images&explaintext=1&exsectionformat=plain&piprop=thumbnail&pithumbsize=1000&imlimit=60`,
    7000,
  );
  let page: any = Object.values(j?.query?.pages ?? {})[0];
  if (!page || page.missing !== undefined) {
    // the title did not match exactly: take the best search hit instead
    const hit = await getJson<any>(`${WIKI}?action=query&format=json&origin=*&list=search&srsearch=${encodeURIComponent(title)}&srlimit=1`);
    const t = hit?.query?.search?.[0]?.title;
    if (!t || t === title) return null;
    return placeStory(t, at);
  }
  if (OFFENSIVE.test(`${page.title} ${page.description ?? ""}`)) return null;

  // the whole article comes back; keep the narrative part before the reference sections
  const raw: string = String(page.extract ?? "").split(/\n(?:See also|References|Notes|External links|Further reading|Bibliography)\n/)[0].slice(0, 9000);
  const paragraphs = raw
    .replace(/\s*\([^()]*\)/g, "")
    .split(/\n+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 80)
    .slice(0, 10);

  // photos from the article itself first, then Commons
  const files: string[] = (page.images ?? []).map((i: any) => String(i.title)).filter((t: string) => !BAD_FILE.test(t)).slice(0, 14);
  const photos: Photo[] = [];
  if (page.thumbnail?.source) photos.push({ src: page.thumbnail.source, caption: page.title, credit: "Wikipedia" });
  if (files.length) {
    const ij = await getJson<any>(
      `${WIKI}?action=query&format=json&origin=*&titles=${encodeURIComponent(files.join("|"))}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=1000&iiextmetadatafilter=ImageDescription|Artist`,
      7000,
    );
    for (const f of Object.values<any>(ij?.query?.pages ?? {})) {
      const info = f.imageinfo?.[0];
      if (!info || !/jpeg|png/.test(info.mime ?? "") || !info.thumburl) continue;
      const file = (u: string) => u.split("?")[0].split("/").pop()?.replace(/^\d+px-/, "");
      if (photos.some((p) => file(p.src) === file(info.thumburl))) continue;
      const cap = String(info.extmetadata?.ImageDescription?.value ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      photos.push({
        src: info.thumburl,
        caption: (cap || String(f.title).replace(/^File:/, "").replace(/\.[a-z]+$/i, "").replace(/_/g, " ")).slice(0, 120),
        credit: String(info.extmetadata?.Artist?.value ?? "").replace(/<[^>]+>/g, "").trim().slice(0, 40) || "Wikimedia Commons",
      });
    }
  }
  if (photos.length < 4) {
    for (const c of await commonsPhotos(page.title, 6)) if (c.img) photos.push({ src: c.img, caption: c.blurb || c.title, credit: c.credit ?? "Wikimedia Commons" });
  }

  const lat = page.coordinates?.[0]?.lat ?? at?.lat;
  const lon = page.coordinates?.[0]?.lon ?? at?.lon;
  const nearby = lat != null && lon != null ? (await wikiNear(lat, lon, 6000, 14)).filter((c) => c.title !== page.title).slice(0, 6) : [];

  return {
    title: page.title,
    description: page.description ?? "",
    paragraphs,
    lat,
    lon,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(page.title).replace(/ /g, "_"))}`,
    photos: photos.slice(0, 9),
    nearby,
  };
}

// ---------------------------------------------------------------------------
// Questions in plain words → the Wikipedia articles that actually answer them
// ---------------------------------------------------------------------------
const TOPICS: [RegExp, string[]][] = [
  [/\b(fun|leisure|hobby|hobbies|entertain|nightlife|party|parties|enjoy)\b/i, ["Culture of %", "Music of %", "Sport in %"]],
  [/\b(live|life|daily|everyday|people|society|family|culture|custom|tradition|way of life)\b/i, ["Culture of %", "Demographics of %", "Society of %"]],
  [/\b(music|song|dance|danc)\b/i, ["Music of %", "Dance in %"]],
  [/\b(sport|football|soccer|game|wrestl)\b/i, ["Sport in %", "Football in %"]],
  [/\b(religio|faith|church|mosque|temple|god|spirit|belief)\b/i, ["Religion in %"]],
  [/\b(history|past|ancient|empire|kingdom|colonial|independen)\b/i, ["History of %"]],
  [/\b(wear|cloth|dress|fashion|attire|textile)\b/i, ["Culture of %", "Clothing in %"]],
  [/\b(art|craft|paint|sculpt|museum)\b/i, ["Art of %", "Culture of %"]],
  [/\b(language|speak|tongue)\b/i, ["Languages of %"]],
  [/\b(festival|holiday|celebrat|ceremony|carnival|event)\b/i, ["Public holidays in %", "Culture of %"]],
  [/\b(economy|money|work|job|trade|market|currency)\b/i, ["Economy of %"]],
  [/\b(wildlife|animal|nature|park|forest|desert|river|mountain|beach)\b/i, ["Geography of %", "Wildlife of %"]],
  [/\b(movie|film|cinema|nollywood|tv|television)\b/i, ["Cinema of %"]],
];
const STOP = /\b(what|how|why|where|when|who|which|do|does|did|is|are|was|were|the|a|an|of|in|on|for|to|and|or|people|here|there|this|that|me|my|i|you|your|can|could|should|would|tell|about|show|some|any|best|most|they|their|it|its|with|from|like)\b/gi;

/** Articles that answer a plain-language question about a country, with photos, never off-topic. */
export async function answerCards(question: string, country: string, demonym?: string): Promise<Card[]> {
  const titles = new Set<string>();
  for (const [re, ts] of TOPICS) if (re.test(question)) ts.forEach((t) => titles.add(t.replace("%", country)));
  const out: Card[] = [];
  if (titles.size) {
    const j = await getJson<any>(`${WIKI}?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent([...titles].slice(0, 6).join("|"))}&${PAGE_PROPS}`);
    for (const p of ordered(j)) {
      if ((p as any).missing !== undefined) continue;
      const c = pageToCard({ ...p, extract: p.extract }, "sight");
      if (c) out.push({ ...c, tag: "Overview" });
    }
  }
  // then a search that must mention the country itself (quotes stop near-spellings)
  const words = question.replace(STOP, " ").replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
  const hits = await wikiFind(`"${country}" ${words}`.trim(), 10);
  const mentions = new RegExp(`\\b(${country}${demonym ? `|${demonym}` : ""})`, "i");
  for (const h of hits) if (mentions.test(`${h.title} ${h.blurb} ${h.tag ?? ""}`)) out.push(h);
  return dedupe(out);
}
