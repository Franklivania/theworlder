// Full-screen burn-fade: the outgoing ambience is painted as a paper sheet that burns away from the
// click point in blotches, leaving an ember edge, to reveal the new country beneath.
//
// This runs on a plain 2D canvas at a low internal resolution (the soft edge does not need more) so
// it never opens a second WebGL context. On some Windows drivers one extra context is enough to
// reset the browser's graphics process, so the planet keeps the only one.

const W = 288;
const H = 162;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function makeNoise(seed: number) {
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  return (x: number, y: number, oct: number) => {
    let s = 0, a = 0.5;
    for (let i = 0; i < oct; i++) {
      s += a * noise(x, y);
      x *= 2.07;
      y *= 2.07;
      a *= 0.5;
    }
    return s;
  };
}

export class BurnOverlay {
  private ctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private image: ImageData | null = null;
  private field = new Float32Array(W * H);
  private fibre = new Float32Array(W * H);

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext("2d", { alpha: true });
    canvas.style.imageRendering = "auto";
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.canvas.style.opacity = "0";
    this.ctx = null;
    this.image = null;
  }

  /** Burns away a sheet of `from` colours, origin in screen pixels. */
  play(from: { paper: string; ink: string }, ember: string, origin: { x: number; y: number }, duration = 1500): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    cancelAnimationFrame(this.raf);

    const fbm = makeNoise(Math.random() * 100);
    const vw = window.innerWidth, vh = window.innerHeight;
    const ox = origin.x / vw, oy = origin.y / vh; // y down here
    const ax = vw / Math.max(vw, vh), ay = vh / Math.max(vw, vh);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const u = x / W, v = y / H;
        const d = Math.hypot((u - ox) * ax, (v - oy) * ay);
        const n = fbm(u * 3.2, v * 3.2, 4) * 0.55 + fbm(u * 11, v * 11, 2) * 0.18;
        const blot = smooth(0.62, 0.8, fbm(u * 2.1 + 7.3, v * 2.1, 3)) * 0.35;
        const i = y * W + x;
        this.field[i] = d + n - blot;
        this.fibre[i] = fbm(u * 40, v * 40, 2) * 0.06;
      }
    }

    const paper = hexToRgb(from.paper), ink = hexToRgb(from.ink), glow = hexToRgb(ember);
    const char = [31, 18, 10];
    this.image = ctx.createImageData(W, H);
    const data = this.image.data;
    this.canvas.style.opacity = "1";
    const start = performance.now();

    return new Promise((resolve) => {
      const frame = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        const k = t * 2.45 - 0.08;
        for (let i = 0; i < W * H; i++) {
          const front = k - this.field[i];
          const burnt = smooth(0, 0.015, front);
          const emberA = smooth(-0.005, 0.02, front) - smooth(0.02, 0.09, front);
          const charred = smooth(-0.09, 0, front) * (1 - burnt);
          const f = this.fibre[i];
          const o = i * 4;
          for (let c = 0; c < 3; c++) {
            let col = paper[c] + (ink[c] - paper[c]) * f;
            col = col + (char[c] - col) * charred * 0.85;
            col = col + (glow[c] - col) * emberA;
            data[o + c] = col;
          }
          data[o + 3] = Math.max(1 - burnt, emberA * 0.9) * 255;
        }
        ctx.putImageData(this.image!, 0, 0);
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
