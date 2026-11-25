"use client";

import { useEffect, useState } from "react";
import { classifyDeviceTier, type DeviceTier } from "./device-tier";

export type { DeviceTier };

function detectWebGlInfo(): { webgl2: boolean; renderer?: string } {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { webgl2: false };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? "")
      : undefined;
    const lose = gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
    return { webgl2: true, renderer };
  } catch {
    return { webgl2: false };
  }
}

/**
 * Coarse client-side tiering. Starts at "low" so SSR and first paint always
 * render the cheap 2D fallback; upgrades after mount only on capable GPU devices
 * and automatically downgrades if prefers-reduced-motion is enabled.
 */
export function useDeviceTier(): DeviceTier {
  const [tier, setTier] = useState<DeviceTier>("low");

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const evaluate = () => {
      const nav = navigator as Navigator & {
        deviceMemory?: number;
        connection?: { saveData?: boolean };
      };
      const glInfo = detectWebGlInfo();
      setTier(
        classifyDeviceTier({
          reducedMotion: mq.matches,
          saveData: Boolean(nav.connection?.saveData),
          webgl2: glInfo.webgl2,
          renderer: glInfo.renderer,
          cores: nav.hardwareConcurrency ?? 2,
          deviceMemoryGb: nav.deviceMemory ?? 2,
        }),
      );
    };

    evaluate();
    mq.addEventListener?.("change", evaluate);
    return () => mq.removeEventListener?.("change", evaluate);
  }, []);

  return tier;
}
