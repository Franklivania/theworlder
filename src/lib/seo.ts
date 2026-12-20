export const SITE = {
  url: "https://theworlder.grabby.lol",
  name: "theworlder",
  title: "theworlder · an atlas that listens",
  shortDescription:
    "An interactive 3D planet that changes its colour, music, script and stories for every country.",
  description:
    "theworlder is an interactive 3D world atlas that transforms its palette, ambient music, native script, postcards, and generative cultural journal for every country you explore. Built by Chibuzo Franklin Odigbo (Franklivania) with Astro, Three.js, and OpenUI.",
  keywords: [
    "theworlder",
    "interactive 3D globe",
    "3D world atlas",
    "interactive world map",
    "world culture explorer",
    "ambient world music",
    "country postcards",
    "generative travel journal",
    "OpenUI",
    "Three.js globe",
    "WebGL planet",
    "Chibuzo Franklin Odigbo",
    "Franklivania",
  ],
  locale: "en_US",
  themeColor: "#0b1020",
  ogImage: {
    url: "https://theworlder.grabby.lol/og-image.png",
    width: 1200,
    height: 630,
    type: "image/png",
    alt: "theworlder — an interactive 3D atlas that shifts its colour, music, script and stories for every country, built by Chibuzo Franklin Odigbo (@Franklivania)",
  },
  repository: "https://github.com/Franklivania/theworlder",
} as const;

export const AUTHOR = {
  name: "Chibuzo Franklin Odigbo",
  alternateName: "Franklivania",
  handle: "@Franklivania",
  website: "https://chibuzo.com.ng/",
  email: "cfaodigbo@gmail.com",
  location: "Nsukka, Enugu State, Nigeria",
  bio: "Building working software",
  socials: [
    { label: "Website", url: "https://chibuzo.com.ng/" },
    { label: "GitHub", url: "https://github.com/Franklivania" },
    { label: "X", url: "https://x.com/Franklivania" },
    { label: "LinkedIn", url: "https://www.linkedin.com/in/franklin-odigbo/" },
    { label: "Instagram", url: "https://www.instagram.com/franklivania/" },
    { label: "Bluesky", url: "https://bsky.app/profile/franklivania.bsky.social" },
    { label: "Buy Me a Coffee", url: "https://buymeacoffee.com/franklivania" },
    // { label: "Fiverr", url: "https://www.fiverr.com/chibuzo_odigbo" },
  ],
} as const;

export function buildJsonLd() {
  const personId = `${AUTHOR.website}#person`;
  const websiteId = `${SITE.url}/#website`;
  const appId = `${SITE.url}/#app`;
  const sameAs = AUTHOR.socials
    .map((s) => s.url)
    .filter((u) => u !== AUTHOR.website);

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Person",
        "@id": personId,
        name: AUTHOR.name,
        alternateName: AUTHOR.alternateName,
        url: AUTHOR.website,
        description: AUTHOR.bio,
        sameAs,
      },
      {
        "@type": "WebSite",
        "@id": websiteId,
        url: `${SITE.url}/`,
        name: SITE.name,
        alternateName: SITE.title,
        description: SITE.description,
        inLanguage: "en",
        author: { "@id": personId },
        creator: { "@id": personId },
        publisher: { "@id": personId },
      },
      {
        "@type": "WebApplication",
        "@id": appId,
        name: SITE.name,
        alternateName: SITE.title,
        url: `${SITE.url}/`,
        description: SITE.description,
        applicationCategory: "EducationalApplication",
        applicationSubCategory: "Interactive 3D World Atlas",
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript; WebGL recommended with 2D map fallback.",
        isAccessibleForFree: true,
        inLanguage: "en",
        image: {
          "@type": "ImageObject",
          url: SITE.ogImage.url,
          width: SITE.ogImage.width,
          height: SITE.ogImage.height,
        },
        screenshot: SITE.ogImage.url,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        featureList: [
          "Interactive 3D WebGL globe that morphs smoothly into a flat map",
          "Country-specific colour palettes, native scripts, and typography",
          "Procedural ambient music tailored to each region",
          "Interactive city and state postcard decks",
          "Generative cultural journal powered by OpenUI",
          "Travel passport with collectible country stamps",
        ],
        author: { "@id": personId },
        creator: { "@id": personId },
        publisher: { "@id": personId },
        isPartOf: { "@id": websiteId },
        sameAs: [SITE.repository],
      },
    ],
  };
}
