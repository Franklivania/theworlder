import { Glyph } from "./glyph";
import { bridge } from "../lib/bridge";

export type Intent = "places" | "food" | "phrases" | "survive" | "itinerary" | "ask";

export const INTENTS: { key: Intent; icon: string; label: string }[] = [
  { key: "places", icon: "compass", label: "Places" },
  { key: "food", icon: "bowl-of-rice", label: "Food" },
  { key: "phrases", icon: "talk", label: "Phrases" },
  { key: "survive", icon: "dice-six-faces-five", label: "Survive" },
  { key: "itinerary", icon: "footprint", label: "3 days" },
  { key: "ask", icon: "sparkles", label: "Ask" },
];

/** The hotbar: one press per way of exploring, keys 1–6. */
export function Dock({ active, onIntent, flat, onFlat, muted, onMute, enabled, deckOn, onDeck }: {
  active: Intent | null;
  onIntent: (i: Intent) => void;
  flat: boolean;
  onFlat: () => void;
  muted: boolean;
  onMute: () => void;
  enabled: boolean;
  deckOn?: boolean;
  onDeck?: () => void;
}) {
  return (
    <nav className="dock" aria-label="Explore">
      {enabled &&
        INTENTS.map((it, i) => (
          <button
            key={it.key}
            className={`dock__btn ${active === it.key ? "is-on" : ""}`}
            style={{ "--i": i } as React.CSSProperties}
            onPointerEnter={() => bridge.sfx("hover")}
            onClick={() => onIntent(it.key)}
            aria-label={it.label}
          >
            <Glyph name={it.icon} size="54%" />
            <kbd>{i + 1}</kbd>
            <span className="dock__tip">{it.label}</span>
          </button>
        ))}
      {enabled && onDeck && (
        <button className={`dock__btn ${deckOn ? "is-on" : ""}`} style={{ "--i": INTENTS.length } as React.CSSProperties} onPointerEnter={() => bridge.sfx("hover")} onClick={onDeck} aria-label="Postcards">
          <Glyph name="envelope" size="54%" />
          <kbd>P</kbd>
          <span className="dock__tip">Postcards</span>
        </button>
      )}
      {enabled && <span className="dock__sep" />}
      <button className={`dock__btn dock__btn--sm ${flat ? "is-on" : ""}`} onClick={onFlat} aria-label={flat ? "Globe view" : "Flat map"} onPointerEnter={() => bridge.sfx("hover")}>
        <Glyph name={flat ? "globe" : "treasure-map"} size="54%" />
        <span className="dock__tip">{flat ? "Globe" : "Flat"}</span>
      </button>
      <button className="dock__btn dock__btn--sm" onClick={onMute} aria-label={muted ? "Sound on" : "Sound off"}>
        <Glyph name={muted ? "sound-off" : "sound-on"} size="54%" />
        <span className="dock__tip">{muted ? "Unmute" : "Mute"}</span>
      </button>
    </nav>
  );
}
