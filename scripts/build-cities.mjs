// Splits GeoNames cities (all-the-cities, CC BY 4.0) into one small file per country,
// loaded only when you descend into that country.   node scripts/build-cities.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const cities = require("all-the-cities");
const out = new URL("../public/cities/", import.meta.url);
mkdirSync(out, { recursive: true });
const by = new Map();
for (const c of cities) {
  if (c.population < 15000 && c.featureCode !== "PPLC" && c.featureCode !== "PPLA") continue;
  const row = [c.name, Number(c.loc.coordinates[1].toFixed(3)), Number(c.loc.coordinates[0].toFixed(3)), c.population, c.featureCode === "PPLC" ? 2 : c.featureCode === "PPLA" ? 1 : 0];
  (by.get(c.country) ?? by.set(c.country, []).get(c.country)).push(row);
}
let total = 0;
for (const [cc, rows] of by) {
  rows.sort((a, b) => b[4] - a[4] || b[3] - a[3]);
  writeFileSync(new URL(`${cc}.json`, out), JSON.stringify(rows));
  total += rows.length;
}
console.log(by.size, "countries,", total, "cities");
