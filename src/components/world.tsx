import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import countriesRaw from "../data/countries.json";
import { GlobeEngine, type PickResult } from "../lib/globe/globe-engine";
import { ParticleField } from "../lib/fx/particles";
import { BurnOverlay } from "../lib/fx/burn";
import { AudioEngine } from "../lib/audio/audio-engine";
import { ATLAS, themeFor, fontStack, type Palette, type Theme } from "../lib/themes/themes";
import { loadFont } from "../lib/themes/fonts";
import { bridge } from "../lib/bridge";
import { FrameHud } from "./frame-hud";
import { Arrival } from "./arrival";
import { Dock, INTENTS, type Intent } from "./dock";
import { FlatMap, type FlatHandle } from "./flat-map";
import { PostcardLayer, type DeckCity } from "./postcards/layer";
import { loadRegions, regionAt, hubOf, type RegionSet } from "../lib/regions";
import type { ExploreRequest } from "./explorer/explorer";

// the OpenUI journal (renderer + library) loads the first time it is opened
const Explorer = lazy(() => import("./explorer/explorer").then((m) => ({ default: m.Explorer })));
import { Passport, loadStamps, saveStamps, type Stamp } from "./passport";
import { Flag, Glyph } from "./glyph";
import { Safe } from "./safe";

type Country = (typeof countriesRaw)[number];
const COUNTRIES = countriesRaw as Country[];
const BY_CCA2 = new Map(COUNTRIES.filter((c) => c.cca2).map((c) => [c.cca2!, c]));
const IDX_BY_ID = new Map(COUNTRIES.map((c) => [String(c.id), c.index] as [string, number]));

function applyCssTheme(t: Theme) {
  const r = document.documentElement.style;
  const p = t.palette;
  r.setProperty("--tw-paper", p.paper);
  r.setProperty("--tw-ink", p.ink);
  r.setProperty("--tw-land", p.land);
  r.setProperty("--tw-sea", p.sea);
  r.setProperty("--tw-accent", p.accent);
  r.setProperty("--tw-accent-2", p.accent2);
  r.setProperty("--tw-glow", p.glow);
  r.setProperty("--tw-font-display", fontStack(t.displayFont));
  r.setProperty("--tw-font-script", fontStack(t.scriptFont ?? t.displayFont));
  document.body.dataset.ornament = t.particles.kind;
  document.body.dataset.theme = t.key;
}

const isLite = () => typeof window !== "undefined" && window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;

