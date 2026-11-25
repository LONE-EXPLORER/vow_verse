import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_DECODER_CONFIG,
  SCENE_LIST,
  getScene,
  resolveDecoderConfig,
  resolveSceneModelUrl,
  validateSceneAssetBudget,
} from "../index";

const here = path.dirname(fileURLToPath(import.meta.url));
const webPublicDir = path.resolve(here, "../../../../apps/web/public");

test("all scenes ship valid binary GLB 2.0 assets within the §7 byte budget", () => {
  assert.ok(SCENE_LIST.length >= 3);

  for (const scene of SCENE_LIST) {
    assert.ok(scene.modelUrl.startsWith("/models/"), `${scene.id} modelUrl`);
    assert.equal(scene.compression.textures, "ktx2");
    assert.ok(
      scene.compression.mesh === "draco" ||
        scene.compression.mesh === "meshopt",
    );

    const diskPath = path.join(webPublicDir, scene.modelUrl.replace(/^\/+/, ""));
    assert.ok(fs.existsSync(diskPath), `Missing GLB asset at ${diskPath}`);

    const buf = fs.readFileSync(diskPath);
    const budget = validateSceneAssetBudget(scene.id, buf.byteLength);
    assert.equal(
      budget.ok,
      true,
      `${scene.id} (${buf.byteLength} B) exceeded budget (${scene.budgetBytes} B)`,
    );
    assert.ok(budget.utilizationRatio > 0 && budget.utilizationRatio <= 1);

    // glTF 2.0 binary header: magic "glTF" (0x46546C67), version 2, total length
    assert.equal(buf.toString("ascii", 0, 4), "glTF");
    assert.equal(buf.readUInt32LE(4), 2);
    assert.equal(buf.readUInt32LE(8), buf.byteLength);

    // First chunk must be JSON (0x4E4F534A) with meshes and materials
    const jsonChunkLength = buf.readUInt32LE(12);
    assert.equal(buf.toString("ascii", 16, 20), "JSON");
    const jsonPayload = JSON.parse(
      buf.toString("utf8", 20, 20 + jsonChunkLength).trim(),
    ) as {
      asset?: { version?: string };
      meshes?: unknown[];
      materials?: unknown[];
    };
    assert.equal(jsonPayload.asset?.version, "2.0");
    assert.ok((jsonPayload.meshes?.length ?? 0) >= 3, `${scene.id} should be multi-part`);
    assert.ok((jsonPayload.materials?.length ?? 0) >= 2, `${scene.id} materials`);
  }
});

test("resolveSceneModelUrl supports local public assets and CDN overrides", () => {
  const diya = getScene("diya-mandap");
  assert.equal(resolveSceneModelUrl(diya), "/models/diya-mandap.glb");
  assert.equal(
    resolveSceneModelUrl(diya, "https://cdn.vowverse.example/"),
    "https://cdn.vowverse.example/models/diya-mandap.glb",
  );
  assert.equal(
    resolveSceneModelUrl(
      { ...diya, modelUrl: "https://assets.example.com/custom.glb" },
      "https://cdn.vowverse.example",
    ),
    "https://assets.example.com/custom.glb",
  );
});

test("resolveDecoderConfig normalizes trailing slashes and defaults", () => {
  const def = resolveDecoderConfig();
  assert.equal(def.dracoDecoderPath, DEFAULT_DECODER_CONFIG.dracoDecoderPath);
  assert.equal(
    def.ktx2TranscoderPath,
    DEFAULT_DECODER_CONFIG.ktx2TranscoderPath,
  );

  const custom = resolveDecoderConfig({
    dracoDecoderPath: "https://cdn.example.com/draco",
    ktx2TranscoderPath: "https://cdn.example.com/basis/",
  });
  assert.equal(custom.dracoDecoderPath, "https://cdn.example.com/draco/");
  assert.equal(custom.ktx2TranscoderPath, "https://cdn.example.com/basis/");
});

test("validateSceneAssetBudget rejects empty or oversized payloads", () => {
  assert.equal(validateSceneAssetBudget("diya-mandap", 0).ok, false);
  assert.equal(validateSceneAssetBudget("diya-mandap", 5_000_000).ok, false);
  assert.equal(validateSceneAssetBudget("lotus-pavilion", 512_000).ok, true);
});
