import { useEffect, useState, type ReactNode } from "react";
import { action, createLibrary, defineAction, defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { bridge } from "../../lib/bridge";
import { Glyph } from "../glyph";

// ---------------------------------------------------------------------------
// Data-fetching helpers: components fetch their own facts (images, weather) so the
// model never has to invent them.
// ---------------------------------------------------------------------------
const to12h = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h)) return hhmm;
  return `${h % 12 || 12}:${String(m ?? 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

const wikiCache = new Map<string, Promise<{ img?: string; extract?: string; url?: string } | null>>();
function useWiki(title?: string) {
  const [data, setData] = useState<{ img?: string; extract?: string; url?: string } | null>(null);
  useEffect(() => {
    if (!title) return;
    let live = true;
    if (!wikiCache.has(title)) {
      wikiCache.set(
        title,
        fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => (j ? { img: j.thumbnail?.source, extract: j.extract, url: j.content_urls?.desktop?.page } : null))
          .catch(() => null),
      );
    }
    wikiCache.get(title)!.then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [title]);
  return data;
}

function Ornament() {
  return <span className="ornament" aria-hidden="true" />;
}

function FlyButton({ lat, lon, label = "Go" }: { lat?: number; lon?: number; label?: string }) {
  if (lat == null || lon == null || (lat === 0 && lon === 0)) return null;
  return (
    <button
      className="ambient-btn ambient-btn--ghost"
      onClick={() => {
        bridge.sfx("click");
        bridge.flyTo(lat, lon, 60);
      }}
      onPointerEnter={() => bridge.sfx("hover")}
    >
      <Glyph name="position-marker" size="0.95rem" />
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
const FlyTo = defineAction({
  name: "FlyTo",
  description: "Fly the 3D planet camera to a coordinate so the traveller can see the place",
  params: z.object({ lat: z.number().describe("latitude in degrees"), lon: z.number().describe("longitude in degrees") }),
});

// ---------------------------------------------------------------------------
// Leaf components
function StoryButton({ title, lat, lon, kind }: { title: string; lat?: number; lon?: number; kind?: string }) {
  return (
    <button
      className="ambient-btn"
      onClick={() => {
        bridge.sfx("open");
        bridge.openDetail({ title, lat, lon, kind });
      }}
      onPointerEnter={() => bridge.sfx("hover")}
    >
      <Glyph name="tied-scroll" size="0.95rem" />
      Story
    </button>
  );
}

// ---------------------------------------------------------------------------
const AmbientButton = defineComponent({
  name: "AmbientButton",
  description: "A themed button. Use @FlyTo(lat, lon) to move the planet, or @ToAssistant(\"...\") to ask for the next screen.",
  props: z.object({ label: z.string(), onPress: action().optional() }),
  component: ({ props }) => {
    const trigger = useTriggerAction();
    const streaming = useIsStreaming();
    return (
      <button
        className="ambient-btn"
        disabled={streaming}
        onPointerEnter={() => bridge.sfx("hover")}
        onClick={() => {
          bridge.sfx("click");
          trigger(props.label, undefined, props.onPress);
        }}
      >
        <Ornament />
        {props.label}
      </button>
    );
  },
});

const ButtonRow = defineComponent({
  name: "ButtonRow",
  description: "A row of AmbientButtons offering next steps",
  props: z.object({ buttons: z.array(AmbientButton.ref) }),
  component: ({ props, renderNode }) => <div className="btn-row">{renderNode(props.buttons)}</div>,
});

const Fact = defineComponent({
  name: "Fact",
  description: "A single labelled fact (label + short value)",
  props: z.object({ label: z.string(), value: z.string() }),
  component: ({ props }) => (
    <div className="fact">
      <span className="fact__label">{props.label}</span>
      <span className="fact__value">{props.value}</span>
    </div>
  ),
});

const FactRow = defineComponent({
  name: "FactRow",
  description: "A compact strip of 2-4 Facts",
  props: z.object({ facts: z.array(Fact.ref) }),
  component: ({ props, renderNode }) => <div className="fact-row">{renderNode(props.facts)}</div>,
});

const Callout = defineComponent({
  name: "Callout",
  description: "A short note. tone: tip (practical advice), story (history or legend), caution (safety/etiquette)",
  props: z.object({ text: z.string(), tone: z.enum(["tip", "story", "caution"]).optional() }),
  component: ({ props }) => (
    <aside className={`callout callout--${props.tone ?? "tip"}`}>
      <span className="callout__mark">{props.tone === "story" ? "❦" : props.tone === "caution" ? "!" : "✦"}</span>
      <p>{props.text}</p>
    </aside>
  ),
});

const PlaceCard = defineComponent({
  name: "PlaceCard",
  description:
    "A real place to visit. wiki is the exact English Wikipedia article title (used to fetch a photo). Always give lat/lon from the provided data.",
  props: z.object({
    name: z.string(),
    kind: z.string().describe("e.g. Temple, Market, Museum, Natural wonder"),
    blurb: z.string().describe("one or two vivid sentences"),
    lat: z.number().optional(),
    lon: z.number().optional(),
    wiki: z.string().optional(),
  }),
  component: ({ props }) => {
    const w = useWiki(props.wiki ?? props.name);
    return (
      <article className="place" onPointerEnter={() => bridge.sfx("hover")}>
        <div
          className="place__img is-link"
          role="button"
          tabIndex={0}
          aria-label={`The story of ${props.name}`}
          onClick={() => bridge.openDetail({ title: props.wiki ?? props.name, lat: props.lat, lon: props.lon, kind: props.kind })}
          style={w?.img ? { backgroundImage: `url(${w.img})` } : undefined}
        >
          {!w?.img && <span className="place__img-fallback">{props.name.slice(0, 1)}</span>}
          <span className="place__kind">{props.kind}</span>
        </div>
        <div className="place__body">
          <h4>{props.name}</h4>
          <p>{props.blurb}</p>
          <div className="place__actions">
            <StoryButton title={props.wiki ?? props.name} lat={props.lat} lon={props.lon} kind={props.kind} />
            <FlyButton lat={props.lat} lon={props.lon} />
          </div>
        </div>
      </article>
    );
  },
});

const FoodCard = defineComponent({
  name: "FoodCard",
  description: "A dish or drink: what it is, where to get it, taste tags",
  props: z.object({ name: z.string(), description: z.string(), where: z.string().optional(), tags: z.array(z.string()).optional(), wiki: z.string().optional() }),
  component: ({ props }) => {
    const w = useWiki(props.wiki ?? props.name);
    return (
      <article className="food" onPointerEnter={() => bridge.sfx("hover")}>
        <div className="food__img" style={w?.img ? { backgroundImage: `url(${w.img})` } : undefined} />
        <div>
          <h4>{props.name}</h4>
          <p>{props.description}</p>
          {props.where && <p className="muted">Find it: {props.where}</p>}
          <div className="place__actions">
            <StoryButton title={props.wiki ?? props.name} kind="Dish" />
          </div>
          {props.tags && (
            <div className="tags">
              {props.tags.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </article>
    );
  },
});

const Phrase = defineComponent({
  name: "Phrase",
  description: "A local phrase as a flip card: front shows the phrase, back shows the meaning and when to use it",
  props: z.object({ phrase: z.string(), pronunciation: z.string(), meaning: z.string(), usage: z.string().optional() }),
  component: ({ props }) => {
    const [flipped, setFlipped] = useState(false);
    const speak = () => {
      try {
        const u = new SpeechSynthesisUtterance(props.phrase);
        speechSynthesis.speak(u);
      } catch {}
    };
    return (
      <button
        className={`phrase ${flipped ? "is-flipped" : ""}`}
        onClick={() => {
          bridge.sfx("click");
          setFlipped((f) => !f);
        }}
        onPointerEnter={() => bridge.sfx("hover")}
      >
        <span className="phrase__inner">
          <span className="phrase__front">
            <strong>{props.phrase}</strong>
            <em>{props.pronunciation}</em>
            <span className="phrase__hint">tap to reveal</span>
          </span>
          <span className="phrase__back">
            <strong>{props.meaning}</strong>
            {props.usage && <span>{props.usage}</span>}
            <span
              className="phrase__speak"
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                speak();
              }}
            >
              ▶ hear it
            </span>
          </span>
        </span>
      </button>
    );
  },
});

const Choice = defineComponent({
  name: "Choice",
  description: "One option in a Scenario. outcome is revealed after choosing. delta is how it changes the traveller's 'local savvy' score (-2..+3).",
  props: z.object({ label: z.string(), outcome: z.string(), delta: z.number() }),
  component: () => null, // rendered by Scenario
});

const Scenario = defineComponent({
  name: "Scenario",
  description:
    "One step of the 'Survive a day' choice game. situation sets the scene in second person; give 3 Choices. After choosing, the traveller can continue, which asks you for the next step.",
  props: z.object({
    title: z.string(),
    step: z.number(),
    totalSteps: z.number(),
    situation: z.string(),
    choices: z.array(Choice.ref),
  }),
  component: ({ props }) => {
    const trigger = useTriggerAction();
    const streaming = useIsStreaming();
    const [picked, setPicked] = useState<number | null>(null);
    const choices = (props.choices ?? []) as unknown as { props: { label: string; outcome: string; delta: number } }[];
    const last = props.step >= props.totalSteps;
    return (
      <section className="scenario">
        <header>
          <span className="scenario__step">
            Step {props.step} / {props.totalSteps}
          </span>
          <h4>{props.title}</h4>
        </header>
        <p className="scenario__situation">{props.situation}</p>
        <div className="scenario__choices">
          {choices.map((c, i) => {
            const cp = c?.props;
            if (!cp) return null;
            const state = picked === null ? "" : picked === i ? (cp.delta >= 0 ? "is-good" : "is-bad") : "is-dim";
            return (
              <button
                key={i}
                className={`choice ${state}`}
                disabled={picked !== null || streaming}
                onPointerEnter={() => bridge.sfx("hover")}
                onClick={() => {
                  setPicked(i);
                  bridge.sfx(cp.delta >= 0 ? "select" : "click");
                  bridge.addScore(cp.delta);
                }}
              >
                <span className="choice__label">{cp.label}</span>
                {picked === i && (
                  <span className="choice__outcome">
                    {cp.outcome} <b>{cp.delta >= 0 ? `+${cp.delta}` : cp.delta} savvy</b>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {picked !== null && !last && (
          <button
            className="ambient-btn"
            onClick={() => {
              bridge.sfx("click");
              const c = choices[picked]?.props;
              trigger(`Continue the day: I chose "${c?.label}"`, undefined, {
                type: "continue_conversation",
                params: { context: { game: "survive", step: props.step, totalSteps: props.totalSteps, choice: c?.label, outcome: c?.outcome } },
              });
            }}
          >
            <Ornament />
            Continue the day →
          </button>
        )}
        {picked !== null && last && <p className="scenario__end">You made it through the day. ✦</p>}
      </section>
    );
  },
});

const Stop = defineComponent({
  name: "Stop",
  description: "A stop in an itinerary day",
  props: z.object({ time: z.string(), name: z.string(), note: z.string(), lat: z.number().optional(), lon: z.number().optional() }),
  component: ({ props }) => (
    <li className="stop">
      <span className="stop__time">{props.time}</span>
      <div>
        <strong>{props.name}</strong>
        <p>{props.note}</p>
        <FlyButton lat={props.lat} lon={props.lon} />
      </div>
    </li>
  ),
});

const Day = defineComponent({
  name: "Day",
  description: "One day of an itinerary",
  props: z.object({ label: z.string(), theme: z.string().optional(), stops: z.array(Stop.ref) }),
  component: ({ props, renderNode }) => (
    <div className="day">
      <h5>
        {props.label}
        {props.theme && <span> — {props.theme}</span>}
      </h5>
      <ol>{renderNode(props.stops)}</ol>
    </div>
  ),
});

const Weather = defineComponent({
  name: "Weather",
  description: "Live weather right now at a coordinate (fetched by the component). Use the capital or chosen city.",
  props: z.object({ place: z.string(), lat: z.number(), lon: z.number() }),
  component: ({ props }) => {
    const [w, setW] = useState<{ t: number; wind: number; code: number; time: string } | null>(null);
    useEffect(() => {
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${props.lat}&longitude=${props.lon}&current=temperature_2m,wind_speed_10m,weather_code&timezone=auto`)
        .then((r) => r.json())
        .then((j) => setW({ t: j.current.temperature_2m, wind: j.current.wind_speed_10m, code: j.current.weather_code, time: j.current.time }))
        .catch(() => {});
    }, [props.lat, props.lon]);
    const sky = w ? (w.code === 0 ? "Clear" : w.code < 4 ? "Partly cloudy" : w.code < 50 ? "Fog" : w.code < 70 ? "Rain" : w.code < 80 ? "Snow" : "Storms") : "…";
    return (
      <div className="weather">
        <span className="weather__place">{props.place} now</span>
        <span className="weather__temp">{w ? `${Math.round(w.t)}°C` : "—"}</span>
        <span className="muted">
          {sky}
          {w ? ` · wind ${Math.round(w.wind)} km/h · local ${to12h(w.time.slice(11))}` : ""}
        </span>
      </div>
    );
  },
});

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------
const PlaceGrid = defineComponent({
  name: "PlaceGrid",
  description: "A titled set of 3-6 PlaceCards",
  props: z.object({ title: z.string(), places: z.array(PlaceCard.ref) }),
  component: ({ props, renderNode }) => (
    <section className="block">
      <h3 className="block__title">{props.title}</h3>
      <div className="place-grid">{renderNode(props.places)}</div>
    </section>
  ),
});

