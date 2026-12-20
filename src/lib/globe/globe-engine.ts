import * as THREE from "three";
import { surfaceVertex, surfaceFragment, haloVertex, haloFragment, lineVertex, lineFragment } from "./shaders";
import { mesh as topoMesh } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Palette } from "../themes/themes";
import citiesRaw from "../../data/cities.json";

const DEG = Math.PI / 180;
const R = 1;
const EARTH_KM = 6371;
// ?step=0.3 advances animations by a fixed time per frame (for testing on slow software GL)
const DEBUG_STEP = typeof location !== "undefined" && new URLSearchParams(location.search).get("step") ? Number(new URLSearchParams(location.search).get("step")) : null;
const MIN_ALT = 0.004;
const MAX_ALT = 3.6;

type City = { name: string; cc: string; lat: number; lon: number; pop: number; capital: boolean };
const CITIES: City[] = (citiesRaw as [string, string, number, number, number, number][])
  .map(([name, cc, lat, lon, pop, cap]) => ({ name, cc, lat, lon, pop, capital: cap === 1 }))
  .sort((a, b) => Number(b.capital) - Number(a.capital) || b.pop - a.pop);

export interface PickResult {
  lat: number; // degrees
  lon: number;
  index: number | null; // country index into countries.json
}

export interface FrameInfo {
  centerLat: number;
  centerLon: number;
  altitudeKm: number;
  cursor: PickResult | null;
  flat: boolean;
}

