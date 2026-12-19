// Generates the ahead-of-time ambience for every country:
//   node scripts/build-ambience.mjs
// Reads flags (flag-icons), national symbols (national-symbols.mjs), world-countries,
// and writes src/data/ambience.json plus public/flags/*.svg.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { SYMBOLS, GREETINGS } from "./national-symbols.mjs";

const require = createRequire(import.meta.url);
const worldCountries = require("world-countries");
const countries = JSON.parse(readFileSync(new URL("../src/data/countries.json", import.meta.url)));
const flagDir = new URL("../node_modules/flag-icons/flags/4x3/", import.meta.url);
const outFlags = new URL("../public/flags/", import.meta.url);
mkdirSync(outFlags, { recursive: true });

// ---------- colour helpers ----------
const hex = (r, g, b) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => { const A = rgb(a), B = rgb(b); return hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); };
function hsl(h) {
  const [r, g, b] = rgb(h).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  const s = max === min ? 0 : l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
  return { s, l };
}
const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

async function flagColours(cc) {
  const file = new URL(`${cc.toLowerCase()}.svg`, flagDir);
  if (!existsSync(file)) return null;
  const svg = readFileSync(file);
  writeFileSync(new URL(`${cc}.svg`, outFlags), svg);
  const img = await loadImage(svg);
  const W = 120, H = 90;
  const ctx = createCanvas(W, H).getContext("2d");
  ctx.drawImage(img, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const buckets = new Map();
  for (let i = 0; i < W * H; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b;
    buckets.set(key, e);
  }
  const list = [...buckets.values()].map((e) => ({ n: e.n / (W * H), c: hex(e.r / e.n, e.g / e.n, e.b / e.n) })).sort((a, b) => b.n - a.n);
  // merge near-duplicates
  const out = [];
  for (const x of list) {
    if (x.n < 0.02) continue;
    const near = out.find((o) => { const A = rgb(o.c), B = rgb(x.c); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) < 60; });
    if (near) near.n += x.n; else out.push({ ...x });
  }
  return out.sort((a, b) => b.n - a.n).slice(0, 5);
}

function paletteFrom(cols) {
  const sat = cols.filter((c) => hsl(c.c).s > 0.28 && hsl(c.c).l > 0.14 && hsl(c.c).l < 0.8);
  const accent = (sat[0] ?? cols[0]).c;
  const accent2 = (sat.find((c) => c.c !== accent && hsl(c.c).s > 0.2) ?? { c: mix(accent, "#c8a040", 0.55) }).c;
  const dark = cols.filter((c) => hsl(c.c).l < 0.22).sort((a, b) => hsl(a.c).l - hsl(b.c).l)[0];
  let ink = dark ? dark.c : mix(accent, "#120c08", 0.72);
  const hasWhite = cols.some((c) => hsl(c.c).l > 0.9);
  let paper = hasWhite ? mix("#fbf7f0", accent, 0.035) : mix("#fbf7f0", cols[0].c, 0.07);
  if (contrast(ink, paper) < 9) ink = mix(ink, "#0d0906", 0.6);
  const land = mix(paper, accent, 0.09);
  const glow = mix(accent2, "#ffffff", 0.62);
  return { paper, ink, land, sea: paper, accent, accent2, glow, flag: cols.map((c) => c.c) };
}