const FoodList = defineComponent({
  name: "FoodList",
  description: "A titled set of 3-6 FoodCards",
  props: z.object({ title: z.string(), items: z.array(FoodCard.ref) }),
  component: ({ props, renderNode }) => (
    <section className="block">
      <h3 className="block__title">{props.title}</h3>
      <div className="food-list">{renderNode(props.items)}</div>
    </section>
  ),
});

const Phrasebook = defineComponent({
  name: "Phrasebook",
  description: "A titled grid of 4-8 Phrase flip cards in the main local language",
  props: z.object({ title: z.string(), language: z.string(), phrases: z.array(Phrase.ref) }),
  component: ({ props, renderNode }) => (
    <section className="block">
      <h3 className="block__title">
        {props.title} <span className="muted">· {props.language}</span>
      </h3>
      <div className="phrase-grid">{renderNode(props.phrases)}</div>
    </section>
  ),
});

const Itinerary = defineComponent({
  name: "Itinerary",
  description: "A multi-day plan made of Days",
  props: z.object({ title: z.string(), days: z.array(Day.ref) }),
  component: ({ props, renderNode }) => (
    <section className="block">
      <h3 className="block__title">{props.title}</h3>
      <div className="itinerary">{renderNode(props.days)}</div>
    </section>
  ),
});

