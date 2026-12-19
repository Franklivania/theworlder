// A thin bridge so generated OpenUI components can reach the planet and the soundscape
// without prop-drilling through the renderer.
type Fly = (lat: number, lon: number, altKm?: number) => void;
type Sfx = (kind: "hover" | "click" | "select" | "open") => void;

export const bridge: { flyTo: Fly; sfx: Sfx; addScore: (n: number) => void } = {
  flyTo: () => {},
  sfx: () => {},
  addScore: () => {},
};
