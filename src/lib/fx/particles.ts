import type { ParticleKind } from "../themes/themes";
import icons from "../../data/icons.json";

// Full-screen 2D particle layer: petals, leaves, sand and motes drifting with parallax.

interface P {
  x: number; y: number; z: number; // z = depth 0.2..1.4 (parallax + size)
  vx: number; vy: number;
  rot: number; vr: number;
  flip: number; vf: number;
  color: string;
  life: number;
  burst?: boolean;
}

const mapleSvg = (icons as Record<string, { body: string }>)["maple-leaf"].body.match(/d="([^"]+)"/)?.[1] ?? "";
let maplePath: Path2D | null = null;

function petal(ctx: CanvasRenderingContext2D, s: number) {
  // sakura petal with the characteristic notch
  ctx.beginPath();
  ctx.moveTo(0, s);
  ctx.bezierCurveTo(-s * 0.9, s * 0.4, -s * 0.8, -s * 0.7, -s * 0.18, -s);
  ctx.lineTo(0, -s * 0.72);
  ctx.lineTo(s * 0.18, -s);
  ctx.bezierCurveTo(s * 0.8, -s * 0.7, s * 0.9, s * 0.4, 0, s);
  ctx.fill();
}

function costus(ctx: CanvasRenderingContext2D, s: number) {
  // crinkled crepe-like bloom: a ruffled disc
  ctx.beginPath();
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = s * (0.85 + 0.18 * Math.sin(i * 2.7));
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.8);
  }
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha *= 0.5;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = "#8a5a00";
  ctx.fill();
}

function leaf(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.quadraticCurveTo(s * 0.75, 0, 0, s);
  ctx.quadraticCurveTo(-s * 0.75, 0, 0, -s);
  ctx.fill();
  ctx.globalAlpha *= 0.4;
  ctx.fillRect(-0.4, -s * 0.9, 0.8, s * 1.8);
}

function roundPetal(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.moveTo(0, s);
  ctx.bezierCurveTo(-s, s * 0.2, -s * 0.7, -s, 0, -s * 0.8);
  ctx.bezierCurveTo(s * 0.7, -s, s, s * 0.2, 0, s);
  ctx.fill();
}

function marigold(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.45, s, 0, 0, Math.PI * 2);
  ctx.fill();
}

