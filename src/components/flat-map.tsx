import { useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from "react";
import { geoNaturalEarth1, geoPath, geoGraticule10 } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Palette } from "../lib/themes/themes";

/**
 * The planet without WebGL: the same world drawn flat as SVG. Used when the browser has no graphics
 * acceleration (or has taken it away), so the app always opens and never needs any setting changed.
 * Drag or two-finger swipe to pan, pinch / scroll-with-ctrl to zoom, tap a country to land.
 */
export interface FlatHandle {
  flyTo(lat: number, lon: number, altKm?: number): void;
}
interface Props {
  idToIndex: Map<string, number>;
  selectedIndex: number | null;
  palette: Palette;
  cities: [string, number, number, number, number][];
  regionLines?: number[][][] | null;
  onPick: (index: number, at: { x: number; y: number }, ll: { lat: number; lon: number }) => void;
  onCity: (c: { name: string; lat: number; lon: number }) => void;
}

const W = 1000;
const H = 520;

export const FlatMap = forwardRef<FlatHandle, Props>(function FlatMap({ idToIndex, selectedIndex, palette, cities, regionLines, onPick, onCity }, ref) {
  const svg = useRef<SVGSVGElement>(null);
  const [topo, setTopo] = useState<Topology | null>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [hover, setHover] = useState<number | null>(null);
  const anim = useRef(0);

  useEffect(() => {
    let live = true;
    fetch("/geo/countries-110m.json")
      .then((r) => r.json())
      .then((t) => live && setTopo(t))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const projection = useMemo(() => geoNaturalEarth1().fitExtent([[8, 8], [W - 8, H - 8]], { type: "Sphere" }), []);
  const path = useMemo(() => geoPath(projection), [projection]);
  const shapes = useMemo(() => {
    if (!topo) return [];
    const fc = feature(topo, topo.objects.countries as GeometryCollection) as unknown as { features: { id: string; geometry: unknown }[] };
    return fc.features.map((f) => ({ idx: idToIndex.get(String(f.id)), d: path(f as never) ?? "" })).filter((s) => s.d);
  }, [topo, path, idToIndex]);
  const sphere = useMemo(() => path({ type: "Sphere" } as never) ?? "", [path]);
  const grid = useMemo(() => path(geoGraticule10()) ?? "", [path]);
  const regionPath = useMemo(() => (regionLines?.length ? path({ type: "MultiLineString", coordinates: regionLines } as never) ?? "" : ""), [regionLines, path]);

  const clamp = (v: { k: number; x: number; y: number }) => {
    const k = Math.min(60, Math.max(1, v.k));
    const x = Math.min(0, Math.max(W - W * k, v.x));
    const y = Math.min(0, Math.max(H - H * k, v.y));
    return { k, x, y };
  };

  const toLocal = (clientX: number, clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    const s = Math.min(r.width / W, r.height / H);
    const ox = (r.width - W * s) / 2, oy = (r.height - H * s) / 2;
    return { x: (clientX - r.left - ox) / s, y: (clientY - r.top - oy) / s, s };
  };

  const zoomAt = (px: number, py: number, factor: number) => {
    const v = viewRef.current;
    const k = Math.min(60, Math.max(1, v.k * factor));
    const f = k / v.k;
    setView(clamp({ k, x: px - (px - v.x) * f, y: py - (py - v.y) * f }));
  };

  useImperativeHandle(ref, () => ({
    flyTo(lat, lon, altKm = 800) {
      const p = projection([lon, lat]);
      if (!p) return;
      const k = altKm > 6000 ? 1 : altKm > 1500 ? 3 : altKm > 600 ? 5 : altKm > 250 ? 8 : 11;
      const from = viewRef.current;
      const to = clamp({ k, x: W / 2 - p[0] * k, y: H / 2 - p[1] * k });
      const t0 = performance.now();
      cancelAnimationFrame(anim.current);
      const step = () => {
        const t = Math.min(1, (performance.now() - t0) / 900);
        const e = t * t * (3 - 2 * t);
        setView({ k: from.k + (to.k - from.k) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
        if (t < 1) anim.current = requestAnimationFrame(step);
      };
      step();
    },
  }));

  // wheel: two-finger swipe pans; pinch (ctrl+wheel) or a plain mouse wheel zooms
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const { x, y, s } = toLocal(e.clientX, e.clientY);
      const trackpad = !e.ctrlKey && Math.abs(e.deltaX) + Math.abs(e.deltaY) < 90 && (e.deltaX !== 0 || Number.isInteger(e.deltaY) === false || Math.abs(e.deltaY) < 40);
      if (e.ctrlKey || !trackpad) zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
      else setView((v) => clamp({ ...v, x: v.x - e.deltaX / s, y: v.y - e.deltaY / s }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // pointers: one finger drags, two fingers pinch + pan
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ moved: number; last: { x: number; y: number }; dist: number } | null>(null);
  const down = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancelAnimationFrame(anim.current);
    const all = [...pts.current.values()];
    drag.current = { moved: 0, last: all[0], dist: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
  };
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId) || !drag.current) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const all = [...pts.current.values()];
    const { s } = toLocal(0, 0);
    if (all.length > 1) {
      const dist = Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y);
      const mid = toLocal((all[0].x + all[1].x) / 2, (all[0].y + all[1].y) / 2);
      if (drag.current.dist) zoomAt(mid.x, mid.y, dist / drag.current.dist);
      drag.current.dist = dist;
      drag.current.moved = 99;
    } else {
      const dx = e.clientX - drag.current.last.x, dy = e.clientY - drag.current.last.y;
      drag.current.moved += Math.abs(dx) + Math.abs(dy);
      drag.current.last = { x: e.clientX, y: e.clientY };
      setView((v) => clamp({ ...v, x: v.x + dx / s, y: v.y + dy / s }));
    }
  };
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (!pts.current.size) {
      // a tap (barely moved) lands on whatever is under it
      if (drag.current && drag.current.moved < 6) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as SVGElement | null;
        const idx = el?.getAttribute?.("data-i");
        const city = el?.getAttribute?.("data-city");
        if (city) {
          const c = cities[Number(city)];
          if (c) onCity({ name: c[0], lat: c[1], lon: c[2] });
        } else if (idx != null && idx !== "") {
          const v = viewRef.current;
          const l = toLocal(e.clientX, e.clientY);
          const ll = projection.invert?.([(l.x - v.x) / v.k, (l.y - v.y) / v.k]);
          onPick(Number(idx), { x: e.clientX, y: e.clientY }, ll ? { lon: ll[0], lat: ll[1] } : { lat: 0, lon: 0 });
        }
      }
      drag.current = null;
    }
  };

  const v = view;
  const showCities = v.k >= 5 || selectedIndex != null;
  const dots = useMemo(() => {
    if (!showCities) return [];
    return cities.slice(0, 60).map((c, i) => ({ i, c, p: projection([c[2], c[1]]) })).filter((d) => d.p);
  }, [cities, projection, showCities]);

  return (
    <svg
      ref={svg}
      className="flatmap"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="The world, flat. Drag or swipe to move, pinch to zoom, tap a country to land."
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <g transform={`translate(${v.x} ${v.y}) scale(${v.k})`} style={{ ["--k" as string]: v.k }}>
        <path d={sphere} fill={palette.sea} />
        <path d={grid} fill="none" stroke={palette.ink} strokeOpacity={0.12} strokeWidth={0.4 / v.k} />
        {shapes.map((s, i) => {
          const sel = s.idx != null && s.idx === selectedIndex;
          const hov = s.idx != null && s.idx === hover;
          return (
            <path
              key={i}
              d={s.d}
              data-i={s.idx ?? ""}
              fill={sel ? palette.accent : hov ? palette.glow : palette.land}
              stroke={palette.ink}
              strokeOpacity={0.55}
              strokeWidth={(sel ? 1.4 : 0.6) / v.k}
              vectorEffect="non-scaling-stroke"
              onPointerEnter={() => setHover(s.idx ?? null)}
              onPointerLeave={() => setHover(null)}
              style={{ cursor: s.idx != null ? "pointer" : "default" }}
            />
          );
        })}
        {regionPath && <path d={regionPath} fill="none" stroke={palette.ink} strokeOpacity={0.4} strokeWidth={0.7} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {dots.map(({ i, c, p }) => (
          <circle key={i} data-city={i} cx={p![0]} cy={p![1]} r={(c[4] === 2 ? 5 : 3.6) / v.k} fill={palette.accent2} stroke={palette.ink} strokeWidth={0.8 / v.k} vectorEffect="non-scaling-stroke" style={{ cursor: "pointer" }} />
        ))}
      </g>
    </svg>
  );
});
