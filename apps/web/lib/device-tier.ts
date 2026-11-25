export type DeviceTier = "low" | "mid" | "high";

export interface DeviceSignals {
  reducedMotion: boolean;
  saveData: boolean;
  webgl2: boolean;
  /** Unmasked WebGL renderer string, if available. */
  renderer?: string;
  cores: number;
  deviceMemoryGb: number;
}

export interface SceneRenderProfile {
  tier: DeviceTier;
  /** True only on capable GPU devices where Three.js should be lazy-loaded. */
  enable3d: boolean;
  /** Whether to stream compressed GLB assets on top of procedural fallback. */
  enableGlb: boolean;
  /** DPR bounds [min, max] passed to the WebGL canvas. */
  dpr: [number, number];
  antialias: boolean;
  envIntensity: number;
}

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|software|mesa offscreen|basic render/i;

/**
 * Pure device-tier classifier (plan §7).
 * - Always returns "low" when prefers-reduced-motion, Save-Data, no WebGL2,
 *   or a CPU/software WebGL renderer is detected.
 * - Returns "high" only when real GPU WebGL2 + sufficient cores & RAM exist.
 */
export function classifyDeviceTier(signals: DeviceSignals): DeviceTier {
  if (signals.reducedMotion || signals.saveData || !signals.webgl2) {
    return "low";
  }
  if (signals.renderer && SOFTWARE_RENDERER_RE.test(signals.renderer)) {
    return "low";
  }
  if (signals.cores >= 6 && signals.deviceMemoryGb >= 4) {
    return "high";
  }
  if (signals.cores >= 4 && signals.deviceMemoryGb >= 2) {
    return "mid";
  }
  return "low";
}

/**
 * Maps a classified device tier to concrete WebGL/3D rendering budgets.
 * Low and mid tiers stay on art-directed 2D SVG fallbacks so Three.js is
 * never fetched on constrained phones or reduced-motion sessions.
 */
export function getSceneRenderProfile(tier: DeviceTier): SceneRenderProfile {
  if (tier === "high") {
    return {
      tier,
      enable3d: true,
      enableGlb: true,
      dpr: [1, 1.75],
      antialias: true,
      envIntensity: 0.9,
    };
  }
  return {
    tier,
    enable3d: false,
    enableGlb: false,
    dpr: [1, 1],
    antialias: false,
    envIntensity: 0,
  };
}
