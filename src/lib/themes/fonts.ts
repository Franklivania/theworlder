// Each country's typeface is fetched only when you arrive there.
const LOADERS: Record<string, () => Promise<unknown>> = {
  "Yuji Syuku": () => import("@fontsource/yuji-syuku/400"),
  "Ma Shan Zheng": () => import("@fontsource/ma-shan-zheng/400"),
  "Gowun Batang": () => import("@fontsource/gowun-batang/700"),
  "Aref Ruqaa": () => import("@fontsource/aref-ruqaa/700"),
  Lalezar: () => import("@fontsource/lalezar/400"),
  "Frank Ruhl Libre": () => import("@fontsource/frank-ruhl-libre/700"),
  "Rozha One": () => import("@fontsource/rozha-one/400"),
  "Tiro Bangla": () => import("@fontsource/tiro-bangla/400"),
  "Noto Serif Tamil": () => import("@fontsource/noto-serif-tamil/600"),
  Chonburi: () => import("@fontsource/chonburi/400"),
  "Ruslan Display": () => import("@fontsource/ruslan-display/400"),
  "GFS Didot": () => import("@fontsource/gfs-didot/400"),
  "Noto Serif Georgian": () => import("@fontsource/noto-serif-georgian/600"),
  "Noto Serif Armenian": () => import("@fontsource/noto-serif-armenian/600"),
  "Noto Serif Ethiopic": () => import("@fontsource/noto-serif-ethiopic/600"),
  Moul: () => import("@fontsource/moul/400"),
  "Noto Serif Lao": () => import("@fontsource/noto-serif-lao/600"),
  Padauk: () => import("@fontsource/padauk/700"),
  "Noto Serif Sinhala": () => import("@fontsource/noto-serif-sinhala/600"),
  Fraunces: () => import("@fontsource/fraunces/600"),
  "Playfair Display": () => import("@fontsource/playfair-display/700"),
  "DM Serif Display": () => import("@fontsource/dm-serif-display/400"),
  "Abril Fatface": () => import("@fontsource/abril-fatface/400"),
  "Bebas Neue": () => import("@fontsource/bebas-neue/400"),
  Righteous: () => import("@fontsource/righteous/400"),
  Lobster: () => import("@fontsource/lobster/400"),
  Pacifico: () => import("@fontsource/pacifico/400"),
  Bungee: () => import("@fontsource/bungee/400"),
  Fredoka: () => import("@fontsource/fredoka/600"),
  Unbounded: () => import("@fontsource/unbounded/700"),
  Syne: () => import("@fontsource/syne/700"),
  "Yeseva One": () => import("@fontsource/yeseva-one/400"),
  Ultra: () => import("@fontsource/ultra/400"),
  "Alfa Slab One": () => import("@fontsource/alfa-slab-one/400"),
  "Josefin Sans": () => import("@fontsource/josefin-sans/600"),
  "Poiret One": () => import("@fontsource/poiret-one/400"),
  "Berkshire Swash": () => import("@fontsource/berkshire-swash/400"),
  "Amatic SC": () => import("@fontsource/amatic-sc/700"),
  "Big Shoulders Display": () => import("@fontsource/big-shoulders-display/800"),
  "Uncial Antiqua": () => import("@fontsource/uncial-antiqua/400"),
  "Young Serif": () => import("@fontsource/young-serif/400"),
  "Reem Kufi": () => import("@fontsource/reem-kufi/700"),
  Cinzel: () => import("@fontsource/cinzel/600"),
  Marcellus: () => import("@fontsource/marcellus/400"),
};

const loaded = new Map<string, Promise<void>>();

/** Loads a family (never throws) and resolves once it can render `sample`. */
export function loadFont(family: string | null | undefined, sample = "Aa"): Promise<void> {
  if (!family || !LOADERS[family]) return Promise.resolve();
  const key = `${family}|${sample}`;
  if (!loaded.has(key)) {
    loaded.set(
      key,
      LOADERS[family]()
        .then(() => document.fonts.load(`1em "${family}"`, sample))
        .then(() => undefined)
        .catch(() => undefined),
    );
  }
  return loaded.get(key)!;
}
