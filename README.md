# theworlder

**An atlas that listens.** A hand-inked 3D planet you can turn, unroll into a flat map and descend into. Land anywhere and the world takes on that country's culture: its flag colours, its script and typeface, its national animal, bird, flower and landmark, falling petals or sand, and a soundtrack in its own scale. Then the hotbar opens a floating journal where OpenUI builds the right screen for what you want to do there.

Built for [Burn the Chat](https://www.burnthechat.com/) (Application track) with [OpenUI](https://www.openui.com/).

Live at [https://theworlder.grabby.lol](https://theworlder.grabby.lol)

## Run it

```sh
npm install
cp .env.example .env   # add an LLM key for the full generative journal
npm run dev            # http://localhost:4321
```

Without `LLM_API_KEY` the journal runs in offline mode: real places from Wikipedia, laid out with a deterministic OpenUI Lang template.

Any OpenAI-compatible endpoint works. Defaults: Groq + `openai/gpt-oss-120b`.

## Deploy

- **Pxxl / any Node host:** `npm run build`, then `npm start` (Astro Node adapter, standalone). Set the env vars on the host.
- **Netlify:** builds automatically switch to the Netlify adapter (Netlify sets `NETLIFY=true`). Locally you never touch Netlify's edge runtime.

## How to play

| Action | How |
| --- | --- |
| Turn / pan | drag, or swipe with two fingers on a trackpad (globe or flat); two fingers on a touchscreen |
| Descend / climb | mouse wheel or trackpad pinch (zooms toward the cursor), touch pinch, or drag the altimeter on the right |
| Land in a country | tap it, tap its flag badge, or press `/` to search |
| Explore a spot | when close to the ground, tap any point: the journal opens on the nearest town |
| Hotbar | `1` places · `2` food · `3` phrases · `4` survive a day · `5` three days · `6` ask |
| Globe ↔ flat | `F` |
| Sound | `M` (starts on your first touch) |
| Close / back | `Esc` |
| Passport | every landing earns a stamp; the survive-a-day game fills your savvy bar |

## What's generated, and when

**Ahead of time (consistent), for all 236 countries and territories:** `node scripts/build-ambience.mjs`
- palette extracted from the real flag colours (`flag-icons`)
- endonym in the country's own script + a display typeface chosen for its culture (loaded only on arrival)
- national animal, bird, plant and landmark in their true colours (`scripts/national-symbols.mjs`)
- particles (sakura, maple, costus, marigold, petals, leaves, sand, snow) and a soundtrack family; each country gets its own key and tempo

**Live (for feel):** the journal screens, the survive-a-day story and answers to your questions, streamed as OpenUI Lang from the model and grounded in Wikipedia, geo and weather data.

## Assets

The globe is the only 3D element: one shader mesh that morphs between sphere and map, with relief from NASA elevation data and hairline coastlines drawn as line geometry.

Everything else is SVG:
- landmark silhouettes modelled in Blender, rendered flat and traced to SVG paths (`scripts/silhouettes/`, `scripts/trace-silhouettes.py`): torii, Taj Mahal, CN Tower, Zuma Rock, Eiffel Tower, Sydney Opera House, Burj Khalifa, Christ the Redeemer, Statue of Liberty
- animals, birds and plants from game-icons, coloured as the real creatures are
- 25,567 cities split per country and loaded only when you descend

```sh
npm run assets   # rebuild textures, ambience, traced silhouettes and city files
```

## Credits

- Elevation and water masks: NASA Blue Marble derived maps via [three-globe](https://github.com/vasturiano/three-globe) examples (MIT).
- Borders: [Natural Earth](https://www.naturalearthdata.com/) via [world-atlas](https://github.com/topojson/world-atlas).
- Flags: [flag-icons](https://github.com/lipis/flag-icons) (MIT).
- Cities: GeoNames via [all-the-cities](https://github.com/zeke/all-the-cities) (CC BY 4.0).
- Silhouettes: [game-icons.net](https://game-icons.net) by Lorc, Delapouite and contributors (CC BY 3.0).
- Place summaries and photos: Wikipedia. Weather: [Open-Meteo](https://open-meteo.com).
- Fonts: Google Fonts via Fontsource (OFL).
- Architecture scaffold: [frontend-setup](https://www.npmjs.com/package/frontend-setup).


## AI, backup AI and live data

| Variable | What it does |
| --- | --- |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | The main AI (Groq by default). |
| `LLM_MODELS` | Optional. The models to rotate through, in order. |
| `NEBIUS_API_KEY`, `NEBIUS_MODELS` | Optional backup AI on Nebius Token Factory. |
| `MONID_API_KEY` | Optional live data through Monid: real upcoming events (Google Events), real hotels and restaurants with photos (Google Maps) and YouTube videos in the postcards. |

**Model switching.** Groq limits tokens per minute for each model. Each screen tries `gpt-oss-120b`, then `llama-3.3-70b-versatile`, `gpt-oss-20b`, `qwen3.8-27b` and `llama-3.1-8b-instant`, then Nebius. A model that answers 429 rests for the time Groq gives in `retry-after`. Postcard captions use the small models first, so they don't eat into the conversation's limit. If every model is resting, the screen is built from open data and says so at the top.

**Diagnostics.** `/api/health` shows which keys the server sees and which models are resting. `/api/health?probe=1` times every data source from where the app is hosted. `/api/health?probe=models` also sends one tiny request to each model and shows its remaining tokens per minute. Every `/api/explore` response carries `X-Theworlder-Mode` (`live`, `fallback` or `offline`), `X-Theworlder-Model` and `X-Theworlder-Tried`.

**Netlify.** Functions stop after about 10 seconds. The postcards route gives each source a share of an 8.5-second budget and drops a slow source rather than fail the whole deck. Captions only use the time that is left.