export interface GlobeCallbacks {
  onHover?: (pick: PickResult | null) => void;
  onSelect?: (pick: PickResult) => void;
  onFrame?: (info: FrameInfo) => void;
  onCityClick?: (city: { name: string; cc: string; lat: number; lon: number }) => void;
  onBadgeClick?: (index: number, at: { x: number; y: number }) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export interface Hud {
  labels: HTMLElement;
  rulerTop: HTMLElement;
  rulerLeft: HTMLElement;
  frame?: HTMLElement; // receives --bead-x / --bead-y for the ruler cursor beads
}

export interface Badge {
  index: number;
  cca2: string;
  lat: number;
  lon: number;
  areaSr: number;
  name: string;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrapPi = (a: number) => ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class GlobeEngine {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private uniforms: Record<string, THREE.IUniform>;
  private haloUniforms: Record<string, THREE.IUniform>;
  private halo: THREE.Mesh;
  private surface: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private clock = new THREE.Timer();
  private raf = 0;
  private disposed = false;

  // view state (radians / radius units)
  private lat = 12 * DEG;
  private lon = 8 * DEG;
  private alt = 2.4;
  private morph = 0;
  private morphTarget = 0;
  private vel = { lat: 0, lon: 0 };
  private fly: null | { from: { lat: number; lon: number; alt: number }; to: { lat: number; lon: number; alt: number }; t: number; dur: number } = null;
  private autoSpin = true;
  private selectT = 1;

  private palette = { from: null as Palette | null, to: null as Palette | null, t: 1 };
  private idData: Uint8ClampedArray | null = null;
  private idW = 0;
  private idH = 0;
  private pointer = { x: 0, y: 0, inside: false, down: false, moved: 0, lastX: 0, lastY: 0 };
  private hoverIndex: number | null = null;
  private hud: Hud | null = null;
  private labelPool: HTMLElement[] = [];
  private panelOffset = 0;
  private width = 1;
  private height = 1;

  private lite: boolean;
  private reveal = 0;
  private badges: Badge[] = [];
  private badgePool: HTMLElement[] = [];
  private extraCities: City[] = [];
  private extraCC = "";
  private topo: Topology | null = null;
  private borderLines: THREE.LineSegments | null = null;
  private selLines: THREE.LineSegments | null = null;
  private regionLines: THREE.LineSegments | null = null;

  private lost = false;
  private idle = 0; // frames since anything changed
  private spinTick = 0;
  private dpr = 1;
  private maxDpr = 1;
  private slowFrames = 0;
  private fastFrames = 0;

  constructor(private canvas: HTMLCanvasElement, private cb: GlobeCallbacks = {}, opts: { lite?: boolean } = {}) {
    this.lite = !!opts.lite;
    // failIfMajorPerformanceCaveat stays false: a slow GPU still beats no planet
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "default" });
    // integrated and software GPUs get a lighter mesh and a lower pixel ratio: one hiccup there can
    // take the whole browser's graphics process down, so we stay well inside their budget.
    let gpu = "";
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "");
    } catch {}
    const weak = /Intel|Mali|Adreno|PowerVR|SwiftShader|llvmpipe|Microsoft Basic|Software/i.test(gpu);
    this.maxDpr = Math.min(window.devicePixelRatio, this.lite || weak ? 1.25 : 1.5);
    this.dpr = this.maxDpr;
    this.renderer.setPixelRatio(this.dpr);
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
    this.renderer.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.0005, 100);

    const loader = new THREE.TextureLoader();
    const terrain = loader.load("/textures/terrain.png");
    terrain.wrapS = THREE.RepeatWrapping;
    terrain.anisotropy = weak ? 2 : 8;
    terrain.colorSpace = THREE.NoColorSpace;
    const borders = loader.load("/textures/borders.png");
    borders.wrapS = THREE.RepeatWrapping;
    borders.anisotropy = weak ? 2 : 8;
    const ids = loader.load("/textures/ids.png", (tex) => this.readIds(tex.image as HTMLImageElement));
    ids.wrapS = THREE.RepeatWrapping;
    ids.magFilter = THREE.NearestFilter;
    ids.minFilter = THREE.NearestFilter;
    ids.generateMipmaps = false;
    ids.colorSpace = THREE.NoColorSpace;

    const c = (hex: string) => new THREE.Color(hex);
    this.uniforms = {
      uTerrain: { value: terrain },
      uBorders: { value: borders },
      uIds: { value: ids },
      uIdSize: { value: new THREE.Vector2(2048, 1024) },
      uRot: { value: new THREE.Matrix3() },
      uCenterLon: { value: 0 },
      uCenterLat: { value: 0 },
      uMorph: { value: 0 },
      uExag: { value: 0.03 },
      uRadius: { value: R },
      uPaper: { value: c("#0b1020") },
      uInk: { value: c("#ecdfc4") },
      uLand: { value: c("#172036") },
      uSea: { value: c("#0b1020") },
      uAccent: { value: c("#d6a85a") },
      uAccent2: { value: c("#8fb8c9") },
      uHover: { value: 0 },
      uSelected: { value: 0 },
      uSelectT: { value: 1 },
      uTime: { value: 0 },
      uDetail: { value: 0 },
      uReveal: { value: 0 },
    };
    // the shading detail comes from the textures; the mesh only carries the relief, so it can stay modest
    const geo = this.lite || weak ? new THREE.PlaneGeometry(1, 1, 512, 256) : new THREE.PlaneGeometry(1, 1, 768, 384);
    geo.translate(0.5, 0.5, 0); // uv == position, centred at 0.5
    const mat = new THREE.ShaderMaterial({ vertexShader: surfaceVertex, fragmentShader: surfaceFragment, uniforms: this.uniforms });
    mat.extensions = { clipCullDistance: false, multiDraw: false };
    this.surface = new THREE.Mesh(geo, mat);
    this.surface.frustumCulled = false;
    this.scene.add(this.surface);

    this.haloUniforms = {
      uGlow: { value: c("#f4d79b") },
      uInk: { value: c("#ecdfc4") },
      uOpacity: { value: 1 },
      uRs: { value: 1 },
    };
    this.halo = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShaderMaterial({ vertexShader: haloVertex, fragmentShader: haloFragment, uniforms: this.haloUniforms, transparent: true, depthWrite: false }),
    );
    this.halo.renderOrder = -1;
    this.scene.add(this.halo);

    this.loadLines();
    this.bindInput();
    this.resize();
    this.loop();
  }

  // ---------- context loss: pause, wait for the browser to hand the GPU back, resume ----------
  private onLost = (e: Event) => {
    e.preventDefault(); // tells the browser we want the context restored
    this.lost = true;
    this.cb.onContextLost?.();
  };

  private onRestored = () => {
    // three.js re-creates its GL state and re-uploads textures/geometry on restore
    this.lost = false;
    this.dpr = Math.max(1, this.dpr - 0.25); // come back a little lighter
    this.renderer.setPixelRatio(this.dpr);
    this.resize();
    this.wake();
    this.cb.onContextRestored?.();
  };

  /** Something changed: draw the next frames. */
  wake() {
    this.idle = 0;
  }

  // ---------- public API ----------
  attachHud(hud: Hud) {
    this.hud = hud;
  }

  setPanelOffset(px: number) {
    this.wake();
    this.panelOffset = px;
    this.resize();
  }

  setPalette(p: Palette, instant = false) {
    this.wake();
    const current = this.currentPalette();
    this.palette = { from: current, to: p, t: instant ? 1 : 0 };
    if (instant) this.applyPalette(p, p, 1);
  }

  setFlat(flat: boolean) {
    this.wake();
    this.morphTarget = flat ? 1 : 0;
  }

  get isFlat() {
    return this.morphTarget === 1;
  }

  setSelected(index: number | null) {
    this.wake();
    this.buildSelectedOutline(index);
    this.uniforms.uSelected.value = index == null ? 0 : index + 1;
    this.selectT = 0;
    this.autoSpin = index == null;
  }

  flyTo(latDeg: number, lonDeg: number, altKm?: number, dur = 2.2) {
    this.wake();
    const to = { lat: latDeg * DEG, lon: lonDeg * DEG, alt: altKm != null ? clamp(altKm / EARTH_KM, MIN_ALT, MAX_ALT) : this.alt };
    // travel the short way round
    to.lon = this.lon + wrapPi(to.lon - this.lon);
    this.fly = { from: { lat: this.lat, lon: this.lon, alt: this.alt }, to, t: 0, dur };
    this.vel.lat = this.vel.lon = 0;
    this.autoSpin = false;
  }

  get altitudeKm() {
    return this.alt * EARTH_KM;
  }

  setAltitudeKm(km: number) {
    this.wake();
    this.fly = null;
    this.autoSpin = false;
    this.alt = clamp(km / EARTH_KM, MIN_ALT, MAX_ALT);
  }

  setBadges(b: Badge[]) {
    this.badges = b.filter((x) => x.areaSr > 0.00002).sort((a, c) => c.areaSr - a.areaSr);
  }

  /** Adds a country's full city list (rows: [name, lat, lon, pop, rank]) for close-up labels. */
  setCities(cc: string, rows: [string, number, number, number, number][]) {
    this.wake();
    this.extraCC = cc;
    this.extraCities = rows.map(([name, lat, lon, pop, rank]) => ({ name, cc, lat, lon, pop, capital: rank === 2 }));
  }

  nearestCity(lat: number, lon: number) {
    let best: City | null = null;
    let bd = Infinity;
    for (const c of this.extraCities.length ? this.extraCities : CITIES) {
      const d = (c.lat - lat) ** 2 + ((c.lon - lon) * Math.cos(lat * DEG)) ** 2;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best && bd < 4 ? best : null;
  }

  zoomBy(factor: number) {
    this.wake();
    this.fly = null;
    this.alt = clamp(this.alt * factor, MIN_ALT, MAX_ALT);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unbind?.();
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
    });
    for (const k of ["uTerrain", "uBorders", "uIds"]) (this.uniforms[k].value as THREE.Texture)?.dispose();
    // no forceContextLoss(): on some Windows drivers a lost context restarts the browser's whole GPU
    // process. The canvas is discarded by its owner and a fresh one is used for the next engine.
    this.renderer.dispose();
  }

  // ---------- line geometry ----------
  private lineMaterial(color: THREE.IUniform, opacity: number, lift: number) {
    const u = this.uniforms;
    return new THREE.ShaderMaterial({
      vertexShader: lineVertex,
      fragmentShader: lineFragment,
      uniforms: {
        uTerrain: u.uTerrain, uRot: u.uRot, uCenterLon: u.uCenterLon, uCenterLat: u.uCenterLat, uMorph: u.uMorph, uExag: u.uExag, uRadius: u.uRadius,
        uLift: { value: lift },
        uColor: color,
        uOpacity: { value: opacity },
      },
      transparent: true,
      depthWrite: false,
    });
  }

  private segmentsGeometry(lines: number[][][]) {
    let n = 0;
    for (const l of lines) n += l.length - 1;
    const pos = new Float32Array(n * 2 * 3);
    const ll = new Float32Array(n * 2 * 2);
    const mate = new Float32Array(n * 2 * 2);
    let k = 0;
    for (const l of lines) {
      for (let i = 0; i < l.length - 1; i++) {
        const a = l[i], b = l[i + 1];
        ll.set([a[0] * DEG, a[1] * DEG, b[0] * DEG, b[1] * DEG], k * 4);
        mate.set([b[0] * DEG, b[1] * DEG, a[0] * DEG, a[1] * DEG], k * 4);
        k++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("lonlat", new THREE.BufferAttribute(ll, 2));
    g.setAttribute("mate", new THREE.BufferAttribute(mate, 2));
    return g;
  }

  private loadLines() {
    fetch(this.lite ? "/geo/countries-110m.json" : "/geo/countries-50m.json")
      .then((r) => r.json())
      .then((topo: Topology) => {
        if (this.disposed) return;
        this.topo = topo;
        const m = topoMesh(topo, topo.objects.countries as GeometryCollection);
        const lines = this.segmentsGeometry(m.coordinates as number[][][]);
        this.borderLines = new THREE.LineSegments(lines, this.lineMaterial(this.uniforms.uInk, 0.7, 0.0006));
        this.borderLines.frustumCulled = false;
        this.borderLines.renderOrder = 1;
        this.scene.add(this.borderLines);
        const sel = this.uniforms.uSelected.value as number;
        if (sel > 0) this.buildSelectedOutline(sel - 1);
      })
      .catch(() => {});
  }

  private buildSelectedOutline(index: number | null) {
    if (this.selLines) {
      this.scene.remove(this.selLines);
      this.selLines.geometry.dispose();
      this.selLines = null;
    }
    if (index == null || !this.topo || this.lite) return;
    const geoms = (this.topo.objects.countries as GeometryCollection).geometries;
    const target = geoms[index];
    if (!target) return;
    const m = topoMesh(this.topo, this.topo.objects.countries as GeometryCollection, (a, b) => a === target || b === target);
    this.selLines = new THREE.LineSegments(this.segmentsGeometry(m.coordinates as number[][][]), this.lineMaterial(this.uniforms.uAccent, 1, 0.0006));
    this.selLines.frustumCulled = false;
    this.selLines.renderOrder = 2;
    (this.selLines.material as THREE.ShaderMaterial).depthFunc = THREE.LessEqualDepth;
    this.scene.add(this.selLines);
  }

  /** Inner borders of the selected country's states / provinces (lon, lat polylines), or null. */
  setRegionLines(lines: number[][][] | null) {
    if (this.regionLines) {
      this.scene.remove(this.regionLines);
      this.regionLines.geometry.dispose();
      (this.regionLines.material as THREE.Material).dispose();
      this.regionLines = null;
    }
    if (lines?.length) {
      this.regionLines = new THREE.LineSegments(this.segmentsGeometry(lines), this.lineMaterial(this.uniforms.uInk, 0.38, 0.0005));
      this.regionLines.frustumCulled = false;
      this.regionLines.renderOrder = 1;
      this.scene.add(this.regionLines);
    }
    this.wake();
  }

  // ---------- internals ----------
  private readIds(img: HTMLImageElement) {
    const cv = document.createElement("canvas");
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    this.idData = ctx.getImageData(0, 0, img.width, img.height).data;
    this.idW = img.width;
    this.idH = img.height;
  }

  countryAt(latDeg: number, lonDeg: number): number | null {
    if (!this.idData) return null;
    const x = Math.floor((((lonDeg + 180) / 360) % 1 + 1) % 1 * this.idW);
    const y = Math.floor(clamp((90 - latDeg) / 180, 0, 0.9999) * this.idH);
    const i = (y * this.idW + x) * 4;
    const v = this.idData[i] + this.idData[i + 1] * 256;
    return v === 0 ? null : v - 1;
  }

  private currentPalette(): Palette {
    const u = this.uniforms;
    const hex = (k: string) => "#" + (u[k].value as THREE.Color).getHexString();
    return { paper: hex("uPaper"), ink: hex("uInk"), land: hex("uLand"), sea: hex("uSea"), accent: hex("uAccent"), accent2: hex("uAccent2"), glow: "#" + (this.haloUniforms.uGlow.value as THREE.Color).getHexString() };
  }

  private applyPalette(a: Palette, b: Palette, t: number) {
    const set = (u: THREE.IUniform, x: string, y: string) => (u.value as THREE.Color).set(x).lerp(new THREE.Color(y), t);
    set(this.uniforms.uPaper, a.paper, b.paper);
    set(this.uniforms.uInk, a.ink, b.ink);
    set(this.uniforms.uLand, a.land, b.land);
    set(this.uniforms.uSea, a.sea, b.sea);
    set(this.uniforms.uAccent, a.accent, b.accent);
    set(this.uniforms.uAccent2, a.accent2, b.accent2);
    set(this.haloUniforms.uGlow, a.glow, b.glow);
    set(this.haloUniforms.uInk, a.ink, b.ink);
  }

  private unbind?: () => void;

  /** Moves the view by a screen-space delta, the same way for drags, swipes and two-finger pans. */
  private panBy(dx: number, dy: number) {
    const k = (this.alt * 0.9 + 0.02) / this.height;
    const dLon = -dx * k * (this.morph > 0.5 ? 1 : 1 / Math.max(0.25, Math.cos(this.lat)));
    const dLat = dy * k;
    this.lon += dLon;
    this.lat = clamp(this.lat + dLat, -this.latLimit(), this.latLimit());
    this.vel.lon = dLon;
    this.vel.lat = dLat;
    this.wake();
  }

  /** Zooms by a factor, pulling the view toward a screen point (like a map). */
  private zoomAt(f: number, x: number, y: number) {
    const p = this.pick(x, y);
    const before = this.alt;
    this.alt = clamp(this.alt * f, MIN_ALT, MAX_ALT);
    if (p && this.alt < before) {
      const k = (1 - this.alt / before) * 0.85;
      this.lat = clamp(this.lat + (p.lat * DEG - this.lat) * k, -this.latLimit(), this.latLimit());
      this.lon += wrapPi(p.lon * DEG - this.lon) * k;
    }
    this.wake();
  }

  /** On the flat map, keep the view inside the paper's top and bottom edges. */
  private latLimit() {
    if (this.morph < 0.5) return 85 * DEG;
    const halfView = Math.tan((this.camera.fov * DEG) / 2) * this.alt;
    return Math.max(5 * DEG, Math.PI / 2 - halfView);
  }

  private bindInput() {
    const el = this.canvas;
    // every active pointer (mouse, pen, or each finger)
    const pts = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const mid = () => {
      const a = [...pts.values()];
      return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
    };
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const onDown = (e: PointerEvent) => {
      // the first finger (or any mouse press) starts a fresh gesture: a pointer whose "up" the browser
      // never delivered (focus change, alt-tab) must not turn this tap into a two-finger gesture
      if (e.isPrimary) pts.clear();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
      this.fly = null;
      this.autoSpin = false;
      this.pointer.down = true;
      if (pts.size === 1) this.pointer.moved = 0;
      if (pts.size === 2) {
        pinch = mid().d;
        this.pointer.moved = 99; // a two-finger gesture is never a tap
      }
      this.wake();
    };
    const onMove = (e: PointerEvent) => {
      const l = local(e);
      this.pointer.x = l.x;
      this.pointer.y = l.y;
      this.pointer.inside = true;
      this.wake();
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      if (pts.size >= 2) {
        const before = mid();
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const after = mid();
        this.panBy(after.x - before.x, after.y - before.y);
        if (pinch > 0 && after.d > 0) {
          const r = el.getBoundingClientRect();
          this.zoomAt(pinch / after.d, after.x - r.left, after.y - r.top);
        }
        pinch = after.d;
        return;
      }
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.pointer.moved += Math.abs(dx) + Math.abs(dy);
      this.panBy(dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      const wasTap = pts.size === 1 && this.pointer.moved < 5;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
      if (pts.size === 0) this.pointer.down = false;
      if (wasTap) {
        const l = local(e);
        const p = this.pick(l.x, l.y);
        if (p) this.cb.onSelect?.(p);
      }
    };
    const onCancel = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size === 0) this.pointer.down = false;
      pinch = 0;
    };
    const onLeave = () => {
      this.pointer.inside = false;
      this.cb.onHover?.(null);
      this.uniforms.uHover.value = 0;
    };

    // Wheel: a mouse wheel zooms; a trackpad two-finger swipe pans (globe or flat);
    // a trackpad pinch arrives as ctrl+wheel and zooms.
    let trackpadUntil = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.fly = null;
      this.autoSpin = false;
      const l = local(e);
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      if (e.ctrlKey) {
        this.zoomAt(Math.exp(dy * 0.01), l.x, l.y);
        return;
      }
      const now = performance.now();
      const looksLikeTrackpad = e.deltaMode === 0 && (Math.abs(dx) > 0.5 || (Math.abs(dy) < 40 && dy % 1 !== 0) || Math.abs(dy) < 12);
      if (looksLikeTrackpad) trackpadUntil = now + 400;
      if (now < trackpadUntil) {
        this.panBy(-dx, -dy);
        return;
      }
      this.zoomAt(Math.exp(dy * 0.0012), l.x, l.y);
    };
    const onDbl = (e: MouseEvent) => {
      const l = local(e);
      const p = this.pick(l.x, l.y);
      if (p) this.flyTo(p.lat, p.lon, this.alt * EARTH_KM * 0.35, 1.4);
    };
    // a resize clears the canvas, so it must always be followed by a fresh frame (the loop sleeps when still)
    const onResize = () => {
      this.resize();
      this.wake();
    };
    // the canvas can also change size without a window resize (side panels, zoom): watch it directly
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    ro?.observe(el);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("lostpointercapture", onCancel);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("dblclick", onDbl);
    window.addEventListener("resize", onResize);
    this.unbind = () => {
      ro?.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("lostpointercapture", onCancel);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("dblclick", onDbl);
      window.removeEventListener("resize", onResize);
    };
  }

  private resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // shift the projection so the planet sits in the space left of the side panel
    this.camera.setViewOffset(w, h, this.panelOffset / 2, 0, w, h);
    this.camera.updateProjectionMatrix();
  }

  private morphEased() {
    return ease(clamp(this.morph, 0, 1));
  }

  /** Screen point -> lat/lon on the (undisplaced) surface. */
  pick(x: number, y: number): PickResult | null {
    const ndc = new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const ray = this.raycaster.ray;
    if (this.morph < 0.5) {
      const hit = ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), R * 1.004), new THREE.Vector3());
      if (!hit) return null;
      const inv = new THREE.Matrix3().copy(this.uniforms.uRot.value as THREE.Matrix3).transpose();
      const s = hit.clone().normalize().applyMatrix3(inv);
      const lat = Math.asin(clamp(s.y, -1, 1)) / DEG;
      const lon = Math.atan2(s.x, s.z) / DEG;
      return { lat, lon, index: this.countryAt(lat, lon) };
    }
    const hit = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
    if (!hit) return null;
    const lat = (this.lat + hit.y / R) / DEG;
    if (Math.abs(lat) > 90) return null;
    const lon = (wrapPi(this.lon + hit.x / R)) / DEG;
    if (Math.abs(hit.x / R) > Math.PI) return null;
    return { lat, lon, index: this.countryAt(lat, lon) };
  }

  /** lat/lon (deg) -> world position + whether it faces the camera. */
  private worldPos(latDeg: number, lonDeg: number, out: THREE.Vector3): boolean {
    const lat = latDeg * DEG;
    const lon = lonDeg * DEG;
    const s = new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)).applyMatrix3(this.uniforms.uRot.value as THREE.Matrix3);
    const m = this.morphEased();
    const dx = wrapPi(lon - this.lon);
    const flat = new THREE.Vector3(dx * R, (lat - this.lat) * R, 0);
    out.copy(s).multiplyScalar(R).lerp(flat, m);
    if (m < 0.5) {
      const toCam = this.camera.position.clone().sub(out).normalize();
      return s.dot(toCam) > 0.08;
    }
    return true;
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.clock.update();
    if (this.lost || document.hidden) return;
    const rawDt = this.clock.getDelta();
    const realDt = Math.min(rawDt, 0.05);
    const dt = DEBUG_STEP ?? realDt;
    const time = this.clock.getElapsed();

    // fly-to
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = ease(f.t);
      this.lat = f.from.lat + (f.to.lat - f.from.lat) * e;
      this.lon = f.from.lon + (f.to.lon - f.from.lon) * e;
      const dist = Math.hypot(f.to.lat - f.from.lat, f.to.lon - f.from.lon);
      const lift = Math.sin(Math.PI * f.t) * Math.min(1.2, dist * 0.45) * (this.morph > 0.5 ? 0.6 : 1);
      this.alt = Math.exp(Math.log(f.from.alt) + (Math.log(f.to.alt) - Math.log(f.from.alt)) * e) + lift;
      if (f.t >= 1) this.fly = null;
    } else if (!this.pointer.down) {
      this.lon += this.vel.lon;
      this.lat = clamp(this.lat + this.vel.lat, -this.latLimit(), this.latLimit());
      this.vel.lon *= 0.92;
      this.vel.lat *= 0.92;
      if (this.autoSpin) this.lon += dt * 0.035 * (this.morph > 0.5 ? 0.4 : 1);
    }

    if (this.reveal < 1) {
      this.reveal = Math.min(1, this.reveal + dt / 3.2);
      this.uniforms.uReveal.value = this.reveal;
    }
    this.morph += (this.morphTarget - this.morph) * Math.min(1, dt * 1.6);
    const m = this.morphEased();
    const detail = smooth(1.1, 0.06, this.alt);

    // palette transition
    if (this.palette.to && this.palette.from && this.palette.t < 1) {
      this.palette.t = Math.min(1, this.palette.t + dt / 1.4);
      this.applyPalette(this.palette.from, this.palette.to, ease(this.palette.t));
    }
    if (this.selectT < 1) this.selectT = Math.min(1, this.selectT + dt / 1.8);

    const u = this.uniforms;
    const rot = new THREE.Matrix4().makeRotationX(this.lat).multiply(new THREE.Matrix4().makeRotationY(-this.lon));
    (u.uRot.value as THREE.Matrix3).setFromMatrix4(rot);
    u.uCenterLon.value = this.lon;
    u.uCenterLat.value = this.lat;
    u.uMorph.value = this.morph;
    // relief stays readable from orbit but calms down as you descend so hills keep their shape
    u.uExag.value = 0.02 - 0.0145 * detail;
    u.uDetail.value = detail;
    u.uTime.value = time;
    u.uSelectT.value = ease(this.selectT);

    // camera: hovers above the view centre, tilting toward the horizon as you descend
    const tilt = 0.95 * smooth(0.9, 0.02, this.alt);
    const surfaceZ = R * (1 - m);
    const altEff = this.alt;
    this.camera.position.set(0, -Math.sin(tilt) * altEff, surfaceZ + Math.cos(tilt) * altEff);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, surfaceZ);
    this.camera.near = Math.max(0.0005, altEff * 0.05);
    this.camera.far = altEff + 8;
    this.camera.updateProjectionMatrix();

    // halo plane faces the camera through the globe centre
    this.halo.position.set(0, 0, 0);
    this.halo.quaternion.copy(this.camera.quaternion);
    const D = this.camera.position.length();
    this.haloUniforms.uRs.value = (R * D) / Math.sqrt(Math.max(1e-4, D * D - R * R));
    this.haloUniforms.uOpacity.value = (1 - m) * (1 - smooth(0.6, 0.15, this.alt));
    this.halo.scale.setScalar(Math.max(1, this.haloUniforms.uRs.value as number) * 0.9);

    // only draw when something is moving; when still, refresh a few times a second for the sea ripple
    const active =
      !!this.fly || this.pointer.down || Math.abs(this.vel.lon) + Math.abs(this.vel.lat) > 1e-6 ||
      Math.abs(this.morphTarget - this.morph) > 1e-3 || this.palette.t < 1 || this.selectT < 1 || this.reveal < 1;
    const busy = active || this.autoSpin;
    if (busy) this.idle = 0;
    else this.idle++;
    // the slow idle spin only needs ~30 frames a second; interaction and flights get every frame
    this.spinTick = (this.spinTick + 1) % 2;
    // when nothing moves the GPU gets no work at all (the sea ripple waits for the next touch)
    const draw = active ? true : this.autoSpin ? this.spinTick === 0 : this.idle < 3;
    if (!draw) return;
    this.renderer.render(this.scene, this.camera);
    if (busy && DEBUG_STEP == null) this.adapt(rawDt);

    // hover
    let cursor: PickResult | null = null;
    if (this.pointer.inside && !this.pointer.down) {
      cursor = this.pick(this.pointer.x, this.pointer.y);
      const idx = cursor?.index ?? null;
      if (idx !== this.hoverIndex) {
        this.hoverIndex = idx;
        u.uHover.value = idx == null ? 0 : idx + 1;
        this.wake();
        this.cb.onHover?.(cursor);
      }
    }

    if (this.hud) {
      if (this.hud.frame) {
        this.hud.frame.style.setProperty("--bead-x", `${this.pointer.inside ? this.pointer.x : -100}px`);
        this.hud.frame.style.setProperty("--bead-y", `${this.pointer.inside ? this.pointer.y : -100}px`);
      }
      this.drawBadges();
      this.drawLabels();
      if ((this.frame = (this.frame + 1) % 3) === 0) this.drawRulers();
    }
    this.cb.onFrame?.({
      centerLat: this.lat / DEG,
      centerLon: wrapPi(this.lon) / DEG,
      altitudeKm: this.alt * EARTH_KM,
      cursor,
      flat: this.morphTarget === 1,
    });
  };

  /** Keeps frames under budget on integrated GPUs by trading pixel density, never stalling the GPU. */
  private adapt(frameSec: number) {
    if (frameSec > 1 / 40) {
      this.fastFrames = 0;
      if (++this.slowFrames > 20 && this.dpr > 1) {
        this.dpr = Math.max(1, +(this.dpr - 0.25).toFixed(2));
        this.renderer.setPixelRatio(this.dpr);
        this.resize();
        this.slowFrames = 0;
      }
    } else if (frameSec < 1 / 58) {
      this.slowFrames = Math.max(0, this.slowFrames - 1);
      if (++this.fastFrames > 240 && this.dpr < this.maxDpr) {
        this.dpr = Math.min(this.maxDpr, +(this.dpr + 0.25).toFixed(2));
        this.renderer.setPixelRatio(this.dpr);
        this.resize();
        this.fastFrames = 0;
      }
    }
  }

  private project(v: THREE.Vector3) {
    const p = v.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.width, y: (-p.y * 0.5 + 0.5) * this.height, z: p.z };
  }

  private drawLabels() {
    const layer = this.hud!.labels;
    const altKm = this.alt * EARTH_KM;
    const minPop = altKm > 9000 ? Infinity : altKm > 5000 ? 8e6 : altKm > 2500 ? 3e6 : altKm > 1200 ? 1e6 : altKm > 500 ? 2.5e5 : altKm > 200 ? 6e4 : 0;
    const showCapitals = altKm < 7000;
    const pool = altKm < 1600 && this.extraCities.length ? [...this.extraCities, ...CITIES.filter((c) => c.cc !== this.extraCC)] : CITIES;
    const taken: { x: number; y: number }[] = [];
    let used = 0;
    const v = new THREE.Vector3();
    for (const c of pool) {
      if (used >= (this.lite ? 18 : 42)) break;
      if (!(c.pop >= minPop || (showCapitals && c.capital))) continue;
      if (!this.worldPos(c.lat, c.lon, v)) continue;
      const s = this.project(v);
      if (s.z > 1 || s.x < 40 || s.y < 40 || s.x > this.width - this.panelOffset - 10 || s.y > this.height - 10) continue;
      if (taken.some((t) => Math.abs(t.x - s.x) < 90 && Math.abs(t.y - s.y) < 22)) continue;
      taken.push(s);
      let el = this.labelPool[used];
      if (!el) {
        el = document.createElement("button");
        el.className = "city-label";
        // labels move as the globe redraws, so the release can land beside the label and the browser
        // never fires "click": count a press on the label and a release close to it as the tap
        el.addEventListener("pointerdown", (e) => {
          const d = el!.dataset;
          const city = { name: d.name!, cc: d.cc!, lat: Number(d.lat), lon: Number(d.lon) };
          const x0 = e.clientX, y0 = e.clientY, t0 = performance.now();
          const up = (u: PointerEvent) => {
            window.removeEventListener("pointerup", up, true);
            if (Math.hypot(u.clientX - x0, u.clientY - y0) < 8 && performance.now() - t0 < 700) this.cb.onCityClick?.(city);
          };
          window.addEventListener("pointerup", up, true);
        });
        el.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          const d = el!.dataset;
          this.cb.onCityClick?.({ name: d.name!, cc: d.cc!, lat: Number(d.lat), lon: Number(d.lon) });
        });
        layer.appendChild(el);
        this.labelPool.push(el);
      }
      if (el.dataset.name !== c.name) {
        el.dataset.name = c.name;
        el.dataset.cc = c.cc;
        el.dataset.lat = String(c.lat);
        el.dataset.lon = String(c.lon);
        el.textContent = c.name;
        el.classList.toggle("is-capital", c.capital);
      }
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
      el.style.display = "";
      used++;
    }
    for (let i = used; i < this.labelPool.length; i++) this.labelPool[i].style.display = "none";
  }

  private drawBadges() {
    const layer = this.hud!.labels;
    const altKm = this.alt * EARTH_KM;
    const show = altKm > 1400 && altKm < 17000 && this.reveal >= 1;
    const minArea = altKm > 11000 ? 0.012 : altKm > 7000 ? 0.004 : altKm > 4000 ? 0.0012 : 0.0003;
    let used = 0;
    const v = new THREE.Vector3();
    const taken: { x: number; y: number }[] = [];
    if (show) {
      for (const b of this.badges) {
        if (used >= (this.lite ? 12 : 30)) break;
        if (b.areaSr < minArea || b.index === (this.uniforms.uSelected.value as number) - 1) continue;
        if (!this.worldPos(b.lat, b.lon, v)) continue;
        const s = this.project(v);
        if (s.x < 50 || s.y < 50 || s.x > this.width - this.panelOffset - 20 || s.y > this.height - 40) continue;
        if (taken.some((t) => Math.abs(t.x - s.x) < 34 && Math.abs(t.y - s.y) < 26)) continue;
        taken.push(s);
        let el = this.badgePool[used];
        if (!el) {
          el = document.createElement("button");
          el.className = "flag-badge";
          el.innerHTML = '<img alt="" loading="lazy" decoding="async"/>';
          el.addEventListener("click", (ev) => {
            const i = Number(el!.dataset.index);
            this.cb.onBadgeClick?.(i, { x: (ev as MouseEvent).clientX, y: (ev as MouseEvent).clientY });
          });
          layer.appendChild(el);
          this.badgePool.push(el);
        }
        if (el.dataset.cc !== b.cca2) {
          el.dataset.cc = b.cca2;
          el.dataset.index = String(b.index);
          el.title = b.name;
          el.setAttribute("aria-label", b.name);
          (el.firstChild as HTMLImageElement).src = `/flags/${b.cca2}.svg`;
        }
        el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
        el.style.display = "";
        used++;
      }
    }
    for (let i = used; i < this.badgePool.length; i++) this.badgePool[i].style.display = "none";
  }

  private tickStep() {
    const a = this.alt;
    return a > 1.6 ? 30 : a > 0.7 ? 15 : a > 0.3 ? 10 : a > 0.12 ? 5 : a > 0.04 ? 2 : a > 0.015 ? 1 : 0.5;
  }

  private rulerCache = { top: "", left: "" };
  private frame = 0;

  private drawRulers() {
    const step = this.tickStep();
    const fmt = (v: number, pos: string, neg: string) => {
      const r = Math.round(v / step) * step;
      const a = Math.abs(r);
      const s = step < 1 ? a.toFixed(1) : String(Math.round(a));
      return r === 0 ? `0°` : `${s}°${r > 0 ? pos : neg}`;
    };
    const cx = (this.width - this.panelOffset) / 2;
    const cy = this.height / 2;
    const top: string[] = [];
    let prev: number | null = null;
    for (let x = 0; x <= this.width - this.panelOffset; x += 4) {
      const p = this.pick(x, cy);
      if (!p) { prev = null; continue; }
      const k = Math.floor(p.lon / step);
      if (prev !== null && k !== prev && Math.abs(k - prev) === 1) {
        const val = Math.max(k, prev) * step;
        top.push(`<span style="left:${x}px">${fmt(val, "E", "W")}</span>`);
      }
      prev = k;
    }
    const left: string[] = [];
    prev = null;
    for (let y = 0; y <= this.height; y += 4) {
      const p = this.pick(cx, y);
      if (!p) { prev = null; continue; }
      const k = Math.floor(p.lat / step);
      if (prev !== null && k !== prev && Math.abs(k - prev) === 1) {
        const val = Math.max(k, prev) * step;
        left.push(`<span style="top:${y}px">${fmt(val, "N", "S")}</span>`);
      }
      prev = k;
    }
    const t = top.join("");
    const l = left.join("");
    if (t !== this.rulerCache.top) { this.hud!.rulerTop.innerHTML = t; this.rulerCache.top = t; }
    if (l !== this.rulerCache.left) { this.hud!.rulerLeft.innerHTML = l; this.rulerCache.left = l; }
  }
}