export class ParticleField {
  private ctx: CanvasRenderingContext2D;
  private ps: P[] = [];
  private kind: ParticleKind = "dust";
  private colors = ["#ffffff"];
  private target = 60;
  private speed = 0.3;
  private wind = 0.1;
  private mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  private raf = 0;
  private last = performance.now();
  private w = 1;
  private h = 1;
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private lite = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    if (!maplePath && mapleSvg) maplePath = new Path2D(mapleSvg);
    this.resize();
    window.addEventListener("resize", this.resize);
    window.addEventListener("pointermove", this.onMove);
    this.loop();
  }

  setKind(kind: ParticleKind, colors: string[], count: number, speed: number, wind: number, burstFrom?: { x: number; y: number }) {
    this.kind = kind;
    this.colors = colors;
    this.target = this.reduced ? Math.round(count * 0.2) : this.lite ? Math.round(count * 0.4) : count;
    this.speed = speed;
    this.wind = wind;
    // let old particles fade, seed new ones, and throw a burst from the click point
    for (const p of this.ps) p.life = Math.min(p.life, 1.2);
    if (burstFrom && !this.reduced) for (let i = 0; i < 26; i++) this.ps.push(this.spawn(burstFrom));
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("pointermove", this.onMove);
  }

  private onMove = (e: PointerEvent) => {
    this.mouse.x = e.clientX / this.w - 0.5;
    this.mouse.y = e.clientY / this.h - 0.5;
  };

  private resize = () => {
    const dpr = Math.min(window.devicePixelRatio, this.lite ? 1.25 : 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  private spawn(at?: { x: number; y: number }): P {
    const z = 0.25 + Math.random() * 1.15;
    const sand = this.kind === "sand";
    const p: P = {
      x: at ? at.x : sand ? -20 - Math.random() * 200 : Math.random() * this.w,
      y: at ? at.y : sand ? Math.random() * this.h : -30 - Math.random() * this.h * 0.5,
      z,
      vx: at ? (Math.random() - 0.5) * 380 : 0,
      vy: at ? -Math.random() * 260 : 0,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 2.2,
      flip: Math.random() * Math.PI * 2,
      vf: 1 + Math.random() * 2.5,
      color: this.colors[Math.floor(Math.random() * this.colors.length)],
      life: 999,
      burst: !!at,
    };
    return p;
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    const { ctx } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    this.mouse.sx += (this.mouse.x - this.mouse.sx) * 0.05;
    this.mouse.sy += (this.mouse.y - this.mouse.sy) * 0.05;

    const alive = this.ps.filter((p) => !p.burst && p.life > 1.2).length;
    if (alive < this.target && Math.random() < 0.6) this.ps.push(this.spawn());

    const t = now / 1000;
    for (const p of this.ps) {
      const sand = this.kind === "sand";
      const gust = Math.sin(t * 0.4 + p.y * 0.004) * 0.5 + 0.5;
      if (p.burst) {
        p.vx *= 0.97;
        p.vy = p.vy * 0.97 + 140 * dt;
        if (Math.abs(p.vx) < 30) p.burst = false;
      } else if (sand) {
        p.vx = (160 + 260 * gust) * this.wind * p.z;
        p.vy = Math.sin(t * 2 + p.x * 0.01) * 12 * p.z;
      } else {
        const fall = this.kind === "dust" ? 6 : this.kind === "snow" ? 30 : 46;
        p.vx = (Math.sin(t * 0.8 + p.flip) * 28 + this.wind * 90 * gust) * p.z;
        p.vy = (fall + Math.sin(p.flip) * 10) * this.speed * 2 * p.z;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.flip += p.vf * dt;
      if (p.life < 999) p.life -= dt;
      if (p.y > this.h + 40 || p.x > this.w + 60 || p.x < -260) p.life = Math.min(p.life, 0);
    }
    this.ps = this.ps.filter((p) => p.life > 0);

    for (const p of this.ps) {
      const px = p.x - this.mouse.sx * 60 * p.z;
      const py = p.y - this.mouse.sy * 40 * p.z;
      const fade = Math.min(1, p.life / 1.2);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = fade * (this.kind === "dust" ? 0.55 : 0.85) * Math.min(1, 0.45 + p.z * 0.5);
      const s = p.z;
      switch (this.kind) {
        case "sakura":
          ctx.scale(Math.cos(p.flip) * 0.9 + 0.1, 1);
          petal(ctx, 7 * s);
          break;
        case "maple":
          if (maplePath) {
            ctx.scale((Math.cos(p.flip) * 0.9 + 0.1) * 0.05 * s, 0.05 * s);
            ctx.translate(-256, -256);
            ctx.fill(maplePath);
          }
          break;
        case "costus":
          ctx.scale(Math.cos(p.flip) * 0.8 + 0.2, 1);
          costus(ctx, 6 * s);
          break;
        case "marigold":
          ctx.scale(Math.cos(p.flip) * 0.8 + 0.2, 1);
          marigold(ctx, 4.5 * s);
          break;
        case "petal":
          ctx.scale(Math.cos(p.flip) * 0.85 + 0.15, 1);
          roundPetal(ctx, 6 * s);
          break;
        case "leaf":
          ctx.scale(Math.cos(p.flip) * 0.85 + 0.15, 1);
          leaf(ctx, 8 * s);
          break;
        case "sand":
          ctx.fillRect(-3 * s, -0.6 * s, 6 * s * (1 + p.vx / 300), 1.2 * s);
          break;
        case "snow":
          ctx.beginPath();
          ctx.arc(0, 0, 2.2 * s, 0, Math.PI * 2);
          ctx.fill();
          break;
        default: {
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 5 * s);
          g.addColorStop(0, p.color);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, 5 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  };
}