// ---------- fonts ----------
const SCRIPT_FONT = {
  jpan: "Yuji Syuku", hani: "Ma Shan Zheng", hang: "Gowun Batang", arab: "Aref Ruqaa", hebr: "Frank Ruhl Libre", deva: "Rozha One", beng: "Tiro Bangla",
  taml: "Noto Serif Tamil", thai: "Chonburi", cyrl: "Ruslan Display", grek: "GFS Didot", geor: "Noto Serif Georgian", armn: "Noto Serif Armenian",
  ethi: "Noto Serif Ethiopic", khmr: "Moul", laoo: "Noto Serif Lao", mymr: "Padauk", sinh: "Noto Serif Sinhala",
};
function scriptOf(s) {
  const c = [...s].find((ch) => ch.codePointAt(0) > 0x24f) ?? "";
  const p = c.codePointAt(0) ?? 0;
  if (!p) return "latn";
  if ((p >= 0x3040 && p <= 0x30ff)) return "jpan";
  if (p >= 0xac00 && p <= 0xd7af) return "hang";
  if (p >= 0x4e00 && p <= 0x9fff) return "hani";
  if (p >= 0x0600 && p <= 0x06ff) return "arab";
  if (p >= 0x0590 && p <= 0x05ff) return "hebr";
  if (p >= 0x0900 && p <= 0x097f) return "deva";
  if (p >= 0x0980 && p <= 0x09ff) return "beng";
  if (p >= 0x0b80 && p <= 0x0bff) return "taml";
  if (p >= 0x0e00 && p <= 0x0e7f) return "thai";
  if (p >= 0x0e80 && p <= 0x0eff) return "laoo";
  if (p >= 0x0400 && p <= 0x04ff) return "cyrl";
  if (p >= 0x0370 && p <= 0x03ff) return "grek";
  if (p >= 0x10a0 && p <= 0x10ff) return "geor";
  if (p >= 0x0530 && p <= 0x058f) return "armn";
  if (p >= 0x1200 && p <= 0x137f) return "ethi";
  if (p >= 0x1780 && p <= 0x17ff) return "khmr";
  if (p >= 0x1000 && p <= 0x109f) return "mymr";
  if (p >= 0x0d80 && p <= 0x0dff) return "sinh";
  if (p >= 0x0f00 && p <= 0x0fff) return "tibt";
  return "latn";
}
const DISPLAY_BY_SUB = {
  "Western Africa": "Alfa Slab One", "Middle Africa": "Fredoka", "Eastern Africa": "Syne", "Southern Africa": "Unbounded", "Northern Africa": "Reem Kufi",
  "Western Europe": "Playfair Display", "Northern Europe": "Josefin Sans", "Southern Europe": "Yeseva One", "Eastern Europe": "Ruslan Display", "Central Europe": "Young Serif",
  "Western Asia": "Reem Kufi", "Southern Asia": "Rozha One", "South-Eastern Asia": "Fraunces", "Eastern Asia": "Fraunces", "Central Asia": "Ruslan Display",
  "North America": "Bebas Neue", "Northern America": "Bebas Neue", "Central America": "Fredoka", "Caribbean": "Pacifico", "South America": "Berkshire Swash",
  "Australia and New Zealand": "Unbounded", Melanesia: "Fredoka", Micronesia: "Fredoka", Polynesia: "Fredoka", Antarctic: "Josefin Sans",
};
const DISPLAY_OVERRIDE = {
  NG: "Ultra", GH: "Alfa Slab One", EG: "Cinzel", FR: "Poiret One", DE: "Big Shoulders Display", NL: "Josefin Sans", IE: "Uncial Antiqua", GB: "DM Serif Display",
  IT: "Playfair Display", ES: "Abril Fatface", PT: "Young Serif", GR: "Cinzel", TR: "DM Serif Display", IL: "Frank Ruhl Libre", JP: "Yuji Syuku", CN: "Ma Shan Zheng",
  KR: "Gowun Batang", TH: "Chonburi", IN: "Rozha One", US: "Bebas Neue", CA: "Fraunces", MX: "Lobster", BR: "Righteous", AR: "Abril Fatface", PE: "Amatic SC",
  BO: "Amatic SC", JM: "Righteous", CU: "Lobster", AU: "Unbounded", NZ: "Fraunces", RU: "Ruslan Display", UA: "Young Serif", CH: "Bebas Neue", SE: "Josefin Sans",
  ZA: "Bungee", KE: "Syne", ET: "Noto Serif Ethiopic", MA: "Reem Kufi", SA: "Reem Kufi", AE: "Reem Kufi",
};

// ---------- music ----------
const MUSIC_BY_SUB = {
  "Western Africa": "westafrica", "Middle Africa": "centralafrica", "Eastern Africa": "eastafrica", "Southern Africa": "southafrica", "Northern Africa": "mena",
  "Western Europe": "europe-west", "Northern Europe": "europe-north", "Southern Europe": "europe-south", "Eastern Europe": "europe-east", "Central Europe": "europe-east",
  "Western Asia": "mena", "Southern Asia": "southasia", "South-Eastern Asia": "seasia", "Eastern Asia": "eastasia", "Central Asia": "centralasia",
  "North America": "americas-north", "Northern America": "americas-north", "Central America": "latin", "Caribbean": "caribbean", "South America": "latin",
  "Australia and New Zealand": "oceania", Melanesia: "oceania", Micronesia: "oceania", Polynesia: "oceania", Antarctic: "polar",
};
const MUSIC_OVERRIDE = { MX: "latin", JP: "japan", NG: "nigeria", CA: "canada", EG: "egypt", IN: "india", PE: "andes", BO: "andes", EC: "andes", CL: "andes", GL: "polar", IS: "europe-north", IL: "mena", GR: "europe-south", CN: "eastasia", KR: "eastasia", MN: "centralasia" };

