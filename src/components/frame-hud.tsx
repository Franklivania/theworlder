import { forwardRef, useCallback, useRef } from "react";
import { Flag, Glyph } from "./glyph";
import { bridge } from "../lib/bridge";

const MIN_KM = 26;
const MAX_KM = 22900;
const toT = (km: number) => 1 - (Math.log(km) - Math.log(MIN_KM)) / (Math.log(MAX_KM) - Math.log(MIN_KM));
const fromT = (t: number) => Math.exp(Math.log(MIN_KM) + (1 - t) * (Math.log(MAX_KM) - Math.log(MIN_KM)));

const LEVELS = [
  { km: 14000, icon: "globe", label: "Orbit" },
  { km: 2600, icon: "world", label: "Country" },
  { km: 400, icon: "castle", label: "City" },
  { km: 60, icon: "footprint", label: "Street" },
];

export interface FrameRefs {
  rulerTop: React.RefObject<HTMLDivElement | null>;
  rulerLeft: React.RefObject<HTMLDivElement | null>;
}

/** The game frame: flag-striped rulers with cursor beads, a compass, and a draggable altimeter. */
export const FrameHud = forwardRef<HTMLDivElement, {
  refs: FrameRefs;
  flagColors: string[];
  cca2: string | null;
  altKm: number;
  centerLon: number;
  onAltitude: (km: number) => void;
}>(function FrameHud({ refs, flagColors, cca2, altKm, centerLon, onAltitude }, ref) {
  const track = useRef<HTMLDivElement>(null);
  const stripes = flagColors.length ? flagColors : ["#d6a85a", "#8fb8c9"];
  const band = `repeating-linear-gradient(90deg, ${stripes.map((c, i) => `${c} ${i * 14}px ${(i + 1) * 14}px`).join(", ")})`;
  const bandV = band.replace("90deg", "180deg");

  const drag = useCallback(
    (e: React.PointerEvent) => {
      const el = track.current;
      if (!el) return;
      const set = (clientY: number) => {
        const r = el.getBoundingClientRect();
        onAltitude(fromT(Math.min(1, Math.max(0, (clientY - r.top) / r.height))));
      };
      set(e.clientY);
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => set(ev.clientY);
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    },
    [onAltitude],
  );

  return (
    <div ref={ref} className="frame" aria-hidden="false">
      <div className="frame__ruler frame__ruler--top" style={{ "--band": band } as React.CSSProperties}>
        <div ref={refs.rulerTop} className="frame__ticks" />
        <span className="frame__bead frame__bead--x" />
      </div>
      <div className="frame__ruler frame__ruler--left" style={{ "--band": bandV } as React.CSSProperties}>
        <div ref={refs.rulerLeft} className="frame__ticks" />
        <span className="frame__bead frame__bead--y" />
      </div>

      <div className="medallion">
        <div className="medallion__disc">{cca2 ? <Flag cc={cca2} className="medallion__flag" /> : <Glyph name="globe" size="62%" />}</div>
        <span className="medallion__word">theworlder</span>
      </div>

      <div className="compass" style={{ "--heading": `${-centerLon}deg` } as React.CSSProperties} aria-hidden="true">
        <svg viewBox="-50 -50 100 100">
          <g className="compass__ring">
            <circle r="46" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <circle r="38" fill="none" stroke="currentColor" strokeWidth="0.75" strokeDasharray="1 4.2" />
            {Array.from({ length: 8 }, (_, i) => (
              <path key={i} d="M0 -46 L3 -38 L-3 -38Z" transform={`rotate(${i * 45})`} fill="currentColor" opacity={i % 2 ? 0.4 : 0.9} />
            ))}
          </g>
          <path d="M0 -32 L7 0 L0 6 L-7 0Z" fill="var(--tw-accent)" />
          <path d="M0 32 L7 0 L0 -6 L-7 0Z" fill="currentColor" opacity="0.5" />
          <text y="-21" textAnchor="middle" fontSize="9" fill="var(--tw-paper)" fontWeight="700">N</text>
        </svg>
      </div>

      <div className="altimeter" role="slider" aria-label="Altitude" aria-valuemin={MIN_KM} aria-valuemax={MAX_KM} aria-valuenow={Math.round(altKm)} tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onAltitude(altKm * 1.4);
          if (e.key === "ArrowDown") onAltitude(altKm / 1.4);
        }}
      >
        <div ref={track} className="altimeter__track" onPointerDown={drag}>
          {LEVELS.map((l) => (
            <button
              key={l.label}
              className="altimeter__stop"
              style={{ top: `${toT(l.km) * 100}%` }}
              title={l.label}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                bridge.sfx("click");
                onAltitude(l.km);
              }}
            >
              <Glyph name={l.icon} size="62%" />
            </button>
          ))}
          <div className="altimeter__thumb" style={{ top: `${toT(Math.min(MAX_KM, Math.max(MIN_KM, altKm))) * 100}%` }}>
            <span>{altKm >= 1000 ? `${(altKm / 1000).toFixed(1)}k` : Math.round(altKm)}</span>
          </div>
        </div>
      </div>
    </div>
  );
});
