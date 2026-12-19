// Builds public/regions/{CC}.json: the states / provinces / regions of each country as small TopoJSON,
// from Natural Earth 10m admin-1 (public domain). One file per country, loaded only when you land there.
// Needs: npm i -D topojson-server topojson-simplify   and the Natural Earth GeoJSON path as argv[2].
import fs from "node:fs";
import { topology } from "topojson-server";
import { presimplify, simplify, quantile } from "topojson-simplify";

const src = process.argv[2];
const out = process.argv[3] ?? "public/regions";
const fc = JSON.parse(fs.readFileSync(src, "utf8"));
const by = new Map();
for (const f of fc.features) {
  const p = f.properties;
  const cc = p.iso_a2 && p.iso_a2 !== "-99" ? p.iso_a2 : null;
  if (!cc || !f.geometry) continue;
  if (!by.has(cc)) by.set(cc, []);
  by.get(cc).push({
    type: "Feature",
    geometry: f.geometry,
    properties: { n: p.name_en || p.name || p.woe_name, t: p.type_en || "", la: +(+p.latitude).toFixed(3), lo: +(+p.longitude).toFixed(3) },
  });
}
fs.mkdirSync(out, { recursive: true });
let total = 0;
for (const [cc, feats] of by) {
  if (feats.length < 2) continue; // a single region adds nothing to tap
  let topo = topology({ regions: { type: "FeatureCollection", features: feats } }, 1e4);
  topo = presimplify(topo);
  topo = simplify(topo, quantile(topo, 0.12)); // keep the top 12% of points by visual weight
  const s = JSON.stringify(topo);
  fs.writeFileSync(`${out}/${cc}.json`, s);
  total += s.length;
}
console.log(`regions for ${by.size} countries, ${(total / 1e6).toFixed(2)} MB total`);
