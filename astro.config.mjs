// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import node from "@astrojs/node";
import netlify from "@astrojs/netlify";

// Node adapter everywhere (local dev, Pxxl, any VPS). Netlify's adapter is only used when
// the build runs on Netlify (it sets NETLIFY=true), so local dev never starts Netlify's
// edge-function runtime.
const onNetlify = process.env.NETLIFY === "true" || process.env.DEPLOY_TARGET === "netlify";

export default defineConfig({
  site: "https://theworlder.grabby.lol",
  integrations: [react()],
  adapter: onNetlify ? netlify({ edgeMiddleware: false }) : node({ mode: "standalone" }),
  output: "static",
  devToolbar: { enabled: false },
  vite: { ssr: { noExternal: ["@openuidev/react-lang", "@openuidev/lang-core"] } },
});
