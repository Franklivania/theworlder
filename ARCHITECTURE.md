# Architecture Notes

## Setup profile

- **Framework:** astro
- **Project profile:** interactive-experimental
- **Package manager detected:** npm
- **Profile intent:** A visually expressive experience with careful performance, accessibility, and motion lifecycle handling.

## Framework-specific rules

Prefer .astro components and static rendering first. Import the global stylesheet from the root layout. Add a hydrated island only where interactive browser behavior requires it; do not introduce React solely to host animation.

## Shared conventions

- CSS class names use lowercase BEM-inspired kebab-case: .navbar, .navbar__header, .navbar__header-bottom, .navbar__link--active.
- Component filenames use kebab-case (for example, navbar.tsx); React component exports remain PascalCase. Hook names use camelCase (for example, useScrollProgress).
- Use shared generic utilities only when they are genuinely reusable across the application.
- Keep primitive tokens, semantic tokens, and component tokens separate. Component tokens are introduced when a component has meaningful variants or repeated design requirements.
- Responsive typography is fluid-first using clamp(); use explicit breakpoints where composition actually changes. Derive breakpoints from content/layout rather than device labels alone.
- Use local font assets when supplied, optimize the required weights, and avoid downloading fonts unless requested.
- Themes are added only when requested or required by the product.
- Prefer framework-native data loading where it fits. Use Zustand for shared client state and TanStack Query for server state only when the use case justifies them. Avoid duplicating server state in multiple stores.
- Keep feature-based directories optional. Start with the smallest useful structure and add domain boundaries when complexity warrants them.

## Styling foundation

The token foundation is in src/styles/tokens.css, with reset and typography rules separated by responsibility. Import src/styles/global.css from the framework's existing global CSS entry. Do not overwrite an existing app entry merely to attach the stylesheet.

## theworlder decisions

- **One React island.** `src/components/world.tsx` (client:only) orchestrates the planet, ambience, audio and the OpenUI journal. `index.astro` is a static shell.
- **Only the globe is 3D.** `src/lib/globe/globe-engine.ts`: one shader mesh morphing sphere ↔ map, relief from `public/textures/terrain.png`, country picking from `ids.png`, coastlines/borders as `LineSegments` from `public/geo/*.json` so they stay hairline at any zoom. Everything else is SVG.
- **Ambience is data.** `scripts/build-ambience.mjs` writes `src/data/ambience.json` for every country (flag palette, endonym, script, fonts, symbols, particles, music family). `src/lib/themes/themes.ts` turns it into a Theme; `fonts.ts` loads a typeface only on arrival.
- **Resilience.** `Safe` error boundaries wrap the arrival, scenes and journal; audio, particles and the burn overlay fail silently; WebGL context loss shows a calm fallback instead of a crash. Local dev runs on the Node adapter only.
- **Motion.** CSS for UI (reduced motion respected); the planet, burn transition and particles run their own rAF loops with explicit cleanup. GSAP not needed.
- **Generative UI.** `src/components/explorer/library.tsx` (OpenUI library) + `src/pages/api/explore.ts` (grounded context, prompt from the library, streamed OpenUI Lang).

## Motion

Motion foundation (CSS/native here; GSAP was the setup default) for coordinated timelines, scroll-driven animation, and text animation; keep simple state transitions in CSS. Prefer useGSAP in React integrations and explicitly scope cleanup. For Astro, decide between plain scripts and an existing island instead of hydrating a framework solely for animation. Use the data-motion-* attributes as stable hooks and respect reduced-motion preferences.

## API layer

One on-demand route, `POST /api/explore` (`prerender = false`), served by the Node adapter, or the Netlify adapter when building on Netlify. Server helpers live in `src/lib/server/`.

## Configuration

The machine-readable defaults are in frontend-architecture.config.json. Explicit project decisions and existing sound conventions take precedence over these defaults. Update that configuration and this document when material choices change.

## Dependency installation

GSAP is not installed; see "theworlder decisions".

## Privacy and network behavior

This setup does not enable telemetry or upload project files. Framework detection uses limited local metadata. Catalog synchronization, if configured, is read-only and downloads JSON data only.
