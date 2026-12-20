import fs from "node:fs";
import path from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { geoGraticule, geoOrthographic, geoPath } from "d3-geo";
import * as topojson from "topojson-client";

const ROOT = process.cwd();
const W = 1200;
const H = 630;

// Register project fonts so the OG card matches the live app typography
const fontSpecs = [
  ["CormorantGaramondItalic", "node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-italic.woff2"],
  ["CormorantGaramondRegular", "node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2"],
  ["FrauncesSemiBold", "node_modules/@fontsource/fraunces/files/fraunces-latin-600-normal.woff2"],
  ["InterTight", "node_modules/@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2"],
  ["JetBrainsMono", "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2"],
  ["JetBrainsMonoSemi", "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2"],
];

for (const [alias, relPath] of fontSpecs) {
  const full = path.join(ROOT, relPath);
  if (fs.existsSync(full)) {
    GlobalFonts.registerFromPath(full, alias);
  }
}

// Exact ATLAS theme palette from src/lib/themes/themes.ts & src/styles/tokens.css
const C = {
  paper: "#0b1020",
  paperDeep: "#070b17",
  ink: "#ecdfc4",
  inkMuted: "rgba(236, 223, 196, 0.72)",
  inkFaint: "rgba(236, 223, 196, 0.22)",
  land: "#172036",
  landLit: "#202d4a",
  sea: "#0b1020",
  accent: "#d6a85a",
  accent2: "#8fb8c9",
  glow: "#f4d79b",
};

const world = JSON.parse(
  fs.readFileSync(path.join(ROOT, "node_modules/world-atlas/countries-50m.json"), "utf8"),
);
const countries = topojson.feature(world, world.objects.countries);
const borders = topojson.mesh(world, world.objects.countries, (a, b) => a !== b);
const land = topojson.feature(world, world.objects.land);

const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");

// 1. Background paper wash + subtle radial depth
const bg = ctx.createRadialGradient(890, 325, 40, 820, 325, 760);
bg.addColorStop(0, "#151f38");
bg.addColorStop(0.55, C.paper);
bg.addColorStop(1, C.paperDeep);
ctx.fillStyle = bg;
ctx.fillRect(0, 0, W, H);

// Subtle parchment grain dots (deterministic PRNG)
let seed = 4219;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

ctx.save();
for (let i = 0; i < 1800; i++) {
  const x = rand() * W;
  const y = rand() * H;
  const a = rand() * 0.045;
  ctx.fillStyle = rand() > 0.5 ? `rgba(236,223,196,${a.toFixed(3)})` : `rgba(214,168,90,${a.toFixed(3)})`;
  ctx.fillRect(x, y, 1.5, 1.5);
}
ctx.restore();

// 2. Globe on the right side
const gx = 895;
const gy = 330;
const gr = 248;

// Outer atmospheric glow (matches haloFragment in shaders.ts)
const halo = ctx.createRadialGradient(gx, gy, gr * 0.94, gx, gy, gr * 1.38);
halo.addColorStop(0, "rgba(244, 215, 155, 0.36)");
halo.addColorStop(0.28, "rgba(214, 168, 90, 0.14)");
halo.addColorStop(0.65, "rgba(143, 184, 201, 0.05)");
halo.addColorStop(1, "rgba(11, 16, 32, 0)");
ctx.fillStyle = halo;
ctx.beginPath();
ctx.arc(gx, gy, gr * 1.38, 0, Math.PI * 2);
ctx.fill();

// Concentric orbital rings (matches ring + ring2 in haloFragment)
ctx.save();
ctx.strokeStyle = "rgba(236, 223, 196, 0.28)";
ctx.lineWidth = 1.25;
ctx.beginPath();
ctx.arc(gx, gy, gr * 1.06, 0, Math.PI * 2);
ctx.stroke();

