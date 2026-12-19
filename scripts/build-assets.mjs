// Builds the globe's static assets once; outputs are committed so the app never runs this at runtime.
//   node scripts/build-assets.mjs
// Outputs:
//   public/textures/terrain.png  R = elevation (NASA topology), G = water mask
//   public/textures/borders.png  country border lines (alpha)
//   public/textures/ids.png      country index encoded in RG (nearest-sampled for picking + highlight)
//   src/data/countries.json      per-index country metadata
//   src/data/cities.json         capitals + large cities for zoomed-in labels
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { geoEquirectangular, geoPath, geoCentroid, geoBounds, geoArea } from "d3-geo";
import { feature } from "topojson-client";
import { writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const topo = require("world-atlas/countries-50m.json");
const worldCountries = require("world-countries");
const ct = require("countries-and-timezones");
const cities = require("all-the-cities");

const here = (p) => new URL(p, import.meta.url);

// ---------- terrain ----------
{
  const W = 2048, H = 1024;
  const topoImg = await loadImage(readFileSync(here("./earth-topology.png")));
  const waterImg = await loadImage(readFileSync(here("./earth-water.png")));
  const a = createCanvas(W, H).getContext("2d");
  a.drawImage(topoImg, 0, 0, W, H);
  const elev = a.getImageData(0, 0, W, H).data;
  const b = createCanvas(W, H).getContext("2d");
  b.drawImage(waterImg, 0, 0, W, H);
  const water = b.getImageData(0, 0, W, H).data;
  const out = createCanvas(W, H);
  const o = out.getContext("2d");
  const img = o.createImageData(W, H);
  // B = water mask blurred ~10px, so the shader can ramp relief down to the shore
  // without sampling a blurred mip level per vertex (much cheaper on integrated GPUs)
  let soft = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) soft[i] = water[i * 4] / 255;
  const R = 10;
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      let acc = 0;
      for (let x = -R; x <= R; x++) acc += soft[y * W + ((x + W) % W)];
      for (let x = 0; x < W; x++) {
        tmp[y * W + x] = acc / (2 * R + 1);
        acc += soft[y * W + ((x + R + 1) % W)] - soft[y * W + ((x - R + W) % W)];
      }
    }
    const out2 = new Float32Array(W * H);
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let y = -R; y <= R; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        out2[y * W + x] = acc / (2 * R + 1);
        acc += tmp[Math.min(H - 1, y + R + 1) * W + x] - tmp[Math.max(0, y - R) * W + x];
      }
    }
    soft = out2;
  }
  for (let i = 0; i < W * H; i++) {
    img.data[i * 4] = elev[i * 4];
    img.data[i * 4 + 1] = water[i * 4];
    img.data[i * 4 + 2] = Math.round(soft[i] * 255);
    img.data[i * 4 + 3] = 255;
  }
  o.putImageData(img, 0, 0);
  writeFileSync(here("../public/textures/terrain.png"), out.toBuffer("image/png"));
  console.log("terrain.png");
}

// ---------- countries ----------
const fc = feature(topo, topo.objects.countries);
const byNumeric = new Map(worldCountries.map((c) => [c.ccn3, c]));
const byName = new Map(worldCountries.map((c) => [c.name.common.toLowerCase(), c]));
const features = fc.features.filter((f) => f.properties?.name !== "Antarctica" || true);

