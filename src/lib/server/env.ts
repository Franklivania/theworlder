import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// One place that reads configuration. Works the same in `astro dev`, `node dist/server/entry.mjs`
// and on Netlify/Pxxl: it checks the real environment first, then the bundler's copy, then a
// plain .env file in the project folder, so a key placed in .env is never silently ignored.

let dotenv: Record<string, string> | null = null;

function parseDotenv(): Record<string, string> {
  if (dotenv) return dotenv;
  dotenv = {};
  for (const dir of [process.cwd(), join(process.cwd(), "..")]) {
    for (const name of [".env.local", ".env"]) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      try {
        for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
          const line = raw.trim();
          if (!line || line.startsWith("#")) continue;
          const eq = line.indexOf("=");
          if (eq < 1) continue;
          const k = line.slice(0, eq).trim().replace(/^export\s+/, "");
          let v = line.slice(eq + 1).trim();
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
          else v = v.replace(/\s+#.*$/, "");
          if (dotenv[k] === undefined) dotenv[k] = v;
        }
      } catch {}
    }
  }
  return dotenv;
}

const viteEnv: Record<string, string | undefined> = {
  LLM_API_KEY: import.meta.env.LLM_API_KEY,
  LLM_BASE_URL: import.meta.env.LLM_BASE_URL,
  LLM_MODEL: import.meta.env.LLM_MODEL,
};

export function env(key: string): string | undefined {
  const v = process.env[key] || viteEnv[key] || parseDotenv()[key];
  return v && v.trim() ? v.trim() : undefined;
}

export function llmConfig() {
  const key = env("LLM_API_KEY");
  return {
    key,
    base: (env("LLM_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
    model: env("LLM_MODEL") ?? "openai/gpt-oss-120b",
  };
}