ctx.strokeStyle = "rgba(236, 223, 196, 0.15)";
ctx.lineWidth = 1;
ctx.setLineDash([4, 6]);
ctx.beginPath();
ctx.arc(gx, gy, gr * 1.15, 0, Math.PI * 2);
ctx.stroke();
ctx.restore();

// Globe sphere base & clipping
const projection = geoOrthographic()
  .scale(gr)
  .translate([gx, gy])
  .rotate([-16, -12, -4])
  .clipAngle(90);

const pathGen = geoPath(projection, ctx);

ctx.save();
ctx.beginPath();
ctx.arc(gx, gy, gr, 0, Math.PI * 2);
ctx.clip();

// Ocean fill with subtle top-left directional illumination
const seaGrad = ctx.createRadialGradient(gx - gr * 0.32, gy - gr * 0.35, gr * 0.1, gx, gy, gr * 1.1);
seaGrad.addColorStop(0, "#15203a");
seaGrad.addColorStop(0.55, C.sea);
seaGrad.addColorStop(1, "#060913");
ctx.fillStyle = seaGrad;
ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);

// Latitude hatching on sea
ctx.strokeStyle = "rgba(236, 223, 196, 0.045)";
ctx.lineWidth = 1;
for (let y = gy - gr; y <= gy + gr; y += 6) {
  ctx.beginPath();
  ctx.moveTo(gx - gr, y);
  ctx.lineTo(gx + gr, y);
  ctx.stroke();
}

// Graticule lines (15 deg)
const graticule = geoGraticule().step([15, 15]);
ctx.beginPath();
pathGen(graticule());
ctx.strokeStyle = "rgba(214, 168, 90, 0.16)";
ctx.lineWidth = 0.85;
ctx.stroke();

// Equator line highlighted in brass
ctx.beginPath();
pathGen({
  type: "LineString",
  coordinates: Array.from({ length: 361 }, (_, i) => [i - 180, 0]),
});
ctx.strokeStyle = "rgba(214, 168, 90, 0.48)";
ctx.lineWidth = 1.4;
ctx.stroke();

// Landmasses
const landGrad = ctx.createLinearGradient(gx - gr, gy - gr, gx + gr, gy + gr);
landGrad.addColorStop(0, "#243252");
landGrad.addColorStop(0.55, C.land);
landGrad.addColorStop(1, "#11192c");

ctx.beginPath();
pathGen(land);
ctx.fillStyle = landGrad;
ctx.fill();

// Highlight a few featured countries (Nigeria 566, Japan 392, Italy 380, Brazil 076, Egypt 818) in warm brass wash
const featuredIds = new Set(["566", "818", "380", "250", "710", "504"]);
for (const feature of countries.features) {
  const id = String(feature.id);
  if (id === "566") {
    ctx.beginPath();
    pathGen(feature);
    ctx.fillStyle = "rgba(214, 168, 90, 0.46)";
    ctx.fill();
    ctx.strokeStyle = C.glow;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (featuredIds.has(id)) {
    ctx.beginPath();
    pathGen(feature);
    ctx.fillStyle = "rgba(143, 184, 201, 0.16)";
    ctx.fill();
  }
}

// Country borders
ctx.beginPath();
pathGen(borders);
ctx.strokeStyle = "rgba(236, 223, 196, 0.22)";
ctx.lineWidth = 0.7;
ctx.stroke();

// Coastlines
ctx.beginPath();
pathGen(land);
ctx.strokeStyle = "rgba(236, 223, 196, 0.62)";
ctx.lineWidth = 1.15;
ctx.stroke();

// Limb darkening shadow around sphere edge
const limb = ctx.createRadialGradient(gx - gr * 0.24, gy - gr * 0.24, gr * 0.45, gx, gy, gr);
limb.addColorStop(0, "rgba(244, 215, 155, 0.06)");
limb.addColorStop(0.68, "rgba(11, 16, 32, 0)");
limb.addColorStop(1, "rgba(5, 8, 16, 0.62)");
ctx.fillStyle = limb;
ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);

