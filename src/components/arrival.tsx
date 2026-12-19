import { useEffect, useState } from "react";
import type { Theme } from "../lib/themes/themes";
import { fontStack } from "../lib/themes/themes";
import { Flag, Glyph } from "./glyph";
import { Scene } from "./scene";
import { Safe } from "./safe";
import { bridge } from "../lib/bridge";

export interface CountryLite {
  index: number;
  cca2: string | null;
  name: string;
  capital: string | null;
  languages: string[];
  currency: string[];
  timezones: string[];
}

const timeIn = (tz?: string) => {
  if (!tz) return "";
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(new Date()).replace(/\u202f/g, " ");
  } catch {
    return "";
  }
};
const currencySymbol = (c?: string) => c?.match(/\(([^)]+)\)/)?.[1] ?? c?.split(" ").pop() ?? "";

function speak(text: string) {
  try {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch {}
}

/** The arrival: a title card in the country's own script, then it settles into a postcard. */
export function Arrival({ theme, country, city }: { theme: Theme; country: CountryLite; city: string | null }) {
  const [phase, setPhase] = useState<"hero" | "card">("hero");
  const [clock, setClock] = useState(timeIn(country.timezones[0]));

  const ready = theme.cca2 === country.cca2;
  useEffect(() => {
    setPhase("hero");
  }, [country.index]);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setPhase("card"), 5200);
    return () => clearTimeout(t);
  }, [ready, country.index]);

  useEffect(() => {
    const tick = () => setClock(timeIn(country.timezones[0]));
    tick();
    const id = setInterval(tick, 20000);
    return () => clearInterval(id);
  }, [country.timezones]);

  const native = theme.endonym && theme.endonym !== country.name ? theme.endonym : null;
  const words = (native ?? country.name).split(" ");
  const joined = !native ? false : !/^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{P}\p{N}\s]+$/u.test(native);
  const scriptStyle = { fontFamily: fontStack(theme.scriptFont ?? theme.displayFont) };
  const displayStyle = { fontFamily: fontStack(theme.displayFont) };

  return (
    <div className={`arrival arrival--${phase} ${ready ? "is-ready" : ""}`} key={country.index} onClick={() => phase === "hero" && setPhase("card")}>
      <div className="arrival__title">
        <Flag cc={country.cca2} wave className="arrival__flag" />
        <h1 className="arrival__native" style={scriptStyle} lang={theme.script === "latn" ? undefined : "und"}>
          {words.map((w, wi) => (
            <span className="arrival__word" key={wi}>
              {joined ? (
                // Arabic, Indic, Thai… letters change shape by their neighbours: never split them apart
                <span style={{ "--i": wi * 4 } as React.CSSProperties}>{w}</span>
              ) : (
                [...w].map((c, i) => (
                  <span key={i} style={{ "--i": wi * 4 + i } as React.CSSProperties}>
                    {c}
                  </span>
                ))
              )}
            </span>
          ))}
        </h1>
        {native && (
          <p className="arrival__name" style={displayStyle}>
            {city ?? country.name}
          </p>
        )}
        {!native && city && (
          <p className="arrival__name" style={displayStyle}>
            {city}
          </p>
        )}
        {theme.greeting && (
          <button
            className="greet"
            onClick={(e) => {
              e.stopPropagation();
              bridge.sfx("click");
              speak(theme.greeting!.split(" · ")[0]);
            }}
          >
            <Glyph name="talk" size="1.1em" />
            <span style={{ fontFamily: fontStack(theme.scriptFont ?? theme.displayFont) }}>{theme.greeting}</span>
          </button>
        )}
      </div>

      <div className="arrival__scene">
        <Safe resetKey={theme.key}>
          <Scene theme={theme} variant={phase === "hero" ? "hero" : "card"} />
        </Safe>
      </div>

      <ul className="facts" aria-label="At a glance">
        <li title="Local time">
          <Glyph name="alarm-clock" />
          <b>{clock || "—"}</b>
        </li>
        <li title="Currency">
          <Glyph name="two-coins" />
          <b>{currencySymbol(country.currency[0]) || "—"}</b>
        </li>
        <li title="Language">
          <Glyph name="talk" />
          <b>{country.languages[0] ?? "—"}</b>
        </li>
        <li title="Capital">
          <Glyph name="castle" />
          <b>{country.capital ?? "—"}</b>
        </li>
      </ul>
    </div>
  );
}
