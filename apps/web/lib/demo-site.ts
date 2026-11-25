import {
  SceneId,
  TemplateId,
  ThemeId,
  type SiteDocument,
} from "@vowverse/contracts";

// Demo payload for /demo. Supports template/theme query overrides for exploring
// all P2 templates, themes, and 3D scenes without touching the API.
export const demoSite: SiteDocument = {
  schemaVersion: 1,
  slug: "demo",
  template: "royal-heritage",
  theme: "traditional-indian",
  scene: "diya-mandap",
  locale: "en",
  bride: { firstName: "Ananya", parents: "D/o Mr. & Mrs. Sharma" },
  groom: { firstName: "Rohan", parents: "S/o Mr. & Mrs. Verma" },
  hashtag: "#AnRoForever",
  events: [
    {
      id: "sangeet",
      name: "Sangeet",
      startsAt: "2027-02-12T19:00:00+05:30",
      venue: "The Leela Palace, Udaipur",
      dressCode: "Indo-Western Glam",
    },
    {
      id: "haldi",
      name: "Haldi",
      startsAt: "2027-02-13T10:00:00+05:30",
      venue: "Poolside Lawns, The Leela Palace",
      dressCode: "Shades of Marigold & Yellow",
    },
    {
      id: "wedding",
      name: "Wedding & Pheras",
      startsAt: "2027-02-13T19:30:00+05:30",
      venue: "Lakeview Mandap, The Leela Palace",
      dressCode: "Traditional Royal Festive",
    },
  ],
  sections: [
    {
      kind: "opening",
      invocation: "॥ श्री गणेशाय नमः ॥",
      subtitle: "Together with their families, request the honour of your presence",
    },
    {
      kind: "couple",
      heading: "The Couple",
      story:
        "From rainy monsoon coffees in Mumbai to sunset walks by Lake Pichola — two families, one joyful chapter, and we cannot wait to celebrate it with you.",
    },
    {
      kind: "events",
      heading: "Celebrations",
      note: "All timings are in Indian Standard Time (IST).",
    },
  ],
};

export function getSiteBySlug(
  slug: string,
  overrides?: { template?: string; theme?: string; scene?: string },
): SiteDocument | null {
  if (slug !== "demo") return null;

  const templateParsed = TemplateId.safeParse(overrides?.template);
  const themeParsed = ThemeId.safeParse(overrides?.theme);
  const sceneParsed = SceneId.safeParse(overrides?.scene);

  return {
    ...demoSite,
    template: templateParsed.success ? templateParsed.data : demoSite.template,
    theme: themeParsed.success ? themeParsed.data : demoSite.theme,
    scene: sceneParsed.success ? sceneParsed.data : undefined,
  };
}