const Photo = defineComponent({
  name: "Photo",
  description: "One real photograph. src must be an https URL copied exactly from CONTEXT.story.photos; never invent one.",
  props: z.object({ src: z.string(), caption: z.string().optional(), credit: z.string().optional() }),
  component: ({ props }) => {
    const [bad, setBad] = useState(false);
    if (bad || !/^https:\/\//.test(props.src)) return null;
    return (
      <figure className="photo">
        <img src={props.src} alt={props.caption ?? ""} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} />
        {(props.caption || props.credit) && (
          <figcaption>
            {props.caption}
            {props.credit && <small> · {props.credit}</small>}
          </figcaption>
        )}
      </figure>
    );
  },
});

const Gallery = defineComponent({
  name: "Gallery",
  description: "A photo collage of 3-9 real Photos of one place, dish or event. The first photo is shown large.",
  props: z.object({ photos: z.array(Photo.ref) }),
  component: ({ props, renderNode }) => <section className="gallery">{renderNode(props.photos)}</section>,
});

const Story = defineComponent({
  name: "Story",
  description:
    "A short illustrated chapter about a place: a heading (e.g. 'What it is', 'How locals use it', 'Its history', 'When to go') and 2-5 sentences of vivid, factual prose grounded in CONTEXT.story.text.",
  props: z.object({ heading: z.string(), text: z.string() }),
  component: ({ props }) => (
    <section className="story">
      <h3 className="block__title">{props.heading}</h3>
      {props.text
        .split(/\n+/)
        .filter(Boolean)
        .map((t, i) => (
          <p key={i}>{t}</p>
        ))}
    </section>
  ),
});

const Block = z.union([Gallery.ref, Story.ref, PlaceGrid.ref, FoodList.ref, Phrasebook.ref, Itinerary.ref, Scenario.ref, FactRow.ref, Callout.ref, Weather.ref, ButtonRow.ref, PlaceCard.ref]);

const Journey = defineComponent({
  name: "Journey",
  description: "The root screen for one exploration answer: an evocative title, a one-line subtitle, then blocks",
  props: z.object({ title: z.string(), subtitle: z.string().optional(), blocks: z.array(Block) }),
  component: ({ props, renderNode }) => (
    <div className="journey">
      <header className="journey__head">
        <h2>{props.title}</h2>
        {props.subtitle && <p>{props.subtitle}</p>}
      </header>
      {renderNode(props.blocks) as ReactNode}
    </div>
  ),
});

export const library = createLibrary({
  components: [Journey, Gallery, Photo, Story, PlaceGrid, PlaceCard, FoodList, FoodCard, Phrasebook, Phrase, Itinerary, Day, Stop, Scenario, Choice, FactRow, Fact, Callout, Weather, ButtonRow, AmbientButton],
  actions: [FlyTo],
  root: "Journey",
});
