import type { SceneId } from "@vowverse/contracts";

/**
 * 3D scene catalogue (plan §7).
 * Each scene ships:
 * 1. An art-directed 2D SVG/CSS fallback for low/mid-tier devices and prefers-reduced-motion.
 * 2. A local or CDN-hosted GLB asset (`modelUrl`) loaded via GLTFLoader with Draco,
 *    Meshopt, and KTX2 decoder support, with procedural PBR fallback during streaming.
 * 3. Strict compressed byte-budget metadata enforced in automated tests.
 */
export interface SceneMeta {
  id: SceneId;
  name: string;
  description: string;
  /** Max compressed bytes (GLB + KTX2 textures) allowed by the §7 perf budget. */
  budgetBytes: number;
  minTier: "high";
  compression: {
    mesh: "draco" | "meshopt";
    textures: "ktx2";
  };
  /** Path or CDN URL to the scene's GLB asset; falls back to procedural R3F mesh if unavailable. */
  modelUrl: string;
  /** Recommended bounding size (in scene units) when normalizing the loaded GLB. */
  targetScale: number;
}

export interface SceneDecoderConfig {
  dracoDecoderPath: string;
  ktx2TranscoderPath: string;
}

export interface AssetBudgetResult {
  ok: boolean;
  sceneId: SceneId;
  byteLength: number;
  budgetBytes: number;
  utilizationRatio: number;
}

export const DEFAULT_DECODER_CONFIG: Readonly<SceneDecoderConfig> = {
  dracoDecoderPath: "https://www.gstatic.com/draco/versioned/decoders/1.5.7/",
  ktx2TranscoderPath:
    "https://cdn.jsdelivr.net/npm/three@0.171.0/examples/jsm/libs/basis/",
};

export const scenes: Record<SceneId, SceneMeta> = {
  "diya-mandap": {
    id: "diya-mandap",
    name: "Sacred Diya",
    description: "Warm flickering earthen diya with golden brass halo",
    budgetBytes: 2_500_000,
    minTier: "high",
    compression: { mesh: "draco", textures: "ktx2" },
    modelUrl: "/models/diya-mandap.glb",
    targetScale: 1.85,
  },
  "lotus-pavilion": {
    id: "lotus-pavilion",
    name: "Blooming Lotus",
    description: "Sculpted multi-petal lotus floating over serene reflections",
    budgetBytes: 2_200_000,
    minTier: "high",
    compression: { mesh: "meshopt", textures: "ktx2" },
    modelUrl: "/models/lotus-pavilion.glb",
    targetScale: 1.85,
  },
  "marigold-arch": {
    id: "marigold-arch",
    name: "Marigold Arch",
    description: "Ceremonial courtyard archway adorned with glowing garlands",
    budgetBytes: 2_400_000,
    minTier: "high",
    compression: { mesh: "draco", textures: "ktx2" },
    modelUrl: "/models/marigold-arch.glb",
    targetScale: 1.95,
  },
};

export const SCENE_LIST: readonly SceneMeta[] = Object.values(scenes);

export function getScene(id: string | undefined): SceneMeta {
  if (id && id in scenes) {
    return scenes[id as SceneId] ?? scenes["diya-mandap"];
  }
  return scenes["diya-mandap"];
}

/**
 * Resolve the effective GLB URL for a scene, optionally prefixing a CDN base URL
 * (e.g. `NEXT_PUBLIC_SCENE_CDN_URL`) for relative `/models/...` paths.
 */
export function resolveSceneModelUrl(
  scene: SceneMeta,
  cdnBaseUrl?: string,
): string {
  const url = scene.modelUrl.trim();
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  const base = cdnBaseUrl?.trim().replace(/\/+$/, "");
  if (!base) {
    return url.startsWith("/") ? url : `/${url}`;
  }
  const suffix = url.startsWith("/") ? url : `/${url}`;
  return `${base}${suffix}`;
}

/** Resolve Draco & KTX2 decoder paths with optional environment overrides. */
export function resolveDecoderConfig(overrides?: {
  dracoDecoderPath?: string;
  ktx2TranscoderPath?: string;
}): SceneDecoderConfig {
  const ensureSlash = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  return {
    dracoDecoderPath: ensureSlash(
      overrides?.dracoDecoderPath?.trim() ||
        DEFAULT_DECODER_CONFIG.dracoDecoderPath,
    ),
    ktx2TranscoderPath: ensureSlash(
      overrides?.ktx2TranscoderPath?.trim() ||
        DEFAULT_DECODER_CONFIG.ktx2TranscoderPath,
    ),
  };
}

/** Enforce §7 per-scene compressed GLB byte budget. */
export function validateSceneAssetBudget(
  sceneId: SceneId,
  byteLength: number,
): AssetBudgetResult {
  const scene = getScene(sceneId);
  const safeBytes = Math.max(0, Math.floor(byteLength));
  return {
    ok: safeBytes > 0 && safeBytes <= scene.budgetBytes,
    sceneId: scene.id,
    byteLength: safeBytes,
    budgetBytes: scene.budgetBytes,
    utilizationRatio:
      scene.budgetBytes > 0 ? safeBytes / scene.budgetBytes : 1,
  };
}