// ---------- particles ----------
const SAND = new Set(["EG", "SA", "AE", "QA", "KW", "BH", "OM", "YE", "LY", "DZ", "MR", "NE", "TD", "ML", "SD", "EH", "JO", "IQ", "NA", "TM"]);
const SNOW = new Set(["GL", "AQ", "IS", "NO", "FI", "SE", "RU", "MN", "KG", "TJ", "NP", "BT", "CH", "AT"]);
const FLOWER = new Set(["flower-emblem", "rose", "daisy", "poppy", "jasmine", "lotus-flower", "sunflower", "trefoil-lily", "cotton-flower"]);
function particlesFor(cc, plantIcon, plantColor, accent) {
  if (cc === "JP" || plantIcon === "sakura") return { kind: "sakura", colors: ["#f7c3cf", "#f2a7b8", "#ffe3ea", "#e98aa0"] };
  if (plantIcon === "maple-leaf") return { kind: "maple", colors: ["#d52b1e", "#e65a24", "#e9a23b", "#b3261e"] };
  if (cc === "NG") return { kind: "costus", colors: ["#f5c23a", "#f0a92a", "#ffd866", "#2f8f5b"] };
  if (cc === "IN") return { kind: "marigold", colors: ["#ff9933", "#f7b733", "#ff7a1a", "#e8501a"] };
  if (SAND.has(cc)) return { kind: "sand", colors: ["#c99a25", "#e2c27a", "#b98b3a", "#f3dca0"] };
  if (SNOW.has(cc)) return { kind: "snow", colors: ["#ffffff", "#e8f0ff"] };
  if (plantIcon && FLOWER.has(plantIcon) && plantColor) return { kind: "petal", colors: [plantColor, mix(plantColor, "#ffffff", 0.35), mix(plantColor, accent, 0.3)] };
  if (plantIcon) return { kind: "leaf", colors: [plantColor || "#4f7a3a", mix(plantColor || "#4f7a3a", "#c8a040", 0.4), mix(plantColor || "#4f7a3a", "#ffffff", 0.25)] };
  return { kind: "dust", colors: [accent, "#ffffff"] };
}

const GREETING_OVERRIDE = { NG: "Báwo ni · Kedu · Sannu", ZA: "Sawubona · Molo · Hallo", KE: "Jambo", TZ: "Jambo", CH: "Grüezi · Bonjour", BE: "Hallo · Bonjour", CA: "Hello · Bonjour", IN: "नमस्ते", PH: "Kumusta", PK: "السلام علیکم", MY: "Selamat datang", SG: "Hello · 你好", GH: "Akwaaba", CM: "Bonjour · Hello", RW: "Muraho" };

// coat-of-arms companions, shown as they appear on the arms
const EXTRA_BEINGS = {
  NG: [{ name: "White horses of the coat of arms", icon: "horse-head", color: "#f6f3ea", role: "support" }],
  GB: [{ name: "Unicorn", icon: "unicorn", color: "#f6f3ea", role: "support" }],
  ZA: [{ name: "Secretary bird", icon: "vulture", color: "#8a8580", role: "support" }],
  AU: [{ name: "Koala", icon: "koala", color: "#8a8580", role: "support" }],
  IN: [{ name: "Indian elephant", icon: "elephant", color: "#7d7770", role: "support" }],
};

// hand-tuned palettes stay for the five the story began with
const PALETTE_OVERRIDE = {
  JP: { paper: "#f7f2ec", ink: "#1f1b1a", land: "#efe5dc", sea: "#f7f2ec", accent: "#c8364a", accent2: "#f2b6c4", glow: "#ffd9e1" },
  NG: { paper: "#f4f7f1", ink: "#0c3a25", land: "#e4eee2", sea: "#f4f7f1", accent: "#008751", accent2: "#f0b72f", glow: "#fff1c2" },
  CA: { paper: "#f8f4f0", ink: "#2b1513", land: "#efe7e1", sea: "#f8f4f0", accent: "#d52b1e", accent2: "#e9a23b", glow: "#ffe0c2" },
  EG: { paper: "#f3e6cc", ink: "#2b1c0d", land: "#e8d5ae", sea: "#f3e6cc", accent: "#1f4e8c", accent2: "#c99a25", glow: "#ffe7a6" },
  IN: { paper: "#fbf5ec", ink: "#2a1631", land: "#f3e7d6", sea: "#fbf5ec", accent: "#e8731a", accent2: "#0f7c8a", glow: "#ffd9a8" },
};

