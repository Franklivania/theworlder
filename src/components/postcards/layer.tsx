import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { DeckContext, KIND_ICON, KIND_LABEL, PER_PAGE, STAGE, deckLibrary, postcardId, type DeckCtx } from "./deck-library";
import { Flag, Glyph } from "../glyph";
import { Safe } from "../safe";
import { bridge } from "../../lib/bridge";
import { fontStack, type Theme } from "../../lib/themes/themes";
import type { Region } from "../../lib/regions";
import { geoContains } from "d3-geo";

type CityRow = [string, number, number, number, number]; // name, lat, lon, pop, rank
export interface DeckCity {
  name: string;
  lat: number;
  lon: number;
  region?: boolean; // a state / province rather than a town
  hub?: { name: string; lat: number; lon: number }; // its biggest town
}

const COUNTRY_KINDS = ["city", "sight", "food", "event", "video", "stay"] as const;
const CITY_KINDS = ["mix", "sight", "food", "event", "video", "stay"] as const;
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : "");

/** The postcard table: a collage dealt in the middle of the screen for the place you are at. */
export function PostcardLayer({ cca2, theme, city, lite, open, onClose, onCity, onStashCount, regions = [] }: {
  cca2: string;
  theme: Theme;
  city: DeckCity | null;
  lite: boolean;
  open: boolean;
  onClose: () => void;
  onCity: (c: DeckCity) => void;
  onStashCount: (n: number) => void;
  regions?: Region[];
}) {
  const scopeKey = `${cca2}|${city?.name ?? ""}`;
  // the chosen tab belongs to one place; a new place starts on its default tab in the same render
  const [pick, setPick] = useState<{ scope: string; kind: string } | null>(null);
  const kind = pick?.scope === scopeKey ? pick.kind : city ? "mix" : "city";
  const setKind = (k: string) => setPick({ scope: scopeKey, kind: k });
  const [programs, setPrograms] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState("");
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<Record<string, Set<string>>>({});
  const [drawer, setDrawer] = useState(false);
  const [rows, setRows] = useState<CityRow[]>([]);
  const [scale, setScale] = useState(1);
  const abort = useRef<AbortController | null>(null);

  // a new place deals a new hand
  useEffect(() => {
    setPage(0);
    setDrawer(false);
  }, [scopeKey]);

  useEffect(() => {
    let live = true;
    fetch(`/cities/${cca2}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((r) => live && setRows(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [cca2]);

  const key = `${scopeKey}|${kind}`;
  useEffect(() => {
    if (!open || programs[key] !== undefined) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setLoading(true);
    setFailed(false);
    const qs = new URLSearchParams({ cca2, kind });
    if (city) {
      qs.set("city", city.name);
      qs.set("lat", String(city.lat));
      qs.set("lon", String(city.lon));
      if (city.region) {
        qs.set("scope", "region");
        if (city.hub) {
          qs.set("hubLat", String(city.hub.lat));
          qs.set("hubLon", String(city.hub.lon));
          qs.set("hubName", city.hub.name);
        }
      }
    }
    fetch(`/api/postcards?${qs}`, { signal: ctl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        setMode(r.headers.get("X-Theworlder-Mode") ?? "");
        return r.text();
      })
      .then((t) => {
        setPrograms((p) => ({ ...p, [key]: t }));
        setPage(0);
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setFailed(true);
      })
      .finally(() => {
        if (abort.current === ctl) setLoading(false);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  // the table is drawn at a fixed size and scaled to whatever room there is
  useEffect(() => {
    const fit = () => setScale(Math.max(0.42, Math.min(1, (window.innerWidth - (window.innerWidth >= 1100 ? 400 : 48)) / STAGE.w, (window.innerHeight - 270) / STAGE.h)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const mine = hidden[scopeKey] ?? new Set<string>();
  useEffect(() => onStashCount(mine.size), [mine.size, onStashCount, scopeKey]);

  const stash = useCallback(
    (id: string) =>
      setHidden((h) => {
        const next = new Set(h[scopeKey] ?? []);
        next.add(id);
        return { ...h, [scopeKey]: next };
      }),
    [scopeKey],
  );
  const restore = () => {
    bridge.sfx("open");
    setHidden((h) => ({ ...h, [scopeKey]: new Set() }));
    setPage(0);
  };

  const go = useCallback(
    (c: { kind: string; title: string; lat: number; lon: number }) => {
      if (c.kind === "city") {
        onCity({ name: c.title, lat: c.lat, lon: c.lon });
        return;
      }
      bridge.flyTo(c.lat, c.lon, 60);
      onClose(); // tuck the table away so the place is visible
    },
    [onCity, onClose],
  );

  const ctx: DeckCtx = useMemo(() => ({ cca2, hidden: mine, page, lite, stash, go }), [cca2, mine, page, lite, stash, go]);

  // the cities that are not dealt as cards become a list you can pick from
  // in a state: its own towns; in a town: the rest of the country
  const more = useMemo(() => {
    let list = [...rows].sort((a, b) => b[3] - a[3]);
    const reg = city?.region ? regions.find((r) => r.name === city.name) : null;
    if (reg) list = list.filter((r) => geoContains(reg.geo, [r[2], r[1]]));
    return city ? list.filter((r) => r[0] !== city.name).slice(0, 80) : list.slice(8, 88);
  }, [rows, city, regions]);
  const states = useMemo(() => (city?.region ? [] : [...regions].sort((a, b) => a.name.localeCompare(b.name))), [regions, city]);

  const kinds = city ? CITY_KINDS : COUNTRY_KINDS;
  const program = programs[key];
  const dealt = useMemo(() => {
    if (!program) return 0;
    let n = 0;
    for (const m of program.matchAll(/= Postcard\(("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*")/g)) {
      try {
        if (!mine.has(`${JSON.parse(m[1])}:${JSON.parse(m[2])}`)) n++;
      } catch {}
    }
    return n;
  }, [program, mine]);
  const pages = Math.max(1, Math.ceil(Math.max(0, dealt) / PER_PAGE));

  if (!open) return null;
  const stripes = theme.palette.flag ?? [theme.palette.accent, theme.palette.accent2];

  return (
    <div className={`deckwrap ${lite ? "is-lite" : ""}`} aria-label="Postcards">
      <header className="deckbar">
        <span className="deckbar__band" style={{ background: `linear-gradient(90deg, ${stripes.map((c, i) => `${c} ${(i / stripes.length) * 100}% ${((i + 1) / stripes.length) * 100}%`).join(", ")})` }} />
        <span className="deckbar__where" style={{ fontFamily: fontStack(theme.displayFont) }}>
          <Flag cc={cca2} />
          {city?.name ?? theme.endonym}
        </span>
        <nav className="deckbar__tabs" aria-label="Kinds of postcard">
          {kinds.map((k) => (
            <button key={k} className={`deckbar__tab ${kind === k ? "is-on" : ""}`} aria-label={KIND_LABEL[k]} onClick={() => { bridge.sfx("click"); setKind(k); }} onPointerEnter={() => bridge.sfx("hover")}>
              <Glyph name={KIND_ICON[k]} size="1.15rem" />
              <span className="deckbar__tip">{KIND_LABEL[k]}</span>
            </button>
          ))}
        </nav>
        <span className="deckbar__acts">
          {!lite && pages > 1 && (
            <button className="deckbar__btn" aria-label="Deal more" onClick={() => { bridge.sfx("select"); setPage((p) => (p + 1) % pages); }}>
              <Glyph name="stack" size="1.1rem" />
              <small>{(page % pages) + 1}/{pages}</small>
            </button>
          )}
          {mine.size > 0 && (
            <button className="deckbar__btn" aria-label="Bring the put-away cards back" onClick={restore}>
              <Glyph name="envelope" size="1.1rem" />
              <small>{mine.size}</small>
            </button>
          )}
          {more.length + states.length > 0 && (
            <button className={`deckbar__btn ${drawer ? "is-on" : ""}`} aria-label="More cities" onClick={() => { bridge.sfx("click"); setDrawer((d) => !d); }}>
              <Glyph name="castle" size="1.1rem" />
              <small>+{more.length + states.length}</small>
            </button>
          )}
          <button className="deckbar__btn" aria-label="Tuck the postcards away" onClick={() => { bridge.sfx("click"); onClose(); }}>
            <Glyph name="contract" size="1.1rem" />
          </button>
        </span>
      </header>

      <div className="deckstage" style={lite ? undefined : { height: STAGE.h * scale }}>
        <div className="deckstage__inner" style={lite ? undefined : { transform: `scale(${scale})`, width: STAGE.w, height: STAGE.h }} key={key}>
          {loading && !program && (
            <div className="deck__loading" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <span className="pc pc--ghost" style={{ "--i": i } as React.CSSProperties} key={i}>
                  <Glyph name={KIND_ICON[kind] ?? "compass"} size="2.4rem" />
                </span>
              ))}
            </div>
          )}
          {failed && !program && (
            <button className="deck__retry" onClick={() => setPrograms((p) => { const n = { ...p }; delete n[key]; return n; })} aria-label="Try again">
              <Glyph name="compass" size="2.4rem" />
            </button>
          )}
          {program && (
            <Safe resetKey={key} fallback={<p className="muted">The postcards got wet. Try another tab.</p>}>
              <DeckContext.Provider value={ctx}>
                <Renderer response={program} library={deckLibrary} isStreaming={false} />
              </DeckContext.Provider>
            </Safe>
          )}
        </div>
      </div>

      {mode === "offline" && (
        <p className="deckbar__note" title="Add LLM_API_KEY to .env to let the AI write the captions">
          <Glyph name="sparkles" size="0.9rem" />
        </p>
      )}

      {drawer && (
        <aside className="deckdrawer" aria-label="More places">
          {states.length > 0 && (
            <ul className="deckdrawer__states">
              {states.map((r) => (
                <li key={"s" + r.name}>
                  <button
                    onClick={() => {
                      bridge.sfx("select");
                      setDrawer(false);
                      const hub = [...rows].sort((a, b) => b[3] - a[3]).find((c) => geoContains(r.geo, [c[2], c[1]]));
                      onCity({ name: r.name, lat: r.lat, lon: r.lon, region: true, hub: hub ? { name: hub[0], lat: hub[1], lon: hub[2] } : undefined });
                    }}
                  >
                    <Glyph name="treasure-map" size="0.95rem" />
                    <span>{r.name}</span>
                    <small>{r.type}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ul>
            {more.map((r) => (
              <li key={r[0] + r[1]}>
                <button
                  onClick={() => {
                    bridge.sfx("select");
                    setDrawer(false);
                    onCity({ name: r[0], lat: r[1], lon: r[2] });
                  }}
                >
                  <Glyph name={r[4] === 2 ? "castle" : "position-marker"} size="0.95rem" />
                  <span>{r[0]}</span>
                  <small>{compact(r[3])}</small>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}

export { postcardId };
