// GLSL for the planet surface. Written in GLSL1 style; three.js upgrades it to GLSL 3.00 ES on WebGL2.

export const surfaceVertex = /* glsl */ `
uniform sampler2D uTerrain;
uniform mat3 uRot;          // rotates absolute sphere positions so the view centre faces +z
uniform float uCenterLon;   // radians
uniform float uCenterLat;   // radians
uniform float uMorph;       // 0 = globe, 1 = flat map
uniform float uExag;        // height exaggeration (fraction of radius)
uniform float uRadius;

varying vec2 vTuv;
varying float vLat;
varying float vLon;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vHeight;
varying float vFacing;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float heightAt(vec2 tuv) {
  vec4 t = texture2D(uTerrain, tuv);
  // the blurred water mask (blue channel) ramps relief down to the shore, so coasts are slopes, not walls
  float land = (1.0 - smoothstep(0.47, 0.53, t.g)) * (1.0 - smoothstep(0.05, 0.6, t.b));
  return t.r * land;
}

// dx: longitude offset from view centre (radians), lat: absolute latitude (radians)
vec3 surfacePos(float dx, float lat, out float h) {
  float lon = uCenterLon + dx;
  vec2 tuv = vec2(lon / TAU + 0.5, lat / PI + 0.5);
  h = heightAt(tuv);
  vec3 s = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  vec3 globe = (uRot * s) * uRadius * (1.0 + h * uExag);
  vec3 flatP = vec3(dx * uRadius, (lat - uCenterLat) * uRadius, h * uExag * uRadius * 1.6);
  // unroll from the centre outwards so the sphere peels open like a scroll
  float m = smoothstep(0.0, 1.0, clamp(uMorph * 1.6 - abs(dx) / PI * 0.6, 0.0, 1.0));
  return mix(globe, flatP, m);
}

void main() {
  float dx = (uv.x - 0.5) * TAU;
  float lat = (uv.y - 0.5) * PI;
  float h;
  vec3 p = surfacePos(dx, lat, h);
  float e = 0.0035;
  float h1; float h2;
  vec3 px = surfacePos(dx + e, lat, h1);
  vec3 py = surfacePos(dx, clamp(lat + e, -1.5707, 1.5707), h2);
  vec3 n = normalize(cross(px - p, py - p));
  if (abs(lat) > 1.565) n = normalize(mix(p, vec3(0.0, 0.0, 1.0), uMorph));

  float lon = uCenterLon + dx;
  vTuv = vec2(lon / TAU + 0.5, lat / PI + 0.5);
  vLat = lat;
  vLon = lon;
  vHeight = h;
  vNormal = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vViewPos = mv.xyz;
  vFacing = dot(normalize(-mv.xyz), vNormal);
  gl_Position = projectionMatrix * mv;
}
`;

