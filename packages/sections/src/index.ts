import type { Section, SectionKind } from "@vowverse/contracts";

export interface SectionDefinition {
  kind: SectionKind;
  label: string;
  description: string;
  required: boolean;
}

export const SECTION_ORDER: readonly SectionKind[] = [
  "opening",
  "couple",
  "events",
];

export const SECTION_DEFINITIONS: Record<SectionKind, SectionDefinition> = {
  opening: {
    kind: "opening",
    label: "Opening & 3D Centerpiece",
    description: "Invocation, couple monogram/names, wedding hashtag, and interactive hero scene.",
    required: true,
  },
  couple: {
    kind: "couple",
    label: "The Couple & Story",
    description: "Bride and groom introductions, family blessings, and your story.",
    required: false,
  },
  events: {
    kind: "events",
    label: "Celebrations Schedule",
    description: "Chronological itinerary with IST dates, venues, map links, and dress codes.",
    required: false,
  },
};

export function createDefaultSection(kind: SectionKind): Section {
  switch (kind) {
    case "opening":
      return { kind: "opening", invocation: "॥ श्री गणेशाय नमः ॥" };
    case "couple":
      return { kind: "couple", heading: "The Couple", story: "" };
    case "events":
      return { kind: "events", heading: "Celebrations" };
  }
}