// Pin markers on notable cities
const pins = [
  { name: "NSUKKA", lon: 7.39, lat: 6.86, primary: true },
  { name: "CAIRO", lon: 31.23, lat: 30.04, primary: false },
  { name: "LISBON", lon: -9.14, lat: 38.72, primary: false },
  { name: "CAPE TOWN", lon: 18.42, lat: -33.92, primary: false },
];

for (const pin of pins) {
  const pt = projection([pin.lon, pin.lat]);
  if (!pt) continue;
  const [px, py] = pt;
  if (pin.primary) {
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(244, 215, 155, 0.25)";
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(px, py, pin.primary ? 4.2 : 3, 0, Math.PI * 2);
  ctx.fillStyle = pin.primary ? C.glow : C.accent2;
  ctx.fill();
  ctx.strokeStyle = C.paper;
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

ctx.restore();

// Crisp rim stroke on globe
ctx.beginPath();
ctx.arc(gx, gy, gr, 0, Math.PI * 2);
ctx.strokeStyle = "rgba(236, 223, 196, 0.55)";
ctx.lineWidth = 1.6;
ctx.stroke();

// Floating dust motes (matches ATLAS particles)
const moteColors = [C.glow, C.ink, C.accent2];
for (let i = 0; i < 42; i++) {
  const mx = 520 + rand() * 660;
  const my = 48 + rand() * 550;
  const r = 1 + rand() * 2.2;
  ctx.beginPath();
  ctx.arc(mx, my, r, 0, Math.PI * 2);
  ctx.fillStyle = moteColors[i % moteColors.length];
  ctx.globalAlpha = 0.2 + rand() * 0.45;
  ctx.fill();
}
ctx.globalAlpha = 1;

// 3. Signature Frame HUD Rulers (top & left)
const FRAME = 34;

// Top ruler background
ctx.fillStyle = "rgba(11, 16, 32, 0.92)";
ctx.fillRect(0, 0, W, FRAME);
ctx.fillRect(0, 0, FRAME, H);

// Striped accent band on inner edge of rulers
const stripeSize = 16;
for (let x = 0; x < W; x += stripeSize) {
  ctx.fillStyle = (x / stripeSize) % 2 === 0 ? C.accent : C.accent2;
  ctx.fillRect(x, FRAME - 4, stripeSize, 4);
}
for (let y = 0; y < H; y += stripeSize) {
  ctx.fillStyle = (y / stripeSize) % 2 === 0 ? C.accent : C.accent2;
  ctx.fillRect(FRAME - 4, y, 4, stripeSize);
}

// Ruler border lines
ctx.strokeStyle = C.ink;
ctx.lineWidth = 1.5;
ctx.beginPath();
ctx.moveTo(0, FRAME);
ctx.lineTo(W, FRAME);
ctx.moveTo(FRAME, 0);
ctx.lineTo(FRAME, H);
ctx.stroke();

// Top longitude ticks
ctx.font = '600 11px "JetBrainsMonoSemi", "JetBrainsMono", monospace';
ctx.fillStyle = C.ink;
ctx.textAlign = "center";
ctx.textBaseline = "middle";
const topTicks = [
  [180, "60°W"],
  [330, "30°W"],
  [480, "0°"],
  [630, "30°E"],
  [780, "60°E"],
  [930, "90°E"],
  [1080, "120°E"],
];
for (const [x, label] of topTicks) {
  ctx.fillText(label, x, 14);
  ctx.fillRect(x - 1, 22, 2, 7);
}

// Left latitude ticks
const leftTicks = [
  [155, "60°N"],
  [275, "30°N"],
  [395, "0°"],
  [515, "30°S"],
];
for (const [y, label] of leftTicks) {
  ctx.save();
  ctx.translate(14, y);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(label, 0, 0);
  ctx.restore();
  ctx.fillRect(22, y - 1, 7, 2);
}

// Diamond cursor beads on rulers
function drawDiamond(cx, cy, size) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = C.accent;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.5;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.strokeRect(-size / 2, -size / 2, size, size);
  ctx.restore();
}
drawDiamond(895, FRAME, 11);
drawDiamond(FRAME, 330, 11);

// Top-left Medallion (matches .medallion__disc in world.css)
const mx = 46;
const my = 46;
ctx.save();
ctx.beginPath();
ctx.arc(mx, my, 31, 0, Math.PI * 2);
ctx.fillStyle = C.paper;
ctx.fill();
ctx.strokeStyle = C.accent;
ctx.lineWidth = 2;
ctx.stroke();

ctx.beginPath();
ctx.arc(mx, my, 25, 0, Math.PI * 2);
ctx.strokeStyle = C.ink;
ctx.lineWidth = 1.8;
ctx.stroke();

// Globe icon inside medallion (matches public/favicon.svg)
ctx.beginPath();
ctx.arc(mx, my, 15, 0, Math.PI * 2);
ctx.strokeStyle = C.ink;
ctx.lineWidth = 1.6;
ctx.stroke();

ctx.beginPath();
ctx.ellipse(mx, my, 7, 15, 0, 0, Math.PI * 2);
ctx.strokeStyle = C.ink;
ctx.lineWidth = 1.25;
ctx.stroke();

ctx.beginPath();
ctx.moveTo(mx - 15, my);
ctx.lineTo(mx + 15, my);
ctx.strokeStyle = C.accent;
ctx.lineWidth = 1.8;
ctx.stroke();
ctx.restore();

// Bottom-right Compass Rose (matches FrameHud compass)
const cx = W - 56;
const cy = H - 56;
ctx.save();
ctx.translate(cx, cy);
ctx.beginPath();
ctx.arc(0, 0, 34, 0, Math.PI * 2);
ctx.fillStyle = "rgba(11, 16, 32, 0.85)";
ctx.fill();
ctx.strokeStyle = C.ink;
ctx.lineWidth = 1.4;
ctx.stroke();

ctx.beginPath();
ctx.arc(0, 0, 27, 0, Math.PI * 2);
ctx.setLineDash([1.5, 4]);
ctx.strokeStyle = "rgba(236, 223, 196, 0.5)";
ctx.lineWidth = 1;
ctx.stroke();
ctx.setLineDash([]);

// North needle
ctx.beginPath();
ctx.moveTo(0, -23);
ctx.lineTo(5.5, 0);
ctx.lineTo(0, 5);
ctx.lineTo(-5.5, 0);
ctx.closePath();
ctx.fillStyle = C.accent;
ctx.fill();

// South needle
ctx.beginPath();
ctx.moveTo(0, 23);
ctx.lineTo(5.5, 0);
ctx.lineTo(0, -5);
ctx.lineTo(-5.5, 0);
ctx.closePath();
ctx.fillStyle = "rgba(236, 223, 196, 0.45)";
ctx.fill();

ctx.font = '700 8px "JetBrainsMonoSemi", monospace';
ctx.fillStyle = C.paper;
ctx.textAlign = "center";
ctx.textBaseline = "middle";
ctx.fillText("N", 0, -13);
ctx.restore();

// 4. Left Editorial Typography Column
const leftX = 96;

// Eyebrow pill
ctx.save();
const pillText = "INTERACTIVE 3D ATLAS";
ctx.font = '600 13px "JetBrainsMonoSemi", "JetBrainsMono", monospace';
const pillW = ctx.measureText(pillText).width + 38;
const pillY = 128;

ctx.beginPath();
ctx.roundRect(leftX, pillY, pillW, 32, 16);
ctx.fillStyle = "rgba(214, 168, 90, 0.12)";
ctx.fill();
ctx.strokeStyle = "rgba(214, 168, 90, 0.55)";
ctx.lineWidth = 1.2;
ctx.stroke();

ctx.beginPath();
ctx.arc(leftX + 16, pillY + 16, 4, 0, Math.PI * 2);
ctx.fillStyle = C.accent;
ctx.fill();

ctx.fillStyle = C.glow;
ctx.textAlign = "left";
ctx.textBaseline = "middle";
ctx.fillText(pillText, leftX + 28, pillY + 16.5);
ctx.restore();

// Main Wordmark: "theworlder"
ctx.save();
ctx.font = 'italic 600 112px "CormorantGaramondItalic", Georgia, serif';
ctx.fillStyle = C.ink;
ctx.textAlign = "left";
ctx.textBaseline = "alphabetic";
ctx.shadowColor = "rgba(11, 16, 32, 0.85)";
ctx.shadowBlur = 18;
ctx.fillText("theworlder", leftX - 4, 274);
ctx.restore();

// Tagline: "an atlas that listens"
ctx.save();
ctx.font = '600 32px "FrauncesSemiBold", Georgia, serif';
ctx.fillStyle = C.accent;
ctx.textAlign = "left";
ctx.textBaseline = "alphabetic";
ctx.fillText("an atlas that listens", leftX, 326);
ctx.restore();

// Hairline accent divider
ctx.save();
const divGrad = ctx.createLinearGradient(leftX, 0, leftX + 360, 0);
divGrad.addColorStop(0, C.accent);
divGrad.addColorStop(0.55, "rgba(143, 184, 201, 0.55)");
divGrad.addColorStop(1, "rgba(143, 184, 201, 0)");
ctx.strokeStyle = divGrad;
ctx.lineWidth = 1.5;
ctx.beginPath();
ctx.moveTo(leftX, 356);
ctx.lineTo(leftX + 360, 356);
ctx.stroke();
ctx.restore();

// Body copy (2 clean lines)
ctx.save();
ctx.font = '400 22px "InterTight", sans-serif';
ctx.fillStyle = C.inkMuted;
ctx.textAlign = "left";
ctx.textBaseline = "alphabetic";
ctx.fillText("An interactive 3D planet that shifts its", leftX, 400);
ctx.fillText("colour, music, script & stories for every country.", leftX, 434);
ctx.restore();

// Feature micro-tags
const tags = ["3D GLOBE", "LIVE AMBIENCE", "GENERATIVE JOURNAL", "POSTCARDS"];
let tx = leftX;
const ty = 468;
ctx.font = '400 11.5px "JetBrainsMono", monospace';
ctx.textAlign = "left";
ctx.textBaseline = "middle";
for (const tag of tags) {
  const tw = ctx.measureText(tag).width + 20;
  ctx.beginPath();
  ctx.roundRect(tx, ty, tw, 26, 6);
  ctx.fillStyle = "rgba(23, 32, 54, 0.85)";
  ctx.fill();
  ctx.strokeStyle = "rgba(236, 223, 196, 0.24)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = C.ink;
  ctx.fillText(tag, tx + 10, ty + 13.5);
  tx += tw + 9;
}

// Footer metadata strip
ctx.save();
ctx.font = '600 14px "JetBrainsMonoSemi", "JetBrainsMono", monospace';
ctx.fillStyle = C.ink;
ctx.textAlign = "left";
ctx.textBaseline = "alphabetic";
ctx.fillText("theworlder.grabby.lol", leftX, 558);

ctx.font = '400 13px "JetBrainsMono", monospace';
ctx.fillStyle = "rgba(236, 223, 196, 0.62)";
ctx.fillText("built by Chibuzo Franklin Odigbo  ·  @Franklivania", leftX, 582);
ctx.restore();

// Outer subtle border frame
ctx.strokeStyle = "rgba(236, 223, 196, 0.22)";
ctx.lineWidth = 2;
ctx.strokeRect(1, 1, W - 2, H - 2);

const outPath = path.join(ROOT, "public", "og-image.png");
fs.writeFileSync(outPath, canvas.toBuffer("image/png"));
console.log(`Wrote ${outPath} (${W}x${H})`);