export const surfaceFragment = /* glsl */ `
uniform sampler2D uTerrain;
uniform sampler2D uBorders;
uniform sampler2D uIds;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uLand;
uniform vec3 uSea;
uniform vec3 uAccent;
uniform vec3 uAccent2;
uniform float uHover;      // hovered country index + 1, 0 = none
uniform float uSelected;   // selected country index + 1
uniform float uSelectT;    // 0..1 burn-in of the selection
uniform float uTime;
uniform float uDetail;     // 0 far .. 1 close (fades in fine contours and graticule density)
uniform float uMorph;
uniform vec2 uIdSize;
uniform float uReveal;     // 0..1 intro: the planet is inked in from the centre outwards

varying vec2 vTuv;
varying float vLat;
varying float vLon;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vHeight;
varying float vFacing;

const float PI = 3.14159265359;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5; float s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }

float aaLine(float coord, float spacing, float width) {
  float c = coord / spacing;
  float d = abs(fract(c - 0.5) - 0.5) / max(fwidth(c), 1e-5);
  return 1.0 - smoothstep(width - 0.5, width + 0.5, d);
}

float countryAt(vec2 uv) {
  vec4 c = texture2D(uIds, uv);
  return floor(c.r * 255.0 + 0.5) + floor(c.g * 255.0 + 0.5) * 256.0;
}

void main() {
  vec4 t = texture2D(uTerrain, vTuv);
  float water = smoothstep(0.47, 0.53, t.g);
  float h = t.r * (1.0 - water);
  vec3 n = normalize(vNormal);
  vec3 L = normalize(vec3(-0.45, 0.55, 0.7));
  float diff = clamp(dot(n, L), 0.0, 1.0);

  // ---- land: paper wash, darker ink on high ground, layered contour lines, hillshade
  vec3 land = mix(uLand, mix(uLand, uInk, 0.42), smoothstep(0.05, 0.85, h));
  float contours = aaLine(h * 14.0, 1.0, 0.6) * 0.22 + aaLine(h * 42.0, 1.0, 0.5) * 0.12 * uDetail;
  land = mix(land, uInk, contours * smoothstep(0.02, 0.06, h));
  land *= mix(1.0, 0.86 + 0.2 * diff, smoothstep(0.02, 0.12, h));
  land = min(land, vec3(1.0));
  // plains get a faint stipple, hills a hatch along the light

  // ---- sea: paper with latitude hatching and coastal ripple lines
  float hatch = aaLine(vLat * 57.2958, 1.5 - 0.9 * uDetail, 0.45) * 0.09;
  vec3 sea = mix(uSea, uInk, hatch);
  float coastDist = abs(t.g - 0.5);
  float coast = 1.0 - smoothstep(0.0, fwidth(t.g) * 1.6 + 0.004, coastDist);
  float ripple = (1.0 - smoothstep(0.5, 0.98, t.g)) * aaLine(t.g * 10.0 + uTime * 0.05, 1.0, 0.5) * 0.18;
  sea = mix(sea, uInk, ripple);

  vec3 col = mix(land, sea, water);
  col = mix(col, uInk, coast * 0.35 * (1.0 - uDetail));

  // ---- borders
  float borderRaw = texture2D(uBorders, vTuv).a;
  // keep border lines thin at any zoom: take the centre of the (blurred) texture line
  float bw = max(fwidth(borderRaw), 0.02);
  float border = mix(borderRaw, smoothstep(0.5 - bw, 0.5 + bw, borderRaw), smoothstep(0.1, 0.5, uDetail));
  col = mix(col, uInk, border * 0.12 * (1.0 - uDetail) * (1.0 - water * 0.6));

  // ---- graticule (15 deg, 5 deg when close)
  float g = max(aaLine(vLat * 57.2958, 15.0, 0.5), aaLine(vLon * 57.2958, 15.0, 0.5)) * 0.16;
  g = max(g, max(aaLine(vLat * 57.2958, 5.0, 0.4), aaLine(vLon * 57.2958, 5.0, 0.4)) * 0.08 * uDetail);
  float equator = aaLine(vLat * 57.2958 + 90.0, 180.0, 0.7) * 0.25;
  col = mix(col, uAccent, max(g, equator) * (0.6 + 0.4 * water));

  // ---- country highlight
  float id = countryAt(vTuv);
  float isHover = 1.0 - step(0.5, abs(id - uHover));
  isHover *= step(0.5, uHover);
  float isSel = (1.0 - step(0.5, abs(id - uSelected))) * step(0.5, uSelected);
  col = mix(col, mix(col, uAccent, 0.35), isHover * (1.0 - isSel) * (1.0 - water));
  // selected country: a light wash, a crisp outline, and an ember line during the burn-in
  vec2 px = vec2(1.0 / 2048.0, 1.0 / 1024.0) * 2.0;
  float selHere = isSel;
  float edgeSel = 0.0;
  // the neighbour test only runs on land near the selection, and only once (4 reads, not 8)
  if (uSelected > 0.5 && water < 0.99) {
    float near = selHere;
    near = max(near, 1.0 - step(0.5, abs(countryAt(vTuv + vec2(px.x, 0.0)) - uSelected)));
    near = max(near, 1.0 - step(0.5, abs(countryAt(vTuv - vec2(px.x, 0.0)) - uSelected)));
    near = max(near, 1.0 - step(0.5, abs(countryAt(vTuv + vec2(0.0, px.y)) - uSelected)));
    near = max(near, 1.0 - step(0.5, abs(countryAt(vTuv - vec2(0.0, px.y)) - uSelected)));
    float coastThin = 1.0 - smoothstep(0.0, fwidth(t.g) * 1.2 + 1e-4, abs(t.g - 0.5));
    edgeSel = near * max(border, coastThin * selHere);
    // along shores the id map is coarser than the coastline: let the wash reach the real shore
    selHere = max(selHere, near * smoothstep(0.02, 0.2, t.b));
  }
  if (selHere > 0.5) {
    float nz = fbm(vTuv * vec2(260.0, 130.0));
    float front = uSelectT * 1.15 - nz;
    float filled = smoothstep(0.0, 0.04, front);
    float ember = smoothstep(0.0, 0.03, front) - smoothstep(0.03, 0.12, front);
    vec3 sel = mix(col, uAccent, 0.16 + 0.14 * h);
    col = mix(col, sel, filled * (1.0 - water));
    col = mix(col, uAccent2, ember * 0.8 * (1.0 - water));
  }
  col = mix(col, uAccent, edgeSel * uSelectT * (1.0 - uDetail));

  // ---- paper grain + limb darkening on the globe
  float grain = (hash(gl_FragCoord.xy + fract(uTime) * 13.0) - 0.5) * 0.035;
  col += grain;
  float limb = mix(smoothstep(-0.05, 0.55, vFacing), 1.0, uMorph);
  col = mix(uPaper, col, 0.35 + 0.65 * limb);

  // intro reveal: an ink front sweeps outward over blank paper
  if (uReveal < 1.0) {
    float r = length(vec2(vLon - 0.15, vLat * 1.4)) / 3.4 + fbm(vTuv * vec2(40.0, 20.0)) * 0.22;
    float front = uReveal * 1.35 - r;
    float shown = smoothstep(0.0, 0.03, front);
    float edge = smoothstep(-0.015, 0.0, front) - smoothstep(0.0, 0.035, front);
    col = mix(uPaper, col, shown);
    col = mix(col, uAccent, edge * 0.9);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export const haloVertex = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Soft halo around the globe silhouette; uRs is the silhouette radius on the halo plane.
export const haloFragment = /* glsl */ `
uniform vec3 uGlow;
uniform vec3 uInk;
uniform float uOpacity;
uniform float uRs;
varying vec2 vP;
void main() {
  float r = length(vP) / uRs;
  if (r < 0.995) discard;
  float glow = exp(-(r - 1.0) * 9.0);
  float ring = (1.0 - smoothstep(0.0, 0.012, abs(r - 1.06))) * 0.35;
  float ring2 = (1.0 - smoothstep(0.0, 0.008, abs(r - 1.16))) * 0.18;
  vec3 col = mix(uGlow, uInk, ring + ring2);
  gl_FragColor = vec4(col, (glow * 0.85 + ring + ring2) * uOpacity);
}
`;

// Borders and coastlines as real line geometry: hairline-crisp at every zoom.
// Each vertex carries its own lon/lat and its partner's, so segments that would
// stretch across the flat map's seam can be collapsed.
export const lineVertex = /* glsl */ `
uniform sampler2D uTerrain;
uniform mat3 uRot;
uniform float uCenterLon;
uniform float uCenterLat;
uniform float uMorph;
uniform float uExag;
uniform float uRadius;
uniform float uLift;
attribute vec2 lonlat;
attribute vec2 mate;
varying float vFacing;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float wrapPi(float a) { return mod(a + PI, TAU) - PI; }

