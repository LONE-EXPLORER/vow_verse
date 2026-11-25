/**
 * Generates lightweight, sculpted multi-part glTF 2.0 binary (.glb) assets
 * for all three Vowverse 3D scenes into apps/web/public/models/.
 *
 * Named meshes & materials (`vv_gold`, `vv_accent`, `vv_primary`, `vv_flame`,
 * `vv_halo`, `vv_sway`) allow DiyaCanvas.tsx to dynamically re-tint loaded GLBs
 * to any active @vowverse/themes palette and drive subtle ceremonial motion.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

// Minimal Node.js FileReader shim for Three.js GLTFExporter binary mode.
if (typeof globalThis.FileReader === "undefined") {
  globalThis.FileReader = class NodeFileReader {
    constructor() {
      this.result = null;
      this.onloadend = null;
      this.onerror = null;
    }
    readAsArrayBuffer(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.({ target: this });
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const base64 = Buffer.from(buf).toString("base64");
          this.result = `data:${blob.type || "application/octet-stream"};base64,${base64}`;
          this.onloadend?.({ target: this });
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  };
}

function makeMaterials() {
  return {
    gold: new THREE.MeshStandardMaterial({
      name: "vv_gold",
      color: new THREE.Color("#d8ac4e"),
      roughness: 0.24,
      metalness: 0.88,
    }),
    accent: new THREE.MeshStandardMaterial({
      name: "vv_accent",
      color: new THREE.Color("#e8742c"),
      roughness: 0.42,
      metalness: 0.22,
    }),
    primary: new THREE.MeshStandardMaterial({
      name: "vv_primary",
      color: new THREE.Color("#b3122e"),
      roughness: 0.48,
      metalness: 0.28,
    }),
    terracotta: new THREE.MeshStandardMaterial({
      name: "vv_terracotta",
      color: new THREE.Color("#a95528"),
      roughness: 0.68,
      metalness: 0.14,
    }),
    flameOuter: new THREE.MeshStandardMaterial({
      name: "vv_flame_outer",
      color: new THREE.Color("#ff9d2e"),
      emissive: new THREE.Color("#e8742c"),
      emissiveIntensity: 1.6,
      roughness: 0.2,
      metalness: 0.0,
    }),
    flameCore: new THREE.MeshStandardMaterial({
      name: "vv_flame_core",
      color: new THREE.Color("#fff5d1"),
      emissive: new THREE.Color("#ffe599"),
      emissiveIntensity: 2.2,
      roughness: 0.1,
      metalness: 0.0,
    }),
  };
}

function buildDiyaMandap() {
  const root = new THREE.Group();
  root.name = "DiyaMandapRoot";
  const m = makeMaterials();

  // 1. Stepped brass pedestal foot
  const pedestalPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.42, 0.0),
    new THREE.Vector2(0.45, 0.04),
    new THREE.Vector2(0.36, 0.08),
    new THREE.Vector2(0.32, 0.14),
    new THREE.Vector2(0.38, 0.18),
    new THREE.Vector2(0.0, 0.18),
  ];
  const pedestal = new THREE.Mesh(
    new THREE.LatheGeometry(pedestalPts, 40),
    m.gold,
  );
  pedestal.name = "DiyaPedestal";
  root.add(pedestal);

  // 2. Sculpted earthen terracotta bowl (turned LatheGeometry)
  const bowlPts = [
    new THREE.Vector2(0.0, 0.17),
    new THREE.Vector2(0.36, 0.18),
    new THREE.Vector2(0.58, 0.28),
    new THREE.Vector2(0.74, 0.46),
    new THREE.Vector2(0.78, 0.56),
    new THREE.Vector2(0.72, 0.59),
    new THREE.Vector2(0.64, 0.52),
    new THREE.Vector2(0.46, 0.36),
    new THREE.Vector2(0.0, 0.32),
  ];
  const bowl = new THREE.Mesh(
    new THREE.LatheGeometry(bowlPts, 44),
    m.terracotta,
  );
  bowl.name = "DiyaBowl";
  root.add(bowl);

  // 3. Burnished gold rim & beaded collar
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.036, 16, 48), m.gold);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.57;
  rim.name = "DiyaGoldRim";
  root.add(rim);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), m.gold);
    bead.position.set(Math.cos(a) * 0.72, 0.47, Math.sin(a) * 0.72);
    bead.name = `DiyaBead_${i}`;
    root.add(bead);
  }

  // 4. Crimson ghee reservoir disc
  const pool = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.54, 0.04, 36),
    m.primary,
  );
  pool.position.y = 0.44;
  pool.name = "DiyaReservoir";
  root.add(pool);

  // 5. Rotating ceremonial mandala halo behind the flame
  const haloGroup = new THREE.Group();
  haloGroup.name = "vv_halo";
  haloGroup.position.set(0, 0.98, -0.34);

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.88, 0.024, 14, 64),
    m.gold,
  );
  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.72, 0.014, 12, 48),
    m.gold,
  );
  haloGroup.add(outerRing, innerRing);

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), m.gold);
    finial.position.set(Math.cos(a) * 0.94, Math.sin(a) * 0.94, 0);
    finial.rotation.z = a;
    finial.scale.set(1.5, 0.7, 0.5);
    haloGroup.add(finial);
  }
  root.add(haloGroup);

  // 6. Sculpted teardrop flame (outer glow + bright inner core)
  const flameGroup = new THREE.Group();
  flameGroup.name = "vv_flame";
  flameGroup.position.set(0, 0.48, 0);

  const flamePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.11, 0.06),
    new THREE.Vector2(0.15, 0.18),
    new THREE.Vector2(0.11, 0.34),
    new THREE.Vector2(0.045, 0.48),
    new THREE.Vector2(0.0, 0.58),
  ];
  const outerFlame = new THREE.Mesh(
    new THREE.LatheGeometry(flamePts, 24),
    m.flameOuter,
  );
  outerFlame.name = "OuterFlame";

  const coreFlame = new THREE.Mesh(
    new THREE.LatheGeometry(flamePts, 20),
    m.flameCore,
  );
  coreFlame.scale.set(0.55, 0.68, 0.55);
  coreFlame.position.y = 0.04;
  coreFlame.name = "CoreFlame";

  flameGroup.add(outerFlame, coreFlame);
  root.add(flameGroup);

  return root;
}

function createPetalGeometry(length, width, curl) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(width * 0.65, length * 0.25, width * 0.55, length * 0.78, 0, length);
  shape.bezierCurveTo(-width * 0.55, length * 0.78, -width * 0.65, length * 0.25, 0, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.035,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
    curveSegments: 14,
  });

  // Gently cup and curl the petal vertices for an organic sculptural form.
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.min(1, Math.max(0, y / length));
    const cup = (x * x) * 0.65;
    const arch = Math.sin(t * Math.PI * 0.85) * curl;
    pos.setZ(i, z + cup - arch);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildLotusPavilion() {
  const root = new THREE.Group();
  root.name = "LotusPavilionRoot";
  const m = makeMaterials();

  // 1. Serene golden water-ripple base rings
  const rippleOuter = new THREE.Mesh(
    new THREE.TorusGeometry(0.95, 0.015, 10, 56),
    m.gold,
  );
  rippleOuter.rotation.x = Math.PI / 2;
  rippleOuter.position.y = 0.02;
  const rippleInner = new THREE.Mesh(
    new THREE.TorusGeometry(0.68, 0.018, 10, 48),
    m.gold,
  );
  rippleInner.rotation.x = Math.PI / 2;
  rippleInner.position.y = 0.04;
  root.add(rippleOuter, rippleInner);

  // 2. Sculpted bronze calyx base
  const calyx = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.22, 0.12, 24),
    m.gold,
  );
  calyx.position.y = 0.09;
  root.add(calyx);

  // 3. Three concentric petal tiers
  const outerGeo = createPetalGeometry(0.76, 0.42, 0.2);
  const midGeo = createPetalGeometry(0.64, 0.36, 0.16);
  const innerGeo = createPetalGeometry(0.48, 0.28, 0.12);

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = a;
    const petal = new THREE.Mesh(outerGeo, m.primary);
    petal.position.set(0, 0.12, 0.12);
    petal.rotation.x = 1.05;
    pivot.add(petal);
    root.add(pivot);
  }

  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = a;
    const petal = new THREE.Mesh(midGeo, m.accent);
    petal.position.set(0, 0.16, 0.08);
    petal.rotation.x = 0.68;
    pivot.add(petal);
    root.add(pivot);
  }

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = a;
    const petal = new THREE.Mesh(innerGeo, m.gold);
    petal.position.set(0, 0.2, 0.04);
    petal.rotation.x = 0.36;
    pivot.add(petal);
    root.add(pivot);
  }

  // 4. Golden seed-pod crown + stamen pearls
  const pod = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16), m.gold);
  pod.position.y = 0.28;
  pod.scale.set(1, 0.72, 1);
  root.add(pod);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const stamen = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), m.flameCore);
    stamen.position.set(Math.cos(a) * 0.22, 0.36, Math.sin(a) * 0.22);
    root.add(stamen);
  }

  return root;
}

function buildMarigoldArch() {
  const root = new THREE.Group();
  root.name = "MarigoldArchRoot";
  const m = makeMaterials();

  // 1. Stepped sandstone/gold ceremonial plinth
  const base = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.12, 0.42), m.gold);
  base.position.y = 0.06;
  root.add(base);

  // 2. Pair of palace columns with lotus capitals
  const pillarX = [-0.82, 0.82];
  for (const x of pillarX) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.26), m.primary);
    plinth.position.set(x, 0.2, 0);
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.092, 0.92, 18),
      m.gold,
    );
    shaft.position.set(x, 0.72, 0);
    const capital = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.085, 0.14, 18),
      m.primary,
    );
    capital.position.set(x, 1.22, 0);
    root.add(plinth, shaft, capital);
  }

  // 3. Double ceremonial arch frame
  const outerArch = new THREE.Mesh(
    new THREE.TorusGeometry(0.84, 0.052, 16, 48, Math.PI),
    m.gold,
  );
  outerArch.position.y = 1.22;
  const innerArch = new THREE.Mesh(
    new THREE.TorusGeometry(0.72, 0.024, 12, 44, Math.PI),
    m.primary,
  );
  innerArch.position.y = 1.22;
  root.add(outerArch, innerArch);

  // 4. Sculpted marigold garlands crowning the arch
  const archBeads = 13;
  for (let i = 0; i < archBeads; i++) {
    const a = (i / (archBeads - 1)) * Math.PI;
    const x = Math.cos(a) * 0.84;
    const y = 1.22 + Math.sin(a) * 0.84;
    const mat = i % 3 === 0 ? m.gold : i % 2 === 0 ? m.accent : m.primary;
    const blossom = new THREE.Mesh(
      new THREE.DodecahedronGeometry(i === 6 ? 0.115 : 0.088, 1),
      mat,
    );
    blossom.position.set(x, y, 0.045);
    root.add(blossom);
  }

  // 5. Central hanging temple bell / kalash finial
  const finialGroup = new THREE.Group();
  finialGroup.name = "vv_sway";
  finialGroup.position.set(0, 1.94, 0);

  const chain = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8),
    m.gold,
  );
  chain.position.y = -0.17;

  const bellPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.04, -0.04),
    new THREE.Vector2(0.11, -0.14),
    new THREE.Vector2(0.075, -0.22),
    new THREE.Vector2(0.125, -0.32),
    new THREE.Vector2(0.0, -0.34),
  ];
  const bell = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 24), m.gold);
  bell.position.y = -0.32;

  const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), m.accent);
  crest.position.set(0, 0.22, 0);
  crest.scale.set(0.85, 1.4, 0.85);

  finialGroup.add(chain, bell, crest);
  root.add(finialGroup);

  return root;
}

async function exportScene(name, object3d, outDir) {
  const exporter = new GLTFExporter();
  const glbBuffer = await exporter.parseAsync(object3d, {
    binary: true,
    onlyVisible: true,
  });
  const outPath = path.join(outDir, `${name}.glb`);
  const bytes = Buffer.from(glbBuffer);
  await fs.writeFile(outPath, bytes);
  console.log(`Generated ${path.relative(process.cwd(), outPath)} (${bytes.byteLength} bytes)`);
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const outDir = path.resolve(here, "../public/models");
  await fs.mkdir(outDir, { recursive: true });

  await exportScene("diya-mandap", buildDiyaMandap(), outDir);
  await exportScene("lotus-pavilion", buildLotusPavilion(), outDir);
  await exportScene("marigold-arch", buildMarigoldArch(), outDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
