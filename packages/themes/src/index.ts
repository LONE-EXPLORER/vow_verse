import type { ThemeId } from "@vowverse/contracts";

export interface ThemeTokens {
  id: ThemeId;
  name: string;
  tagline: string;
  mode: "dark" | "light";
  colors: {
    bg: string;
    surface: string;
    surfaceAlt: string;
    ink: string;
    muted: string;
    primary: string;
    accent: string;
    gold: string;
    border: string;
  };
  fonts: { display: string; body: string; devanagari: string };
  motion: {
    easeOut: string;
    durationMs: { fast: number; base: number; slow: number };
  };
}

const SHARED_FONTS = {
  display: "'Cormorant Garamond', Georgia, serif",
  body: "'Inter', system-ui, -apple-system, sans-serif",
  devanagari: "'Tiro Devanagari Hindi', 'Noto Serif Devanagari', serif",
};

const SHARED_MOTION = {
  easeOut: "cubic-bezier(0.16, 1, 0.3, 1)",
  durationMs: { fast: 200, base: 600, slow: 1400 },
};

export const traditionalIndian: ThemeTokens = {
  id: "traditional-indian",
  name: "Traditional Indian",
  tagline: "Deep sindoor maroon, warm ivory, and burnished marigold gold",
  mode: "dark",
  colors: {
    bg: "#26080d",
    surface: "#3a1017",
    surfaceAlt: "#4b1720",
    ink: "#fbf0dc",
    muted: "#d8bea0",
    primary: "#b3122e",
    accent: "#e8742c",
    gold: "#d8ac4e",
    border: "rgba(216, 172, 78, 0.32)",
  },
  fonts: SHARED_FONTS,
  motion: SHARED_MOTION,
};

export const royalJaipur: ThemeTokens = {
  id: "royal-jaipur",
  name: "Royal Jaipur",
  tagline: "Midnight palace sapphire, rose sandstone, and champagne gold",
  mode: "dark",
  colors: {
    bg: "#10192b",
    surface: "#1a2740",
    surfaceAlt: "#223354",
    ink: "#f8f2e7",
    muted: "#c5bcad",
    primary: "#b84560",
    accent: "#e29a59",
    gold: "#e0bb6c",
    border: "rgba(224, 187, 108, 0.30)",
  },
  fonts: SHARED_FONTS,
  motion: SHARED_MOTION,
};

export const gardenBotanical: ThemeTokens = {
  id: "garden-botanical",
  name: "Garden Botanical",
  tagline: "Deep emerald courtyard, soft parchment, and antique brass",
  mode: "dark",
  colors: {
    bg: "#10211a",
    surface: "#193127",
    surfaceAlt: "#224033",
    ink: "#f6f2e8",
    muted: "#c2ccb9",
    primary: "#3f7d58",
    accent: "#d9886a",
    gold: "#cfb36e",
    border: "rgba(207, 179, 110, 0.30)",
  },
  fonts: SHARED_FONTS,
  motion: SHARED_MOTION,
};

export const modernMinimal: ThemeTokens = {
  id: "modern-minimal",
  name: "Modern Minimal",
  tagline: "Warm alabaster paper, espresso ink, and sculpted terracotta",
  mode: "light",
  colors: {
    bg: "#f7f3ec",
    surface: "#ffffff",
    surfaceAlt: "#efe8dc",
    ink: "#231c18",
    muted: "#64564b",
    primary: "#8a3728",
    accent: "#c46d3b",
    gold: "#966d2a",
    border: "rgba(150, 109, 42, 0.28)",
  },
  fonts: SHARED_FONTS,
  motion: SHARED_MOTION,
};

export const themes: Record<ThemeId, ThemeTokens> = {
  "traditional-indian": traditionalIndian,
  "royal-jaipur": royalJaipur,
  "garden-botanical": gardenBotanical,
  "modern-minimal": modernMinimal,
};

export const THEME_LIST: readonly ThemeTokens[] = [
  traditionalIndian,
  royalJaipur,
  gardenBotanical,
  modernMinimal,
];

export function getTheme(id: string | undefined): ThemeTokens {
  if (id && id in themes) {
    return themes[id as ThemeId] ?? traditionalIndian;
  }
  return traditionalIndian;
}

/** Flatten tokens to CSS custom properties for SSR injection and live preview. */
export function toCssVars(t: ThemeTokens): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(t.colors)) {
    const cssKey = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    vars[`--c-${cssKey}`] = v;
  }
  vars["--f-display"] = t.fonts.display;
  vars["--f-body"] = t.fonts.body;
  vars["--f-deva"] = t.fonts.devanagari;
  vars["--ease-out"] = t.motion.easeOut;
  vars["--dur-fast"] = `${t.motion.durationMs.fast}ms`;
  vars["--dur-base"] = `${t.motion.durationMs.base}ms`;
  vars["--dur-slow"] = `${t.motion.durationMs.slow}ms`;
  return vars;
}
