"use client";

import dynamic from "next/dynamic";
import type { SceneId } from "@vowverse/contracts";
import { getScene } from "@vowverse/scenes";
import { getSceneRenderProfile } from "../lib/device-tier";
import { useDeviceTier } from "../lib/useDeviceTier";

// three.js is lazily loaded ONLY for high-tier GPU devices.
const DiyaCanvas = dynamic(() => import("./DiyaCanvas"), { ssr: false });

export interface OpeningSceneProps {
  sceneId?: SceneId;
  accentColor?: string;
  goldColor?: string;
  primaryColor?: string;
  /** Disable 3D upgrade inside compact live editor previews. */
  disable3d?: boolean;
}

function SceneArtFallback({ sceneId }: { sceneId: SceneId }) {
  if (sceneId === "lotus-pavilion") {
    return (
      <svg
        className="scene-svg"
        viewBox="0 0 240 240"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx="120" cy="120" r="96" stroke="var(--c-gold)" strokeOpacity="0.35" strokeDasharray="3 5" />
        <circle cx="120" cy="120" r="76" stroke="var(--c-gold)" strokeOpacity="0.22" />
        <path d="M120 52 C142 90 144 128 120 156 C96 128 98 90 120 52 Z" fill="var(--c-primary)" fillOpacity="0.88" stroke="var(--c-gold)" strokeWidth="1.5" />
        <path d="M120 156 C90 140 66 112 68 78 C96 92 114 120 120 156 Z" fill="var(--c-accent)" fillOpacity="0.72" stroke="var(--c-gold)" strokeWidth="1.2" />
        <path d="M120 156 C150 140 174 112 172 78 C144 92 126 120 120 156 Z" fill="var(--c-accent)" fillOpacity="0.72" stroke="var(--c-gold)" strokeWidth="1.2" />
        <path d="M120 160 C84 160 54 142 46 116 C76 120 102 138 120 160 Z" fill="var(--c-gold)" fillOpacity="0.35" stroke="var(--c-gold)" strokeWidth="1" />
        <path d="M120 160 C156 160 186 142 194 116 C164 120 138 138 120 160 Z" fill="var(--c-gold)" fillOpacity="0.35" stroke="var(--c-gold)" strokeWidth="1" />
        <ellipse cx="120" cy="176" rx="56" ry="8" stroke="var(--c-gold)" strokeOpacity="0.55" />
      </svg>
    );
  }

  if (sceneId === "marigold-arch") {
    return (
      <svg
        className="scene-svg"
        viewBox="0 0 240 240"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M44 196 V112 C44 68 78 38 120 34 C162 38 196 68 196 112 V196"
          stroke="var(--c-gold)"
          strokeWidth="2.5"
        />
        <path
          d="M58 196 V116 C58 80 86 52 120 48 C154 52 182 80 182 116 V196"
          stroke="var(--c-gold)"
          strokeOpacity="0.45"
          strokeDasharray="4 4"
        />
        <circle cx="62" cy="84" r="9" fill="var(--c-accent)" />
        <circle cx="88" cy="56" r="10" fill="var(--c-gold)" />
        <circle cx="120" cy="44" r="11" fill="var(--c-accent)" />
        <circle cx="152" cy="56" r="10" fill="var(--c-gold)" />
        <circle cx="178" cy="84" r="9" fill="var(--c-accent)" />
        <path d="M120 96 L134 124 L120 152 L106 124 Z" fill="var(--c-primary)" stroke="var(--c-gold)" strokeWidth="1.5" />
        <line x1="34" y1="196" x2="206" y2="196" stroke="var(--c-gold)" strokeWidth="2" />
      </svg>
    );
  }

  return (
    <svg
      className="scene-svg"
      viewBox="0 0 240 240"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="120" cy="116" r="88" stroke="var(--c-gold)" strokeOpacity="0.32" strokeDasharray="3 5" />
      <circle cx="120" cy="116" r="64" stroke="var(--c-gold)" strokeOpacity="0.24" />
      <path
        d="M120 48 C134 74 138 96 120 116 C102 96 106 74 120 48 Z"
        fill="var(--c-accent)"
        stroke="var(--c-gold)"
        strokeWidth="1.2"
      />
      <path
        d="M120 68 C127 82 128 96 120 108 C112 96 113 82 120 68 Z"
        fill="var(--c-ink)"
        fillOpacity="0.88"
      />
      <path
        d="M60 128 H180 C172 162 148 180 120 180 C92 180 68 162 60 128 Z"
        fill="var(--c-primary)"
        stroke="var(--c-gold)"
        strokeWidth="2"
      />
      <ellipse cx="120" cy="128" rx="60" ry="10" fill="var(--c-surface-alt)" stroke="var(--c-gold)" strokeWidth="1.5" />
      <line x1="86" y1="194" x2="154" y2="194" stroke="var(--c-gold)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function OpeningScene({
  sceneId = "diya-mandap",
  accentColor = "#e8742c",
  goldColor = "#d8ac4e",
  primaryColor = "#b3122e",
  disable3d = false,
}: OpeningSceneProps) {
  const tier = useDeviceTier();
  const profile = getSceneRenderProfile(tier);
  const meta = getScene(sceneId);
  const use3d = !disable3d && profile.enable3d && tier === meta.minTier;

  return (
    <div
      className="scene"
      aria-hidden="true"
      data-scene={meta.id}
      data-tier={disable3d ? "preview" : tier}
    >
      <div className="scene-fallback" />
      {!use3d && <SceneArtFallback sceneId={meta.id} />}
      {use3d && (
        <DiyaCanvas
          sceneId={meta.id}
          accentColor={accentColor}
          goldColor={goldColor}
          primaryColor={primaryColor}
          dpr={profile.dpr}
          antialias={profile.antialias}
          envIntensity={profile.envIntensity}
          enableGlb={profile.enableGlb}
        />
      )}
    </div>
  );
}