float heightAt(vec2 tuv) {
  vec4 t = texture2D(uTerrain, tuv);
  float land = (1.0 - smoothstep(0.47, 0.53, t.g)) * (1.0 - smoothstep(0.05, 0.6, t.b));
  return t.r * land;
}

void main() {
  float lon = lonlat.x;
  float lat = lonlat.y;
  float dx = wrapPi(lon - uCenterLon);
  float dxMate = wrapPi(mate.x - uCenterLon);
  vec2 tuv = vec2(lon / TAU + 0.5, lat / PI + 0.5);
  float h = heightAt(tuv);
  vec3 s = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  vec3 globe = (uRot * s) * uRadius * (1.0 + h * uExag + uLift);
  vec3 flatP = vec3(dx * uRadius, (lat - uCenterLat) * uRadius, h * uExag * uRadius * 1.6 + uLift * uRadius);
  float m = smoothstep(0.0, 1.0, clamp(uMorph * 1.6 - abs(dx) / PI * 0.6, 0.0, 1.0));
  vec3 p = mix(globe, flatP, m);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  // a segment crossing the seam of the unrolled map is pushed out of view
  if (m > 0.01 && abs(dx - dxMate) > PI) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  vFacing = dot(normalize(-mv.xyz), normalize(normalMatrix * mix(uRot * s, vec3(0.0, 0.0, 1.0), m)));
}
`;

export const lineFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vFacing;
void main() {
  if (vFacing < -0.02) discard;
  gl_FragColor = vec4(uColor, uOpacity * smoothstep(-0.02, 0.2, vFacing));
}
`;
