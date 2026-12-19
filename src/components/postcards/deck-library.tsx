import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { Flag, Glyph } from "../glyph";
import { bridge } from "../../lib/bridge";

// ---------------------------------------------------------------------------
// The postcard deck, written in OpenUI Lang. The server (and, when configured, the model's captions)
// produces a Deck of Postcards; these components lay them out as a collage on the table.
// ---------------------------------------------------------------------------

export interface DeckCtx {
  cca2: string;
  hidden: Set<string>;
  page: number;
  lite: boolean;
  stash: (id: string) => void;
  go: (c: { kind: string; title: string; lat: number; lon: number }) => void;
}
export const DeckContext = createContext<DeckCtx | null>(null);

export const KIND_ICON: Record<string, string> = {
  city: "castle",
  sight: "greek-temple",
  food: "bowl-of-rice",
  stay: "bed",
  event: "party-popper",
  video: "film-strip",
  photo: "photo-camera",
  mix: "stack",
};
export const KIND_LABEL: Record<string, string> = { city: "Cities", sight: "Sights", food: "Food", stay: "Stays", event: "Events", video: "Moving", photo: "Photos", mix: "All" };

interface PostcardProps {
  kind: string;
  title: string;
  caption: string;
  lat: number;
  lon: number;
  img?: string;
  video?: string;
  url?: string;
  tag?: string;
  when?: string;
  credit?: string;
}

