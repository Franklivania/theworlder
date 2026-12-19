import { useEffect, useMemo, useRef, useState } from "react";
import icons from "../data/icons.json";
import type { Theme } from "../lib/themes/themes";
import { bridge } from "../lib/bridge";

const ICONS = icons as Record<string, { body: string }>;

function hashOf(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}

/** Rolling hills drawn from the country's own seed, so every place has its own horizon. */
function hills(seed: number, y: number, amp: number) {
  let d = `M0 360 L0 ${y}`;
  let r = seed;
  for (let x = 0; x <= 600; x += 50) {
    r = (r * 1103515245 + 12345) >>> 0;
    const h = y - ((r >> 8) % 1000) / 1000 * amp;
    d += ` Q ${x + 25} ${h - amp * 0.4} ${x + 50} ${h}`;
  }
  return d + " L600 360 Z";
}

type Piece = {
  key: string;
  icon: string;
  x: number; // 0..1 centre
  y: number; // 0..1 baseline
  h: number; // 0..1 height
  depth: number;
  color: string;
  label?: string;
  kind: "landmark" | "being" | "bird" | "plant" | "sun";
  flip?: boolean;
  delay: number;
};

export function Scene({ theme, variant }: { theme: Theme; variant: "hero" | "card" }) {
  const root = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const p = theme.palette;
  const seed = hashOf(theme.key);

  const pieces = useMemo<Piece[]>(() => {
    const out: Piece[] = [];
    out.push({ key: "sun", icon: "sun-disc", x: 0.7 + ((seed % 10) - 5) / 100, y: 0.42, h: 0.38, depth: 0.08, color: p.accent, kind: "sun", delay: 0 });
    if (theme.landmark) out.push({ key: "landmark", icon: theme.landmark.icon, x: 0.48, y: 0.9, h: 0.74, depth: 0.3, color: p.ink, label: theme.landmark.name, kind: "landmark", delay: 1 });
    if (theme.plant) {
      out.push({ key: "plant", icon: theme.plant.icon, x: 0.12, y: 0.94, h: 0.34, depth: 0.9, color: theme.plant.color, label: theme.plant.name, kind: "plant", delay: 3 });
      out.push({ key: "plant2", icon: theme.plant.icon, x: 0.22, y: 0.98, h: 0.2, depth: 1.15, color: theme.plant.color, kind: "plant", flip: true, delay: 4 });
    }
    const animal = theme.beings.find((b) => b.role === "animal");
    const bird = theme.beings.find((b) => b.role === "bird");
    if (animal) out.push({ key: "animal", icon: animal.icon, x: 0.8, y: 0.96, h: 0.4, depth: 1.05, color: animal.color, label: animal.name, kind: "being", flip: seed % 2 === 0, delay: 2 });
    const support = theme.beings.find((b) => b.role === "support");
    if (support) out.push({ key: "support", icon: support.icon, x: 0.33, y: 0.97, h: 0.32, depth: 1.0, color: support.color, label: support.name, kind: "being", flip: !(seed % 2 === 0), delay: 2.5 });
    if (bird) out.push({ key: "bird", icon: bird.icon, x: 0.27, y: 0.38, h: 0.24, depth: 0.7, color: bird.color, label: bird.name, kind: "bird", delay: 3 });
    return out;
  }, [theme, seed, p.accent, p.ink]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let raf = 0, tx = 0, ty = 0, x = 0, y = 0;
    const move = (e: PointerEvent) => {
      tx = e.clientX / window.innerWidth - 0.5;
      ty = e.clientY / window.innerHeight - 0.5;
    };
    const tick = () => {
      x += (tx - x) * 0.06;
      y += (ty - y) * 0.06;
      el.style.setProperty("--px", x.toFixed(4));
      el.style.setProperty("--py", y.toFixed(4));
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", move);
    tick();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
    };
  }, []);

  const speak = (text: string) => {
    try {
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    } catch {}
  };

  return (
    <div ref={root} className={`scene scene--${variant}`} key={theme.key}>
      <svg className="scene__land" viewBox="0 0 600 360" preserveAspectRatio="none" aria-hidden="true">
        <path d={hills(seed, 250, 60)} fill={p.land} />
        <path d={hills(seed >>> 3, 290, 40)} fill={p.accent} opacity="0.14" />
        <path d={hills(seed >>> 5, 322, 22)} fill={p.ink} opacity="0.08" />
        <line x1="0" y1="352" x2="600" y2="352" stroke={p.ink} strokeWidth="2" />
      </svg>
      {pieces.map((piece) => {
        const body = piece.icon === "sun-disc" ? '<circle cx="256" cy="256" r="230" fill="currentColor"/>' : ICONS[piece.icon]?.body;
        if (!body) return null;
        const interactive = !!piece.label;
        return (
          <button
            type="button"
            key={`${theme.key}-${piece.key}`}
            className={`scene__piece scene__piece--${piece.kind} ${active === piece.key ? "is-active" : ""}`}
            tabIndex={interactive && variant === "card" ? 0 : -1}
            style={
              {
                left: `${piece.x * 100}%`,
                top: `${piece.y * 100}%`,
                height: `${piece.h * 100}%`,
                color: piece.color,
                "--depth": piece.depth,
                "--delay": `${piece.delay * 140}ms`,
                "--flip": piece.flip ? -1 : 1,
              } as React.CSSProperties
            }
            onPointerEnter={() => {
              if (!interactive) return;
              setActive(piece.key);
              bridge.sfx("hover");
            }}
            onPointerLeave={() => setActive(null)}
            onClick={() => {
              if (!interactive) return;
              bridge.sfx("click");
              speak(piece.label!);
            }}
            aria-label={piece.label}
          >
            <svg viewBox="0 0 512 512" aria-hidden="true" dangerouslySetInnerHTML={{ __html: body }} />
            {piece.label && <span className="scene__tag">{piece.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
