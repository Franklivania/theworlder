import { useState } from "react";
import { Flag, Glyph } from "./glyph";
import { themeFor, fontStack } from "../lib/themes/themes";
import { bridge } from "../lib/bridge";

export type Stamp = { cca2: string; name: string; at: number };

const KEY = "theworlder:passport";
export function loadStamps(): Stamp[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}
export function saveStamps(s: Stamp[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s.slice(-300)));
  } catch {}
}

/** Every landing earns a stamp; savvy from the day-games fills the bar. */
export function Passport({ stamps, savvy, fresh, onPick }: { stamps: Stamp[]; savvy: number; fresh: string | null; onPick: (cca2: string) => void }) {
  const [open, setOpen] = useState(false);
  const level = Math.floor(savvy / 10) + 1;
  return (
    <div className={`passport ${open ? "is-open" : ""}`}>
      <button
        className="passport__btn"
        onClick={() => {
          bridge.sfx("open");
          setOpen(!open);
        }}
        aria-label={`Passport, ${stamps.length} stamps`}
      >
        <Glyph name="passport" size="58%" />
        <span className="passport__count">{stamps.length}</span>
      </button>
      <div className="xp" title={`Savvy ${savvy}`}>
        <Glyph name="sparkles" size="0.9em" />
        <span className="xp__lvl">{level}</span>
        <span className="xp__bar">
          <span style={{ width: `${((savvy % 10) + 10) % 10 * 10}%` }} />
        </span>
      </div>
      {fresh && <div className="passport__thunk" key={fresh}><Flag cc={fresh} /></div>}
      {open && (
        <div className="passport__book" role="dialog" aria-label="Passport stamps">
          {stamps.length === 0 && <Glyph name="post-stamp" size="3rem" className="passport__empty" />}
          <div className="passport__grid">
            {[...stamps].reverse().map((s) => {
              const t = themeFor(s.cca2);
              return (
                <button
                  key={s.cca2}
                  className="stamp"
                  style={{ "--c": t.palette.accent, "--c2": t.palette.accent2, rotate: `${((s.at % 13) - 6) * 1.5}deg` } as React.CSSProperties}
                  onClick={() => {
                    setOpen(false);
                    onPick(s.cca2);
                  }}
                  title={s.name}
                >
                  {t.landmark && <Glyph name={t.landmark.icon} size="46%" className="stamp__mark" />}
                  <span className="stamp__name" style={{ fontFamily: fontStack(t.scriptFont ?? t.displayFont) }}>
                    {t.endonym ?? s.name}
                  </span>
                  <span className="stamp__date">{new Date(s.at).toLocaleDateString(undefined, { day: "2-digit", month: "short" })}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
