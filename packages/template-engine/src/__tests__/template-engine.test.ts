import test from "node:test";
import assert from "node:assert/strict";
import {
  TEMPLATE_LIST,
  compileSiteDocument,
  parseSiteDocument,
  sortedEvents,
} from "../index";
import { THEME_LIST, getTheme, toCssVars } from "@vowverse/themes";
import { SCENE_LIST } from "@vowverse/scenes";

function sampleDoc(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    slug: "ananya-weds-rohan",
    theme: "traditional-indian",
    locale: "en",
    bride: { firstName: "Ananya", parents: "D/o Mr. & Mrs. Sharma" },
    groom: { firstName: "Rohan", parents: "S/o Mr. & Mrs. Verma" },
    hashtag: "#AnRoForever",
    events: [
      {
        id: "wedding",
        name: "Wedding",
        startsAt: "2027-02-13T19:30:00+05:30",
        venue: "Lakeview Mandap, Udaipur",
      },
      {
        id: "sangeet",
        name: "Sangeet",
        startsAt: "2027-02-12T19:00:00+05:30",
        venue: "The Leela Palace, Udaipur",
      },
    ],
    sections: [
      { kind: "opening" },
      { kind: "couple", story: "Two families, one story." },
      { kind: "events" },
    ],
    ...overrides,
  };
}

test("catalogue ships at least 2 templates, 3 themes, and 3 scenes", () => {
  assert.ok(TEMPLATE_LIST.length >= 2);
  assert.ok(THEME_LIST.length >= 3);
  assert.ok(SCENE_LIST.length >= 3);
});

test("parseSiteDocument defaults template to royal-heritage for backward compatibility", () => {
  const parsed = parseSiteDocument(sampleDoc());
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.doc.template, "royal-heritage");
  assert.equal(parsed.doc.theme, "traditional-indian");
});

test("parseSiteDocument rejects unsafe javascript: URLs in event mapUrl", () => {
  const parsed = parseSiteDocument(
    sampleDoc({
      events: [
        {
          id: "wedding",
          name: "Wedding",
          startsAt: "2027-02-13T19:30:00+05:30",
          venue: "Udaipur",
          mapUrl: "javascript:alert(1)",
        },
      ],
    }),
  );
  assert.equal(parsed.ok, false);
});

test("compileSiteDocument resolves template, theme CSS vars, default scene, and sorted events", () => {
  const parsed = parseSiteDocument(
    sampleDoc({
      template: "editorial-modern",
      theme: "royal-jaipur",
    }),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const compiled = compileSiteDocument(parsed.doc);
  assert.equal(compiled.template.id, "editorial-modern");
  assert.equal(compiled.template.layout, "editorial");
  assert.equal(compiled.theme.id, "royal-jaipur");
  assert.equal(compiled.scene.id, "lotus-pavilion");
  assert.equal(compiled.cssVars["--c-bg"], getTheme("royal-jaipur").colors.bg);
  assert.ok(compiled.cssVars["--c-surface-alt"]);
  assert.equal(compiled.sections.length, 3);

  const eventsSection = compiled.sections.find((s) => s.kind === "events");
  if (!eventsSection || eventsSection.kind !== "events") {
    assert.fail("Expected events section");
  }
  assert.deepEqual(
    eventsSection.events.map((e) => e.id),
    ["sangeet", "wedding"],
  );
  assert.deepEqual(
    sortedEvents(parsed.doc).map((e) => e.id),
    ["sangeet", "wedding"],
  );
});

test("all themes generate complete CSS custom property maps", () => {
  for (const theme of THEME_LIST) {
    const vars = toCssVars(theme);
    assert.ok(vars["--c-bg"]);
    assert.ok(vars["--c-surface"]);
    assert.ok(vars["--c-ink"]);
    assert.ok(vars["--c-gold"]);
    assert.ok(vars["--f-display"]);
  }
});