// the Wikipedia article behind a card, when its link names one; otherwise its title
const storyTitle = (p: { title: string; url?: string }) => {
  const m = p.url?.match(/wikipedia\.org\/wiki\/([^?#]+)/);
  return m ? decodeURIComponent(m[1]).replace(/_/g, " ") : p.title;
};
const safeUrl = (u?: string) => (u && /^https:\/\//i.test(u) ? u : undefined);
export const postcardId = (p: { kind: string; title: string }) => `${p.kind}:${p.title}`;

// where each card lands on the table: [left %, top %, width %, rotation deg], by how many are dealt
const SLOTS: Record<number, [number, number, number, number][]> = {
  1: [[34, 14, 32, -2]],
  2: [[11, 16, 34, -3], [55, 12, 34, 3]],
  3: [[4, 18, 29, -3], [35.5, 8, 29, 2], [67, 20, 29, 3.5]],
  4: [[9, 2, 30, -3], [58, 4, 30, 3], [13, 52, 30, 2.5], [55, 54, 30, -3]],
  5: [[3, 4, 28, -3.5], [36, 0, 28, 2], [69, 6, 28, 3.5], [14, 53, 28, 2.5], [53, 55, 28, -3]],
  6: [[3, 4, 28, -3.5], [36, 0, 28, 2], [69, 6, 28, 3.5], [6, 53, 28, 2.5], [36, 55, 28, -2], [67, 55, 28, -3.5]],
};
export const STAGE = { w: 1080, h: 680 };
export const PER_PAGE = 6;

function Art({ kind, title }: { kind: string; title: string }) {
  return (
    <div className={`pc__art pc__art--${kind}`} aria-hidden="true">
      <Glyph name={KIND_ICON[kind] ?? "compass"} size="46%" />
      <b>{title.slice(0, 1)}</b>
    </div>
  );
}

function Media({ p }: { p: PostcardProps }) {
  const img = safeUrl(p.img);
  const video = safeUrl(p.video);
  const [bad, setBad] = useState(false);
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => setBad(false), [img, video]);

  const yt = video?.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/)?.[1];
  if (yt) {
    return (
      <div className="pc__media pc__media--yt" onClick={() => !playing && (bridge.sfx("click"), setPlaying(true))}>
        {playing ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&playsinline=1&rel=0`}
            title={p.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        ) : (
          <>
            <img src={img ?? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`} alt={p.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
            <span className="pc__play">
              <Glyph name="play-button" size="52%" />
            </span>
          </>
        )}
      </div>
    );
  }
  if (video && !bad) {
    const toggle = (on: boolean) => {
      const v = ref.current;
      if (!v) return;
      if (on) v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      else {
        v.pause();
        setPlaying(false);
      }
    };
    return (
      <div className="pc__media" onPointerEnter={(e) => e.pointerType === "mouse" && toggle(true)} onPointerLeave={(e) => e.pointerType === "mouse" && toggle(false)} onClick={() => toggle(!playing)}>
        <video ref={ref} src={video} poster={img} muted loop playsInline preload="none" onError={() => setBad(true)} />
        {!playing && (
          <span className="pc__play">
            <Glyph name="play-button" size="52%" />
          </span>
        )}
      </div>
    );
  }
  if (img && !bad) {
    return (
      <div className="pc__media is-link" onClick={() => p.kind !== "stay" && bridge.openDetail({ title: storyTitle(p), lat: p.lat, lon: p.lon, kind: p.kind })}>
        <img src={img} alt={p.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} />
      </div>
    );
  }
  return (
    <div className="pc__media">
      <Art kind={p.kind} title={p.title} />
    </div>
  );
}

function PostcardView({ p, slot, i, ctx }: { p: PostcardProps; slot?: [number, number, number, number]; i: number; ctx: DeckCtx }) {
  const id = postcardId(p);
  const style = slot ? ({ left: `${slot[0]}%`, top: `${slot[1]}%`, width: `${slot[2]}%`, "--r": `${slot[3]}deg`, "--i": i, zIndex: 2 + i } as React.CSSProperties) : ({ "--i": i } as React.CSSProperties);
  return (
    <article className={`pc pc--${p.kind}`} style={style} onPointerEnter={() => bridge.sfx("hover")}>
      <span className="pc__tape" aria-hidden="true" />
      <Media p={p} />
      <span className="pc__stamp" aria-hidden="true">
        <Flag cc={ctx.cca2} />
        <Glyph name={KIND_ICON[p.kind] ?? "compass"} size="1.05rem" />
      </span>
      {(p.when || p.tag) && (
        <span className="pc__mark">
          {p.when && <b>{p.when}</b>}
          {p.tag && <i>{p.tag}</i>}
        </span>
      )}
      <div className="pc__body">
        <h4>{p.title}</h4>
        {p.caption && <p>{p.caption}</p>}
      </div>
      <footer className="pc__foot">
        <button
          className="ambient-btn ambient-btn--ghost"
          onClick={() => {
            bridge.sfx("click");
            ctx.go({ kind: p.kind, title: p.title, lat: p.lat, lon: p.lon });
          }}
        >
          <Glyph name="position-marker" size="0.95rem" />
          Go
        </button>
        {p.kind !== "stay" && (
          <button
            className="ambient-btn"
            aria-label={`The story of ${p.title}`}
            onClick={() => {
              bridge.sfx("open");
              bridge.openDetail({ title: storyTitle(p), lat: p.lat, lon: p.lon, kind: p.kind });
            }}
          >
            <Glyph name="tied-scroll" size="0.95rem" />
            Story
          </button>
        )}
        {p.credit && <small className="pc__credit">{p.credit}</small>}
      </footer>
      <button className="pc__stash" aria-label="Put away" onClick={() => { bridge.sfx("click"); ctx.stash(id); }}>
        <Glyph name="envelope" size="0.9rem" />
      </button>
    </article>
  );
}

const Postcard = defineComponent({
  name: "Postcard",
  description:
    "One postcard from a place. kind: city | sight | food | stay | event | video | photo. caption: one vivid line (max 16 words) about how people there live, eat or celebrate it. img/video must be https URLs copied from the data, never invented.",
  props: z.object({
    kind: z.enum(["city", "sight", "food", "stay", "event", "video", "photo"]),
    title: z.string(),
    caption: z.string(),
    lat: z.number(),
    lon: z.number(),
    img: z.string().optional(),
    video: z.string().optional(),
    url: z.string().optional(),
    tag: z.string().optional(),
    when: z.string().optional(),
    credit: z.string().optional(),
  }),
  component: () => null, // laid out by Deck
});

const Deck = defineComponent({
  name: "Deck",
  description: "The root screen of the postcard table: a place title, a subtitle (country or region), the active kind, and the postcards dealt onto the table.",
  props: z.object({ title: z.string(), subtitle: z.string().optional(), kind: z.string(), cards: z.array(Postcard.ref) }),
  component: ({ props }) => {
    const ctx = useContext(DeckContext);
    const all = ((props.cards ?? []) as unknown as { props?: PostcardProps }[]).map((c) => c?.props).filter((c): c is PostcardProps => !!c && !!c.title);
    const live = useMemo(() => (ctx ? all.filter((c) => !ctx.hidden.has(postcardId(c))) : all), [all, ctx]);
    if (!ctx) return null;
    if (!live.length) {
      return (
        <div className="deck__empty">
          <Glyph name={KIND_ICON[props.kind] ?? "compass"} size="3rem" />
          <p>No {(KIND_LABEL[props.kind] ?? "postcards").toLowerCase()} found here yet. Try another tab.</p>
        </div>
      );
    }
    if (ctx.lite) {
      return (
        <div className="deck deck--row">
          {live.map((p, i) => (
            <PostcardView key={postcardId(p)} p={p} i={i} ctx={ctx} />
          ))}
        </div>
      );
    }
    const pages = Math.max(1, Math.ceil(live.length / PER_PAGE));
    const start = (ctx.page % pages) * PER_PAGE;
    const shown = live.slice(start, start + PER_PAGE);
    const slots = SLOTS[Math.min(PER_PAGE, shown.length)];
    return (
      <div className="deck deck--table" style={{ width: STAGE.w, height: STAGE.h }}>
        {shown.map((p, i) => (
          <PostcardView key={postcardId(p)} p={p} i={i} slot={slots[i]} ctx={ctx} />
        ))}
      </div>
    );
  },
});

export const deckLibrary = createLibrary({
  components: [Deck, Postcard],
  actions: [],
  root: "Deck",
});
export function pageCount(programCards: number) {
  return Math.max(1, Math.ceil(programCards / PER_PAGE));
}