const meta = features.map((f, i) => {
  const wc = byNumeric.get(f.id) || byName.get(String(f.properties?.name || "").toLowerCase());
  const tz = wc ? ct.getCountry(wc.cca2)?.timezones ?? [] : [];
  const offsets = [...new Set(tz.map((z) => ct.getTimezone(z)?.utcOffsetStr).filter(Boolean))];
  const [cx, cy] = geoCentroid(f);
  const [[w, s], [e, n]] = geoBounds(f);
  return {
    index: i,
    id: f.id ?? null,
    cca2: wc?.cca2 ?? null,
    cca3: wc?.cca3 ?? null,
    name: wc?.name.common ?? f.properties?.name ?? "Unknown",
    official: wc?.name.official ?? null,
    flag: wc?.flag ?? "",
    capital: wc?.capital?.[0] ?? null,
    region: wc?.region ?? null,
    subregion: wc?.subregion ?? null,
    languages: wc ? Object.values(wc.languages ?? {}) : [],
    currency: wc ? Object.values(wc.currencies ?? {}).map((c) => `${c.name}${c.symbol ? ` (${c.symbol})` : ""}`) : [],
    area: wc?.area ?? null,
    landlocked: wc?.landlocked ?? false,
    demonym: wc?.demonyms?.eng?.m ?? null,
    timezones: tz,
    utcOffsets: offsets,
    centroid: [Number(cx.toFixed(3)), Number(cy.toFixed(3))],
    bbox: [w, s, e, n].map((v) => Number(v.toFixed(3))),
    areaSr: geoArea(f),
  };
});
writeFileSync(here("../src/data/countries.json"), JSON.stringify(meta));
console.log("countries.json", meta.length);

// ---------- borders ----------
{
  const W = 4096, H = 2048;
  const proj = geoEquirectangular().translate([W / 2, H / 2]).scale(W / (2 * Math.PI));
  const cv = createCanvas(W, H);
  const ctx = cv.getContext("2d");
  const path = geoPath(proj, ctx);
  ctx.strokeStyle = "rgba(255,255,255,1)";
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  for (const f of features) {
    ctx.beginPath();
    path(f);
    ctx.stroke();
  }
  writeFileSync(here("../public/textures/borders.png"), cv.toBuffer("image/png"));
  console.log("borders.png");
}

// ---------- ids (no anti-aliased colour bleed: threshold each country's own mask) ----------
{
  const W = 2048, H = 1024;
  const proj = geoEquirectangular().translate([W / 2, H / 2]).scale(W / (2 * Math.PI));
  const ids = new Uint16Array(W * H); // 0 = none, else index + 1
  const scratch = createCanvas(W, H);
  const sctx = scratch.getContext("2d");
  const path = geoPath(proj, sctx);
  features.forEach((f, i) => {
    const [[x0, y0], [x1, y1]] = path.bounds(f);
    const bx = Math.max(0, Math.floor(x0) - 1), by = Math.max(0, Math.floor(y0) - 1);
    const bw = Math.min(W, Math.ceil(x1) + 1) - bx, bh = Math.min(H, Math.ceil(y1) + 1) - by;
    if (bw <= 0 || bh <= 0) return;
    sctx.clearRect(bx, by, bw, bh);
    sctx.fillStyle = "#fff";
    sctx.beginPath();
    path(f);
    sctx.fill();
    const d = sctx.getImageData(bx, by, bw, bh).data;
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++)
        if (d[(y * bw + x) * 4 + 3] > 127) ids[(by + y) * W + bx + x] = i + 1;
    sctx.clearRect(bx, by, bw, bh);
  });
  const out = createCanvas(W, H);
  const o = out.getContext("2d");
  const img = o.createImageData(W, H);
  for (let p = 0; p < W * H; p++) {
    img.data[p * 4] = ids[p] & 255;
    img.data[p * 4 + 1] = ids[p] >> 8;
    img.data[p * 4 + 2] = 0;
    img.data[p * 4 + 3] = 255;
  }
  o.putImageData(img, 0, 0);
  writeFileSync(here("../public/textures/ids.png"), out.toBuffer("image/png"));
  console.log("ids.png");
}

// ---------- cities ----------
{
  const themed = new Set(["JP", "NG", "CA", "EG", "IN"]);
  const picked = cities
    .filter((c) => c.featureCode === "PPLC" || c.population >= 400000 || (themed.has(c.country) && c.population >= 120000))
    .map((c) => [c.name, c.country, Number(c.loc.coordinates[1].toFixed(3)), Number(c.loc.coordinates[0].toFixed(3)), c.population, c.featureCode === "PPLC" ? 1 : 0]);
  writeFileSync(here("../src/data/cities.json"), JSON.stringify(picked));
  console.log("cities.json", picked.length);
}
