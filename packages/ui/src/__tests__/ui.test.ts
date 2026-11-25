import test from "node:test";
import assert from "node:assert/strict";
import { getTheme } from "@vowverse/themes";
import {
  buildThemeSurfaceProps,
  buttonClassName,
  statusBadgeClassName,
  uiClassNames,
} from "../helpers";

test("uiClassNames filters falsy tokens cleanly", () => {
  assert.equal(uiClassNames("a", false, null, undefined, "b"), "a b");
});

test("buttonClassName resolves variants and sizes", () => {
  assert.equal(buttonClassName("primary", "md"), "btn");
  assert.equal(buttonClassName("ghost", "sm"), "btn btn-ghost btn-sm");
  assert.equal(buttonClassName("danger", "xs", "extra"), "btn btn-danger btn-xs extra");
  assert.equal(buttonClassName("link", "sm"), "link-btn");
});

test("statusBadgeClassName maps live vs draft/preview tones", () => {
  assert.equal(statusBadgeClassName("live"), "status-tag status-live");
  assert.equal(statusBadgeClassName("draft"), "status-tag status-draft");
  assert.equal(statusBadgeClassName("preview"), "status-tag status-draft");
});

test("buildThemeSurfaceProps binds CSS variables and theme/template data attributes", () => {
  const theme = getTheme("modern-minimal");
  const surface = buildThemeSurfaceProps(theme, "editorial-modern");
  assert.equal(surface["data-theme"], "modern-minimal");
  assert.equal(surface["data-mode"], "light");
  assert.equal(surface["data-template"], "editorial-modern");
  assert.equal(surface.style["--c-bg"], theme.colors.bg);
  assert.equal(surface.style["--c-gold"], theme.colors.gold);
});
