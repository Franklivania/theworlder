// Full-screen burn-fade: the outgoing ambience is painted as a paper sheet that burns away
// from the click point in blotches, leaving an ember edge, to reveal the new country beneath.

const VERT = `#version 300 es
in vec2 p;
out vec2 vUv;
void main() { vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform float uT;          // 0 -> 1 progress
uniform vec2 uOrigin;      // uv of the burn origin
uniform vec2 uAspect;
uniform vec3 uOld;         // outgoing paper
uniform vec3 uOldInk;
uniform vec3 uEmber;       // incoming glow
uniform vec3 uChar;
uniform float uSeed;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }

void main() {
  vec2 q = (vUv - uOrigin) * uAspect;
  float d = length(q);
  // blotchy front: distance warped by large + small noise, plus a few independent blotches
  float n = fbm(vUv * 3.2) * 0.55 + fbm(vUv * 11.0) * 0.18;
  float blot = smoothstep(0.62, 0.8, fbm(vUv * 2.1 + 7.3)) * 0.35;
  float front = uT * 2.45 - 0.08 - (d + n - blot);
  float burnt = smoothstep(0.0, 0.015, front);
  float ember = smoothstep(-0.005, 0.02, front) - smoothstep(0.02, 0.09, front);
  float charred = smoothstep(-0.09, 0.0, front) * (1.0 - burnt);
  // the sheet: old paper with a faint ink wash and fibres
  vec3 sheet = mix(uOld, uOldInk, fbm(vUv * 40.0) * 0.06);
  sheet = mix(sheet, uChar, charred * 0.85);
  vec3 col = mix(sheet, uEmber, ember);
  float alpha = max(1.0 - burnt, ember * 0.9);
  o = vec4(col, alpha);
}`;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class BurnOverlay {
  private gl: WebGL2RenderingContext | null;
  private prog: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private raf = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.gl = null;
  }

  /** The context is created on the first burn, not at load, and released on dispose. */
  private ensure(): boolean {
    if (this.gl && !this.gl.isContextLost()) return !!this.prog;
    this.gl = this.canvas.getContext("webgl2", { premultipliedAlpha: false, alpha: true, powerPreference: "low-power" });
    if (!this.gl) return false;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    this.prog = prog;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    for (const u of ["uT", "uOrigin", "uAspect", "uOld", "uOldInk", "uEmber", "uChar", "uSeed"]) this.loc[u] = gl.getUniformLocation(prog, u);
    return gl.getProgramParameter(prog, gl.LINK_STATUS) === true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    try {
      this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {}
    this.gl = null;
    this.prog = null;
  }

  /** Burns away a sheet of `from` colours, origin in screen pixels. */
  play(from: { paper: string; ink: string }, ember: string, origin: { x: number; y: number }, duration = 1500): Promise<void> {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    let ok = false;
    try {
      ok = this.ensure();
    } catch {
      ok = false;
    }
    const gl = this.gl;
    if (!ok || !gl || !this.prog) return Promise.resolve();
    cancelAnimationFrame(this.raf);
    const dpr = Math.min(window.devicePixelRatio, 1); // a soft burn edge does not need retina pixels
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.prog);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(this.loc.uOrigin, origin.x / w, 1 - origin.y / h);
    gl.uniform2f(this.loc.uAspect, w / Math.max(w, h), h / Math.max(w, h));
    gl.uniform3fv(this.loc.uOld, hexToRgb(from.paper));
    gl.uniform3fv(this.loc.uOldInk, hexToRgb(from.ink));
    gl.uniform3fv(this.loc.uEmber, hexToRgb(ember));
    gl.uniform3fv(this.loc.uChar, [0.12, 0.07, 0.04]);
    gl.uniform1f(this.loc.uSeed, Math.random() * 100);
    this.canvas.style.opacity = "1";
    const start = performance.now();
    return new Promise((resolve) => {
      const frame = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(this.loc.uT, t);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (t < 1) this.raf = requestAnimationFrame(frame);
        else {
          this.canvas.style.opacity = "0";
          resolve();
        }
      };
      frame();
    });
  }
}