const byCca2 = new Map(worldCountries.map((c) => [c.cca2, c]));
const out = {};
for (const c of countries) {
  if (!c.cca2) continue;
  const wc = byCca2.get(c.cca2);
  const cols = (await flagColours(c.cca2)) ?? [{ c: "#3b5b8c", n: 1 }, { c: "#ffffff", n: 0.5 }];
  const palette = { ...paletteFrom(cols), ...(PALETTE_OVERRIDE[c.cca2] ?? {}) };
  // endonym: prefer a non-Latin native name so the script can carry personality
  const natives = wc ? Object.entries(wc.name.native ?? {}) : [];
  const nonLatin = natives.find(([, n]) => scriptOf(n.common) !== "latn");
  const [langKey, nat] = nonLatin ?? natives[0] ?? ["eng", { common: c.name }];
  const endonym = nat.common;
  const script = c.cca2 === "JP" ? "jpan" : scriptOf(endonym);
  const langs = wc ? Object.keys(wc.languages ?? {}) : [];
  const greetLang = [langKey, ...langs].find((l) => l !== "eng" && GREETINGS[l]) ?? "eng";
  const s = SYMBOLS[c.cca2] ?? [];
  const beings = [];
  if (s[1]) beings.push({ name: s[0], icon: s[1], color: s[2], role: "animal" });
  if (s[4]) beings.push({ name: s[3], icon: s[4], color: s[5], role: "bird" });
  for (const x of EXTRA_BEINGS[c.cca2] ?? []) beings.push(x);
  const sub = c.subregion ?? c.region ?? "Western Europe";
  out[c.cca2] = {
    endonym,
    script,
    greeting: GREETING_OVERRIDE[c.cca2] ?? GREETINGS[greetLang],
    greetingLang: greetLang,
    palette,
    displayFont: DISPLAY_OVERRIDE[c.cca2] ?? DISPLAY_BY_SUB[sub] ?? "Fraunces",
    scriptFont: SCRIPT_FONT[script] ?? null,
    music: MUSIC_OVERRIDE[c.cca2] ?? MUSIC_BY_SUB[sub] ?? "europe-west",
    particles: particlesFor(c.cca2, s[7], s[8], palette.accent),
    beings,
    plant: s[6] ? { name: s[6], icon: s[7], color: s[8] } : null,
    landmark: s[9] ? { name: s[9], icon: s[10] } : null,
  };
}
writeFileSync(new URL("../src/data/ambience.json", import.meta.url), JSON.stringify(out));

// ---------- icon subset: only the silhouettes we actually use ----------
const gi = require("@iconify-json/game-icons/icons.json");
const UI = ["unicorn", "koala", "vulture", "horse-head", "compass", "bowl-of-rice", "talk", "dice-six-faces-five", "treasure-map", "sparkles", "passport", "post-stamp", "sound-on", "sound-off", "world", "footprint",
  "alarm-clock", "two-coins", "globe", "mountains", "sun", "falling-leaf", "musical-notes", "photo-camera", "path-distance", "magnifying-glass", "cancel", "position-marker", "pointing",
  "bed", "party-popper", "film-strip", "castle", "greek-temple", "stack", "pin", "envelope", "play-button", "contract", "expand", "tied-scroll", "stamper", "bowl-of-rice"];
const used = new Set(UI);
for (const v of Object.values(out)) {
  v.beings.forEach((b) => used.add(b.icon));
  if (v.plant) used.add(v.plant.icon);
  if (v.landmark) used.add(v.landmark.icon);
}
const icons = {};
const missing = [];
for (const k of used) {
  const i = gi.icons[k];
  if (i) icons[k] = { body: i.body.replace(/<path d="M0 0h512v512H0z"\/>/, "") };
  else missing.push(k);
}
writeFileSync(new URL("../src/data/icons.json", import.meta.url), JSON.stringify(icons));
console.log("icons", Object.keys(icons).length, "custom/missing:", missing.join(" "));
console.log("ambience for", Object.keys(out).length, "countries;", Object.keys(out).filter((k) => !SYMBOLS[k]).length, "without hand symbols");
