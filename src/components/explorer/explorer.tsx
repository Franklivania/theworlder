import { useCallback, useEffect, useRef, useState } from "react";
import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { library } from "./library";
import { bridge, type DetailPlace } from "../../lib/bridge";
import { Glyph, Flag } from "../glyph";
import { Safe } from "../safe";
import { INTENTS, type Intent } from "../dock";
import type { Theme } from "../../lib/themes/themes";
import { fontStack } from "../../lib/themes/themes";

type ServerIntent = Intent | "continue" | "detail";
type Msg = { role: "user" | "assistant"; content: string };
export type ExploreRequest = { intent: Intent | "detail"; question?: string; place?: DetailPlace; nonce: number };

const clean = (s: string) => s.replace(/^```[a-z]*\n?/i, "").replace(/```\s*$/i, "");

/** The floating journal: opens on demand from the hotbar and streams an OpenUI screen. */
export function Explorer({ cca2, city, request, theme, onClose }: {
  cca2: string;
  city: { name: string; lat: number; lon: number } | null;
  request: ExploreRequest;
  theme: Theme;
  onClose: () => void;
}) {
  const [response, setResponse] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [question, setQuestion] = useState("");
  const [intent, setIntent] = useState<Intent | "detail">(request.intent);
  const history = useRef<Msg[]>([]);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const run = useCallback(
    async (kind: ServerIntent, q?: string, place?: DetailPlace) => {
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setStreaming(true);
      setResponse("");
      scroller.current?.scrollTo({ top: 0 });
      if (kind !== "continue") history.current = [];
      try {
        const r = await fetch("/api/explore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cca2, intent: kind, city: city ?? undefined, question: q, place, history: history.current }),
          signal: ctl.signal,
        });
        if (!r.ok || !r.body) throw new Error(`explore ${r.status}`);
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let acc = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          acc += dec.decode(value, { stream: true });
          setResponse(clean(acc));
        }
        history.current = [...history.current, { role: "user" as const, content: q ?? (place ? `Tell me the story of ${place.title}` : kind) }, { role: "assistant" as const, content: clean(acc) }].slice(-6);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setResponse(`root = Journey("The map is quiet", "Try again in a moment", [])`);
      } finally {
        if (abort.current === ctl) setStreaming(false);
      }
    },
    [cca2, city],
  );

  useEffect(() => {
    setIntent(request.intent);
    if (request.intent === "ask" && !request.question) {
      setResponse("");
      return;
    }
    run(request.intent, request.question, request.place);
    return () => abort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.nonce, cca2, city?.name]);

  const onAction = useCallback(
    (e: ActionEvent) => {
      if (e.type === "FlyTo") {
        const { lat, lon } = e.params as { lat: number; lon: number };
        bridge.flyTo(lat, lon, 80);
        return;
      }
      if (e.type === "continue_conversation") {
        const ctx = (e.params as { context?: { game?: string } }).context;
        run(ctx?.game === "survive" ? "continue" : "ask", `${e.humanFriendlyMessage}${ctx ? ` ${JSON.stringify(ctx)}` : ""}`);
      }
      if (e.type === "open_url") window.open(String((e.params as { url: string }).url), "_blank", "noopener");
    },
    [run],
  );

  const meta = intent === "detail" ? { key: "detail", icon: "tied-scroll", label: "Story" } : (INTENTS.find((i) => i.key === intent) ?? INTENTS[0]);
  const stripes = theme.palette.flag ?? [theme.palette.accent, theme.palette.accent2];

  return (
    <section className="journal" aria-label={`${meta.label}`} key={`${cca2}`}>
      <header className="journal__head">
        <span className="journal__band" style={{ background: `linear-gradient(90deg, ${stripes.map((c, i) => `${c} ${(i / stripes.length) * 100}% ${((i + 1) / stripes.length) * 100}%`).join(", ")})` }} />
        <span className="journal__glyph">
          <Glyph name={meta.icon} size="60%" />
        </span>
        <span className="journal__where" style={{ fontFamily: fontStack(theme.displayFont) }}>
          <Flag cc={cca2} /> {city?.name ?? theme.endonym}
        </span>
        <button className="journal__close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className="journal__page" ref={scroller} aria-busy={streaming}>
        {streaming && !response && (
          <div className="journal__loading" aria-label="Loading">
            <Glyph name={meta.icon} size="2.4rem" />
          </div>
        )}
        {response && (
          <Safe resetKey={response.length > 0 ? request.nonce : 0} fallback={<p className="muted">This page tore. Try again.</p>}>
            <Renderer response={response} library={library} isStreaming={streaming} onAction={onAction} />
          </Safe>
        )}
      </div>
      <form
        className="journal__ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!question.trim()) return;
          bridge.sfx("click");
          setIntent("ask");
          run("ask", question.trim());
          setQuestion("");
        }}
      >
        <Glyph name="sparkles" size="1.1rem" />
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask…" aria-label="Ask anything" />
      </form>
    </section>
  );
}
