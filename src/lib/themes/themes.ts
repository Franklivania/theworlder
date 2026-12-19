// Every country's ambience is generated ahead of time (scripts/build-ambience.mjs) from its
// flag colours, national symbols, script and region. This module turns that data into a Theme.
import ambienceRaw from "../../data/ambience.json";

export type ParticleKind = "sakura" | "maple" | "costus" | "sand" | "marigold" | "dust" | "snow" | "petal" | "leaf";

export interface Palette {
  paper: string;
  ink: string;
  land: string;
  sea: string;
  accent: string;
  accent2: string;
  glow: string;
  flag?: string[];
}

export interface Being {
  name: string;
  icon: string;
  color: string;
  role: "animal" | "bird" | "support";
}

export type MusicPreset =
  | "atlas" | "japan" | "nigeria" | "canada" | "egypt" | "india" | "eastasia" | "seasia" | "southasia" | "centralasia" | "mena"
  | "westafrica" | "centralafrica" | "eastafrica" | "southafrica" | "europe-west" | "europe-north" | "europe-south" | "europe-east"
  | "americas-north" | "latin" | "caribbean" | "andes" | "oceania" | "polar";

export interface Theme {
  key: string;
  cca2: string | null;
  palette: Palette;
  displayFont: string;
  scriptFont: string | null;
  script: string;
  endonym: string | null;
  greeting: string | null;
  particles: { kind: ParticleKind; colors: string[]; count: number; speed: number; wind: number };
  music: MusicPreset;
  beings: Being[];
  plant: { name: string; icon: string; color: string } | null;
  landmark: { name: string; icon: string } | null;
}

type Raw = {
  endonym: string;
  script: string;
  greeting: string;
  palette: Palette;
  displayFont: string;
  scriptFont: string | null;
  music: MusicPreset;
  particles: { kind: ParticleKind; colors: string[] };
  beings: Being[];
  plant: Theme["plant"];
  landmark: Theme["landmark"];
};
const AMBIENCE = ambienceRaw as unknown as Record<string, Raw>;

export const ATLAS: Theme = {
  key: "atlas",
  cca2: null,
  palette: { paper: "#0b1020", ink: "#ecdfc4", land: "#172036", sea: "#0b1020", accent: "#d6a85a", accent2: "#8fb8c9", glow: "#f4d79b" },
  displayFont: "Fraunces",
  scriptFont: null,
  script: "latn",
  endonym: null,
  greeting: null,
  particles: { kind: "dust", colors: ["#f4d79b", "#ecdfc4", "#8fb8c9"], count: 60, speed: 0.25, wind: 0.05 },
  music: "atlas",
  beings: [],
  plant: null,
  landmark: null,
};

const MOTION: Partial<Record<ParticleKind, { count: number; speed: number; wind: number }>> = {
  sakura: { count: 90, speed: 0.6, wind: 0.35 },
  maple: { count: 45, speed: 0.55, wind: 0.45 },
  costus: { count: 60, speed: 0.45, wind: 0.2 },
  marigold: { count: 70, speed: 0.5, wind: 0.25 },
  sand: { count: 140, speed: 0.3, wind: 0.9 },
  snow: { count: 90, speed: 0.35, wind: 0.15 },
  petal: { count: 60, speed: 0.5, wind: 0.3 },
  leaf: { count: 40, speed: 0.45, wind: 0.35 },
  dust: { count: 50, speed: 0.25, wind: 0.2 },
};

export function themeFor(cca2: string | null | undefined): Theme {
  const a = cca2 ? AMBIENCE[cca2] : undefined;
  if (!cca2 || !a) return ATLAS;
  const m = MOTION[a.particles.kind] ?? MOTION.dust!;
  return {
    key: cca2,
    cca2,
    palette: a.palette,
    displayFont: a.displayFont,
    scriptFont: a.scriptFont,
    script: a.script,
    endonym: a.endonym,
    greeting: a.greeting,
    particles: { kind: a.particles.kind, colors: a.particles.colors, ...m },
    music: a.music,
    beings: a.beings,
    plant: a.plant,
    landmark: a.landmark,
  };
}

export const fontStack = (family: string | null | undefined, fallback = '"Fraunces", Georgia, serif') => (family ? `"${family}", ${fallback}` : fallback);
