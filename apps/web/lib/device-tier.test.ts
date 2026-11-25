import test from "node:test";
import assert from "node:assert/strict";
import { classifyDeviceTier, getSceneRenderProfile } from "./device-tier";

test("classifyDeviceTier respects prefers-reduced-motion and Save-Data", () => {
  assert.equal(
    classifyDeviceTier({
      reducedMotion: true,
      saveData: false,
      webgl2: true,
      renderer: "Apple M3 GPU",
      cores: 12,
      deviceMemoryGb: 16,
    }),
    "low",
  );
  assert.equal(
    classifyDeviceTier({
      reducedMotion: false,
      saveData: true,
      webgl2: true,
      renderer: "Apple M3 GPU",
      cores: 12,
      deviceMemoryGb: 16,
    }),
    "low",
  );
});

test("classifyDeviceTier falls back to low on software WebGL renderers", () => {
  assert.equal(
    classifyDeviceTier({
      reducedMotion: false,
      saveData: false,
      webgl2: true,
      renderer: "Google SwiftShader",
      cores: 8,
      deviceMemoryGb: 8,
    }),
    "low",
  );
});

test("classifyDeviceTier distinguishes low, mid, and high hardware tiers", () => {
  assert.equal(
    classifyDeviceTier({
      reducedMotion: false,
      saveData: false,
      webgl2: false,
      cores: 8,
      deviceMemoryGb: 8,
    }),
    "low",
  );
  assert.equal(
    classifyDeviceTier({
      reducedMotion: false,
      saveData: false,
      webgl2: true,
      renderer: "Adreno 618",
      cores: 4,
      deviceMemoryGb: 4,
    }),
    "mid",
  );
  assert.equal(
    classifyDeviceTier({
      reducedMotion: false,
      saveData: false,
      webgl2: true,
      renderer: "ANGLE (Apple, Apple M2, OpenGL 4.1)",
      cores: 8,
      deviceMemoryGb: 8,
    }),
    "high",
  );
});

test("getSceneRenderProfile enables 3D and GLB streaming only on high-tier GPUs", () => {
  const low = getSceneRenderProfile("low");
  assert.equal(low.enable3d, false);
  assert.equal(low.enableGlb, false);

  const mid = getSceneRenderProfile("mid");
  assert.equal(mid.enable3d, false);
  assert.equal(mid.enableGlb, false);

  const high = getSceneRenderProfile("high");
  assert.equal(high.enable3d, true);
  assert.equal(high.enableGlb, true);
  assert.equal(high.antialias, true);
  assert.ok(high.dpr[1] <= 2);
});
