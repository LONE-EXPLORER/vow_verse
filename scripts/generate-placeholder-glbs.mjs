#!/usr/bin/env node
// Generates minimal, valid glTF 2.0 binary (.glb) PLACEHOLDER models for each scene.
// Real art assets should replace these files in apps/web/public/models/.
// Usage: node scripts/generate-placeholder-glbs.mjs [--force]
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, "../apps/web/public/models");
const force = process.argv.includes("--force");
const SCENES = ["diya-mandap", "lotus-pavilion", "marigold-arch"];

const pad = (buf, byte) => {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem, byte)]);
};

function buildGlb(name) {
  // One triangle (3 x vec3 float32).
  const positions = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => positions.writeFloatLE(v, i * 4));

  const json = {
    asset: { version: "2.0", generator: `vowverse-placeholder (${name})` },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [
      { name: `${name}-base`, mesh: 0 },
      { name: `${name}-mid`, mesh: 1, translation: [0, 0.5, 0] },
      { name: `${name}-top`, mesh: 2, translation: [0, 1, 0] },
    ],
    meshes: [0, 1, 2].map((i) => ({
      name: `${name}-mesh-${i}`,
      primitives: [{ attributes: { POSITION: 0 }, material: i % 2 }],
    })),
    materials: [
      { name: "placeholder-warm", pbrMetallicRoughness: { baseColorFactor: [0.95, 0.65, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.8 } },
      { name: "placeholder-rose", pbrMetallicRoughness: { baseColorFactor: [0.85, 0.3, 0.45, 1], metallicFactor: 0, roughnessFactor: 0.8 } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 }],
    buffers: [{ byteLength: positions.length }],
  };

  const jsonChunk = pad(Buffer.from(JSON.stringify(json), "utf8"), 0x20);
  const binChunk = pad(positions, 0x00);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;

  const header = Buffer.alloc(12);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);

  const chunkHead = (len, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.write(type, 4, "ascii");
    return b;
  };

  return Buffer.concat([
    header,
    chunkHead(jsonChunk.length, "JSON"),
    jsonChunk,
    chunkHead(binChunk.length, "BIN\0"),
    binChunk,
  ]);
}

mkdirSync(outDir, { recursive: true });
for (const name of SCENES) {
  const file = path.join(outDir, `${name}.glb`);
  if (existsSync(file) && !force) {
    console.log(`skip (exists): ${file}`);
    continue;
  }
  const glb = buildGlb(name);
  writeFileSync(file, glb);
  console.log(`wrote ${file} (${glb.length} bytes)`);
}
