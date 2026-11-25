import {
  SiteDocument,
  type SceneId,
  type Section,
  type SiteDocument as SiteDoc,
  type TemplateId,
  type ThemeId,
  type WeddingEvent,
} from "@vowverse/contracts";
import { getScene, type SceneMeta } from "@vowverse/scenes";
import { getTheme, toCssVars, type ThemeTokens } from "@vowverse/themes";

export type ParseResult =
  | { ok: true; doc: SiteDoc }
  | { ok: false; errors: { path: string; message: string }[] };

export interface TemplateDefinition {
  id: TemplateId;
  name: string;
  tagline: string;
  layout: "centered" | "editorial" | "courtyard";
  defaultTheme: ThemeId;
  defaultScene: SceneId;
}

export const templates: Record<TemplateId, TemplateDefinition> = {
  "royal-heritage": {
    id: "royal-heritage",
    name: "Royal Heritage",
    tagline: "Centered ceremonial framing with Devanagari invocation and grand crest",
    layout: "centered",
    defaultTheme: "traditional-indian",
    defaultScene: "diya-mandap",
  },
  "editorial-modern": {
    id: "editorial-modern",
    name: "Editorial Modern",
    tagline: "Asymmetric magazine composition with split hero and structured schedule grid",
    layout: "editorial",
    defaultTheme: "modern-minimal",
    defaultScene: "lotus-pavilion",
  },
  "festive-courtyard": {
    id: "festive-courtyard",
    name: "Festive Courtyard",
    tagline: "Arched palace silhouette with celebratory itinerary cards and warm accents",
    layout: "courtyard",
    defaultTheme: "royal-jaipur",
    defaultScene: "marigold-arch",
  },
};

export const TEMPLATE_LIST: readonly TemplateDefinition[] = [
  templates["royal-heritage"],
  templates["editorial-modern"],
  templates["festive-courtyard"],
];

export function getTemplate(id: string | undefined): TemplateDefinition {
  if (id && id in templates) {
    return templates[id as TemplateId] ?? templates["royal-heritage"];
  }
  return templates["royal-heritage"];
}

/** Validate untrusted JSON (editor drafts, imports) into a SiteDocument. */
export function parseSiteDocument(input: unknown): ParseResult {
  const r = SiteDocument.safeParse(input);
  if (r.success) return { ok: true, doc: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    })),
  };
}

/** Events sorted chronologically — used by the events section and calendar export. */
export function sortedEvents(doc: SiteDoc): WeddingEvent[] {
  return [...doc.events].sort(
    (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );
}

export type ResolvedSection =
  | {
      kind: "opening";
      invocation: string;
      subtitle?: string;
      scene: SceneMeta;
    }
  | {
      kind: "couple";
      heading: string;
      story?: string;
    }
  | {
      kind: "events";
      heading: string;
      note?: string;
      events: WeddingEvent[];
    };

export interface CompiledSite {
  doc: SiteDoc;
  template: TemplateDefinition;
  theme: ThemeTokens;
  cssVars: Record<string, string>;
  scene: SceneMeta;
  sections: ResolvedSection[];
}

function resolveSection(
  section: Section,
  doc: SiteDoc,
  scene: SceneMeta,
): ResolvedSection {
  switch (section.kind) {
    case "opening":
      return {
        kind: "opening",
        invocation: section.invocation,
        subtitle: section.subtitle,
        scene,
      };
    case "couple":
      return {
        kind: "couple",
        heading: section.heading?.trim() || "The Couple",
        story: section.story,
      };
    case "events":
      return {
        kind: "events",
        heading: section.heading?.trim() || "Celebrations",
        note: section.note,
        events: sortedEvents(doc),
      };
  }
}

/**
 * Compile a validated SiteDocument into an ordered render plan combining
 * template metadata, theme tokens/CSS variables, 3D scene metadata, and sections.
 */
export function compileSiteDocument(doc: SiteDoc): CompiledSite {
  const template = getTemplate(doc.template);
  const theme = getTheme(doc.theme);
  const scene = getScene(doc.scene ?? template.defaultScene);
  const sections = doc.sections.map((s) => resolveSection(s, doc, scene));

  return {
    doc,
    template,
    theme,
    cssVars: toCssVars(theme),
    scene,
    sections,
  };
}