export default function World() {
  const globeHost = useRef<HTMLDivElement>(null);
  const flatMap = useRef<FlatHandle>(null);
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const burnCanvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const rulerTop = useRef<HTMLDivElement>(null);
  const rulerLeft = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  const globe = useRef<GlobeEngine | null>(null);
  const particles = useRef<ParticleField | null>(null);
  const burn = useRef<BurnOverlay | null>(null);
  const audio = useRef(new AudioEngine());
  const palette = useRef<Palette>(ATLAS.palette);
  const selectedRef = useRef<Country | null>(null);
  const themeRef = useRef<Theme>(ATLAS);
  const lastPointer = useRef({ x: 0, y: 0 });

  const [lite] = useState(isLite);
  const [glFailed, setGlFailed] = useState<false | "blocked" | "lost">(false);
  const [redrawing, setRedrawing] = useState(false);
  const lostTimer = useRef(0);
  const [selected, setSelected] = useState<Country | null>(null);
  const [theme, setTheme] = useState<Theme>(ATLAS);
  const [city, setCity] = useState<DeckCity | null>(null);
  const [regions, setRegions] = useState<RegionSet | null>(null);
  const regionsRef = useRef<RegionSet | null>(null);
  const citiesRef = useRef<[string, number, number, number, number][]>([]);
  const [hover, setHover] = useState<Country | null>(null);
  const [flat, setFlat] = useState(false);
  const [muted, setMuted] = useState(false);
  const [savvy, setSavvy] = useState(0);
  const [stamps, setStamps] = useState<Stamp[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [request, setRequest] = useState<ExploreRequest | null>(null);
  const [view, setView] = useState({ altKm: 14000, lon: 0 });
  const [hints, setHints] = useState(true);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [deckOpen, setDeckOpen] = useState(false);
  const [stashed, setStashed] = useState(0);
  const [flatCities, setFlatCities] = useState<[string, number, number, number, number][]>([]);

  useEffect(() => setStamps(loadStamps()), []);

  // fly the planet when it exists, the flat map when WebGL is not available
  const fly = useCallback((lat: number, lon: number, alt: number, seconds?: number) => {
    if (globe.current) globe.current.flyTo(lat, lon, alt, seconds);
    else flatMap.current?.flyTo(lat, lon, alt);
  }, []);

  // ---------- ambience ----------
  const transition = useCallback((t: Theme, origin: { x: number; y: number }) => {
    const prev = palette.current;
    burn.current?.play({ paper: prev.paper, ink: prev.ink }, t.palette.glow, origin).catch(() => {});
    applyCssTheme(t);
    palette.current = t.palette;
    themeRef.current = t;
    setTheme(t);
    globe.current?.setPalette(t.palette);
    particles.current?.setKind(t.particles.kind, t.particles.colors, t.particles.count, t.particles.speed, t.particles.wind, origin);
    audio.current.setPreset(t.music, t.key);
  }, []);

  const loadCities = useCallback((cc: string) => {
    fetch(`/cities/${cc}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        globe.current?.setCities(cc, rows);
        const sorted = [...rows].sort((a: number[], b: number[]) => b[3] - a[3]);
        citiesRef.current = sorted;
        setFlatCities(sorted);
      })
      .catch(() => {});
  }, []);

  const selectCountry = useCallback(
    async (c: Country, origin: { x: number; y: number }, focusCity?: { name: string; lat: number; lon: number }) => {
      const t = themeFor(c.cca2);
      const same = selectedRef.current?.index === c.index;
      selectedRef.current = c;
      setSelected(c);
      setCity(focusCity ?? null);
      globe.current?.setSelected(c.index);
      audio.current.sfx("select");
      if (focusCity) fly(focusCity.lat, focusCity.lon, 120, 2.4);
      else {
        const radius = Math.sqrt(c.areaSr / Math.PI);
        const alt = Math.min(9000, Math.max(450, radius * 6371 * 3.2));
        // aim a little south of the middle so the country sits above the bottom toolbar and its
        // southern towns (Accra, Lagos…) stay tappable instead of landing under the dock
        const lift = (alt / 6371) * (180 / Math.PI) * 0.1;
        fly(Math.max(-85, c.centroid[1] - lift), c.centroid[0], alt, 2.4);
      }
      if (c.cca2) loadCities(c.cca2);
      if (c.cca2 && !same) {
        regionsRef.current = null;
        setRegions(null);
        globe.current?.setRegionLines(null);
        const cc = c.cca2;
        loadRegions(cc).then((set) => {
          if (selectedRef.current?.cca2 !== cc) return;
          regionsRef.current = set;
          setRegions(set);
          globe.current?.setRegionLines(set?.lines ?? null);
        });
      }
      // landing on a country shows the land; its states and cities are what you tap for postcards
      setDeckOpen(!!focusCity);
      if (!same) {
        setRequest(null);
        // give the typefaces a moment so the arrival speaks in its own hand
        await Promise.race([Promise.all([loadFont(t.displayFont), loadFont(t.scriptFont, t.endonym ?? "Aa")]), new Promise((r) => setTimeout(r, 600))]);
        transition(t, origin);
        if (c.cca2) {
          setStamps((prev) => {
            if (prev.some((s) => s.cca2 === c.cca2)) return prev;
            const next = [...prev, { cca2: c.cca2!, name: c.name, at: Date.now() }];
            saveStamps(next);
            setFresh(c.cca2!);
            setTimeout(() => setFresh(null), 1800);
            return next;
          });
        }
      }
    },
    [transition, loadCities, fly],
  );

  const back = useCallback(() => {
    selectedRef.current = null;
    setSelected(null);
    setCity(null);
    setRequest(null);
    setDeckOpen(false);
    setFlatCities([]);
    citiesRef.current = [];
    regionsRef.current = null;
    setRegions(null);
    globe.current?.setRegionLines(null);
    globe.current?.setSelected(null);
    transition(ATLAS, { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    fly(15, view.lon, 14000, 2.4);
  }, [transition, view.lon, fly]);

  const openIntent = useCallback(
    (intent: Intent) => {
      if (!selectedRef.current?.cca2) return;
      audio.current.sfx("open");
      setDeckOpen(false); // the journal and the postcards each take the middle in turn
      setRequest({ intent, nonce: Date.now() });
    },
    [],
  );

  // a tap inside the country you are in: a town when you are low, otherwise the state it falls in
  const exploreSpot = useCallback(
    (lat: number, lon: number, altKm: number) => {
      const g = globe.current;
      const region = altKm > 260 ? regionAt(regionsRef.current, lat, lon) : null;
      let spot: DeckCity;
      if (region) {
        const hub = hubOf(region, citiesRef.current);
        spot = { name: region.name, lat: region.lat, lon: region.lon, region: true, hub: hub ? { name: hub[0], lat: hub[1], lon: hub[2] } : undefined };
      } else {
        const near = g?.nearestCity(lat, lon);
        spot = near ? { name: near.name, lat: near.lat, lon: near.lon } : { name: `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`, lat, lon };
      }
      setCity(spot);
      audio.current.sfx("select");
      fly(spot.lat, spot.lon, region ? Math.min(altKm, 900) : Math.max(60, Math.min(altKm * 0.6, 200)), 1.6);
      setRequest(null);
      setDeckOpen(true);
    },
    [fly],
  );

  const onPick = useCallback(
    (p: PickResult) => {
      setHints(false);
      if (p.index == null) return;
      const c = COUNTRIES[p.index];
      const g = globe.current;
      if (selectedRef.current?.index === c.index) {
        exploreSpot(p.lat, p.lon, g?.altitudeKm ?? 1000);
        return;
      }
      selectCountry(c, { ...lastPointer.current });
    },
    [selectCountry, exploreSpot],
  );

  // ---------- engines ----------
  useEffect(() => {
    applyCssTheme(ATLAS);
    let g: GlobeEngine | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let retry = 0;

    // every attempt gets a brand-new canvas: a canvas whose context was refused or lost can never be
    // given another one, and re-using it is what made the first load fail so often.
    const make = (): boolean => {
      const host = globeHost.current;
      if (!host) return false;
      canvas = document.createElement("canvas");
      canvas.className = "world__globe";
      canvas.setAttribute("aria-label", "The planet. Drag to turn, scroll to descend, tap a country to land.");
      host.appendChild(canvas);
      try {
        g = new GlobeEngine(
          canvas,
          {
            onHover: (p) => setHover(p?.index != null ? COUNTRIES[p.index] : null),
            onSelect: (p) => onPick(p),
            onBadgeClick: (i, at) => selectCountry(COUNTRIES[i], at),
            onCityClick: (c) => {
              const country = BY_CCA2.get(c.cc);
              if (country)
                selectCountry(country, { ...lastPointer.current }, { name: c.name, lat: c.lat, lon: c.lon }).then(() => {
                  setRequest(null);
                  setDeckOpen(true);
                });
            },
            onContextLost: () => {
              // the browser took the GPU away (a driver reset, too many tabs...). Give it a moment to
              // hand it back; if it does not, rebuild on a fresh canvas, or keep exploring on the flat map.
              setRedrawing(true);
              clearTimeout(lostTimer.current);
              lostTimer.current = window.setTimeout(recover, 2500);
            },
            onContextRestored: () => {
              clearTimeout(lostTimer.current);
              setRedrawing(false);
              setGlFailed(false);
            },
            onFrame: (f) => {
              // React only needs the view a few times a second (altimeter + compass)
              const now = performance.now();
              if (now - lastView.current > 120) {
                lastView.current = now;
                setView((v) => (Math.abs(v.altKm - f.altitudeKm) > 1 || Math.abs(v.lon - f.centerLon) > 0.2 ? { altKm: f.altitudeKm, lon: f.centerLon } : v));
              }
            },
          },
          { lite },
        );
      } catch (e) {
        console.warn("[theworlder] WebGL unavailable:", e);
        g = null;
        canvas.remove();
        canvas = null;
        return false;
      }
      g.attachHud({ labels: labels.current!, rulerTop: rulerTop.current!, rulerLeft: rulerLeft.current!, frame: frame.current ?? undefined });
      g.setPalette(palette.current, true);
      g.setBadges(COUNTRIES.filter((c) => c.cca2).map((c) => ({ index: c.index, cca2: c.cca2!, lat: c.centroid[1], lon: c.centroid[0], areaSr: c.areaSr, name: c.name })));
      globe.current = g;
      const sel = selectedRef.current;
      if (sel) {
        g.setSelected(sel.index);
        if (sel.cca2 && citiesRef.current.length) g.setCities(sel.cca2, citiesRef.current);
        if (regionsRef.current) g.setRegionLines(regionsRef.current.lines);
        g.flyTo(sel.centroid[1], sel.centroid[0], 1500, 0.1);
      } else g.flyTo(14, 16, 14000, 3.4);
      return true;
    };

    // the flat map holds the fort while WebGL is away; every 15 s (while the tab is visible) we
    // quietly try to bring the planet back, so a browser that recovers gets the 3D again by itself
    let poll = 0;
    const startPoll = () => {
      clearInterval(poll);
      poll = window.setInterval(() => {
        if (document.hidden) return;
        if (make()) {
          clearInterval(poll);
          setGlFailed(false);
          setRedrawing(false);
        }
      }, 15000);
    };
    const recover = () => {
      g?.dispose();
      canvas?.remove();
      g = null;
      canvas = null;
      globe.current = null;
      if (make()) {
        setGlFailed(false);
        setRedrawing(false);
      } else {
        setRedrawing(false);
        setGlFailed("blocked");
        startPoll();
      }
    };

    if (!make()) {
      // one quiet second try, then the flat map takes over (no settings, nothing for the visitor to do)
      retry = window.setTimeout(() => {
        if (make()) setGlFailed(false);
        else {
          setGlFailed("blocked");
          startPoll();
        }
      }, 450);
    }

    try {
      particles.current = new ParticleField(fxCanvas.current!);
      particles.current.setKind(ATLAS.particles.kind, ATLAS.particles.colors, ATLAS.particles.count, ATLAS.particles.speed, ATLAS.particles.wind);
    } catch {}
    try {
      burn.current = new BurnOverlay(burnCanvas.current!);
    } catch {}

    bridge.flyTo = (lat, lon, alt) => {
      if (globe.current) globe.current.flyTo(lat, lon, alt ?? 80);
      else flatMap.current?.flyTo(lat, lon, alt ?? 80);
    };
    bridge.sfx = (k) => audio.current.sfx(k);
    bridge.openDetail = (place) => {
      if (!selectedRef.current?.cca2) return;
      setDeckOpen(false); // the story takes the journal; the postcards wait in the pile
      setRequest({ intent: "detail", place, nonce: Date.now() });
    };
    bridge.addScore = (n) => setSavvy((s) => Math.max(0, s + n));

    // sound wakes on the first touch (browsers require a gesture)
    const wake = () => {
      audio.current.start().then(() => audio.current.setPreset(themeRef.current.music, themeRef.current.key));
    };
    const down = (e: PointerEvent) => {
      lastPointer.current = { x: e.clientX, y: e.clientY };
      wake();
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", wake, { once: true });
    const hintTimer = setTimeout(() => setHints(false), 9000);
    return () => {
      clearTimeout(hintTimer);
      clearTimeout(retry);
      clearInterval(poll);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", wake);
      clearTimeout(lostTimer.current);
      g?.dispose();
      canvas?.remove();
      particles.current?.dispose();
      burn.current?.dispose();
      globe.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lastView = useRef(0);

  // the floating journal shifts the planet aside on wide screens
  useEffect(() => {
    globe.current?.setPanelOffset(request && !lite ? Math.min(420, window.innerWidth * 0.3) : 0);
  }, [request, lite]);

  // hovering a country prepares its script for the name pill
  useEffect(() => {
    if (!hover?.cca2) return;
    const t = themeFor(hover.cca2);
    const id = setTimeout(() => loadFont(t.scriptFont, t.endonym ?? "Aa"), 160);
    return () => clearTimeout(id);
  }, [hover]);

  // ---------- keys: 1–6 explore, F flat, M mute, Esc close, / search ----------
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Ctrl/Cmd+K opens search from anywhere, even from inside a text box
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
        return;
      }
      if (e.key === "Escape" && (e.target as HTMLElement)?.tagName === "INPUT" && searching) {
        setSearching(false);
        return;
      }
      if ((e.target as HTMLElement)?.tagName === "INPUT" || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= INTENTS.length) openIntent(INTENTS[n - 1].key);
      else if (e.key === "f") toggleFlat();
      else if (e.key === "m") toggleMute();
      else if (e.key === "p" && selectedRef.current) toggleDeck();
      else if (e.key === "Escape") request ? setRequest(null) : searching ? setSearching(false) : deckOpen ? setDeckOpen(false) : selectedRef.current && back();
      else if (e.key === "/") {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const toggleFlat = () => {
    const f = !flat;
    setFlat(f);
    globe.current?.setFlat(f);
    audio.current.sfx("click");
  };
  const toggleDeck = () => {
    audio.current.sfx("open");
    setRequest(null);
    setDeckOpen((d) => !d);
  };
  const dealCity = useCallback((c: DeckCity) => {
    audio.current.sfx("select");
    setCity(c);
    setRequest(null);
    setDeckOpen(true);
    fly(c.lat, c.lon, c.region ? 700 : 120, 1.8);
  }, [fly]);
  const toggleMute = () => {
    setMuted(!muted);
    audio.current.setMuted(!muted);
  };

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return COUNTRIES.filter((c) => c.cca2 && (c.name.toLowerCase().includes(q) || (c.capital ?? "").toLowerCase().includes(q) || (themeFor(c.cca2).endonym ?? "").toLowerCase().includes(q))).slice(0, 7);
  }, [query]);

  const hoverTheme = hover?.cca2 ? themeFor(hover.cca2) : null;
  const pillCountry = hover ?? selected;
  const pillTheme = hover ? hoverTheme : selected ? theme : null;

  return (
    <div className={`world ${selected ? "has-selection" : ""} ${request ? "has-journal" : ""} ${lite ? "is-lite" : ""}`}>
      <div className="world__paper" aria-hidden="true" />
      <div ref={globeHost} className="world__globehost" />
      {glFailed === "blocked" && (
        <FlatMap
          ref={flatMap}
          idToIndex={IDX_BY_ID}
          selectedIndex={selected?.index ?? null}
          palette={theme.palette}
          cities={flatCities}
          regionLines={regions?.lines ?? null}
          onPick={(i, at, ll) => {
            if (selectedRef.current?.index === i) exploreSpot(ll.lat, ll.lon, 1000);
            else selectCountry(COUNTRIES[i], at);
          }}
          onCity={(c) => {
            if (selectedRef.current) dealCity(c);
          }}
        />
      )}
      <div ref={labels} className="world__labels" />
      <canvas ref={fxCanvas} className="world__fx" aria-hidden="true" />

      <FrameHud
        ref={frame}
        refs={{ rulerTop, rulerLeft }}
        flagColors={theme.palette.flag ?? []}
        cca2={selected?.cca2 ?? null}
        altKm={view.altKm}
        centerLon={view.lon}
        onAltitude={(km) => globe.current?.setAltitudeKm(km)}
      />

      {pillCountry && pillTheme && (
        <div className={`pill ${hover ? "is-hover" : ""}`} key={pillCountry.index}>
          <Flag cc={pillCountry.cca2} />
          <span className="pill__native" style={{ fontFamily: fontStack(pillTheme.scriptFont ?? pillTheme.displayFont) }}>
            {pillTheme.endonym ?? pillCountry.name}
          </span>
          {pillTheme.endonym && pillTheme.endonym !== pillCountry.name && <span className="pill__name">{pillCountry.name}</span>}
        </div>
      )}

      <div className="topbar">
        {selected && (
          <button className="round-btn" onClick={back} aria-label="Back to the whole planet" onPointerEnter={() => audio.current.sfx("hover")}>
            <Glyph name="globe" size="56%" />
          </button>
        )}
        <button className="round-btn" onClick={() => setSearching((s) => !s)} aria-label="Search a country" onPointerEnter={() => audio.current.sfx("hover")}>
          <Glyph name="magnifying-glass" size="52%" />
        </button>
        <Passport stamps={stamps} savvy={savvy} fresh={fresh} onPick={(cc) => { const c = BY_CCA2.get(cc); if (c) selectCountry(c, { x: window.innerWidth / 2, y: window.innerHeight / 2 }); }} />
      </div>

      {searching && (
        <div className="search" role="dialog" aria-label="Search">
          <Glyph name="magnifying-glass" size="1.2rem" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Country, capital…" aria-label="Search countries" />
          {matches.length > 0 && (
            <ul>
              {matches.map((c) => {
                const t = themeFor(c.cca2);
                return (
                  <li key={c.index}>
                    <button
                      onClick={(e) => {
                        setQuery("");
                        setSearching(false);
                        selectCountry(c, { x: e.clientX, y: e.clientY });
                      }}
                    >
                      <Flag cc={c.cca2} />
                      <span>{c.name}</span>
                      {t.endonym && t.endonym !== c.name && <span className="search__native">{t.endonym}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {selected && (
        <Safe resetKey={selected.index}>
          <Arrival theme={theme} country={selected} city={city?.name ?? null} />
        </Safe>
      )}

      {request && selected?.cca2 && (
        <Safe resetKey={request.nonce} fallback={null}>
          <Suspense
            fallback={
              <section className="journal" aria-busy="true">
                <div className="journal__loading">
                  <Glyph name={INTENTS.find((i) => i.key === request.intent)?.icon ?? "compass"} size="2.4rem" />
                </div>
              </section>
            }
          >
            <Explorer cca2={selected.cca2} city={city} request={request} theme={theme} onClose={() => setRequest(null)} />
          </Suspense>
        </Safe>
      )}

      {selected?.cca2 && (
        <Safe resetKey={selected.cca2} fallback={null}>
          <PostcardLayer
            key={selected.cca2}
            cca2={selected.cca2}
            theme={theme}
            city={city}
            lite={lite}
            open={deckOpen && !request}
            onClose={() => setDeckOpen(false)}
            onCity={dealCity}
            regions={regions?.regions ?? []}
            onStashCount={setStashed}
          />
          {!deckOpen && !request && !city && (regions?.regions.length || flatCities.length > 0) && (
            <div className="taphint" aria-hidden="true">
              <Glyph name="pointing" size="1.2rem" />
              <span>Tap a {regions?.regions.length ? (regions.regions[0].type || "state").toLowerCase() : "city"} or town</span>
            </div>
          )}
          {!deckOpen && !request && (
            <button className="pile" onClick={toggleDeck} aria-label="Bring the postcards back">
              <Glyph name="envelope" size="1.5rem" />
              {stashed > 0 && <b>{stashed}</b>}
            </button>
          )}
        </Safe>
      )}

      <Dock
        enabled={!!selected?.cca2}
        active={request && request.intent !== "detail" ? request.intent : null}
        onIntent={openIntent}
        flat={flat}
        onFlat={toggleFlat}
        muted={muted}
        onMute={toggleMute}
        deckOn={deckOpen && !request}
        onDeck={toggleDeck}
      />

      {hints && !selected && (
        <div className="hints" aria-hidden="true">
          <span><Glyph name="pointing" size="1.6rem" /></span>
          <span><Glyph name="globe" size="1.6rem" /></span>
          <span><Glyph name="position-marker" size="1.6rem" /></span>
        </div>
      )}

      {redrawing && !glFailed && (
        <div className="redrawing" aria-live="polite">
          <Glyph name="compass" size="2.2rem" />
        </div>
      )}

      {glFailed === "lost" && (
        <div className="nogl" role="alert">
          <Glyph name="globe" size="4rem" />
          <p>The graphics card stepped away.</p>
          <button className="round-btn" onClick={() => location.reload()} aria-label="Try again">
            <Glyph name="compass" size="56%" />
          </button>
        </div>
      )}

      <canvas ref={burnCanvas} className="world__burn" aria-hidden="true" />
    </div>
  );
}
