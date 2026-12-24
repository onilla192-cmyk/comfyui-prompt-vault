import { useEffect, useState } from "react";

export type FolderThemeId =
  | "default"
  | "tabbed"
  | "cassette"
  | "binder"
  | "stacked"
  | "ticket";

export interface FolderThemePalette {
  id: string;
  name: string;
  swatch: string;
  swatchAccent?: string;
  surface: string;
  surfaceHover: string;
  border: string;
  borderHover: string;
  fg: string;
  muted: string;
  accent: string;
  tab: string;
  iconBg: string;
  iconFg: string;
  rule: string;
  layer: string;
  isLight: boolean;
}

export interface FolderThemeDefinition {
  id: FolderThemeId;
  name: string;
  tagline: string;
  description: string;
  surfaceNote: string;
  palettes: readonly FolderThemePalette[];
}

export const FOLDER_THEME_STORAGE_KEY = "prompt-vault-folder-theme";
export const FOLDER_THEME_COLORS_STORAGE_KEY = "prompt-vault-folder-theme-colors";
export const FOLDER_THEME_CHANGE_EVENT = "folder-theme-changed";

const CSS_VAR_MAP: ReadonlyArray<readonly [keyof FolderThemePalette, string]> = [
  ["surface", "--ft-surface"],
  ["surfaceHover", "--ft-surface-hover"],
  ["border", "--ft-border"],
  ["borderHover", "--ft-border-hover"],
  ["fg", "--ft-fg"],
  ["muted", "--ft-muted"],
  ["accent", "--ft-accent"],
  ["tab", "--ft-tab"],
  ["iconBg", "--ft-icon-bg"],
  ["iconFg", "--ft-icon-fg"],
  ["rule", "--ft-rule"],
  ["layer", "--ft-layer"],
];

interface HueSpec {
  id: string;
  name: string;
  pastelName: string;
  richHex: string;
  accentHex: string;
  pastelHex: string;
  pastelInk: string;
  pastelMuted: string;
  darkSurface: string;
  darkHover: string;
  darkDeep: string;
  darkFg: string;
  darkMuted: string;
}

const RAINBOW_HUES: readonly HueSpec[] = [
  {
    id: "red",
    name: "Red",
    pastelName: "Pastel Rose",
    richHex: "#b8323e",
    accentHex: "#f07c86",
    pastelHex: "#f4ced3",
    pastelInk: "#2b1215",
    pastelMuted: "#694146",
    darkSurface: "#2b1418",
    darkHover: "#391b20",
    darkDeep: "#1b0b0e",
    darkFg: "#fff0f2",
    darkMuted: "#deb3b9",
  },
  {
    id: "orange",
    name: "Orange",
    pastelName: "Pastel Peach",
    richHex: "#c45f26",
    accentHex: "#f4a46a",
    pastelHex: "#f6dac4",
    pastelInk: "#2c180b",
    pastelMuted: "#6b4a33",
    darkSurface: "#2b1a10",
    darkHover: "#382215",
    darkDeep: "#1c1009",
    darkFg: "#fff3ea",
    darkMuted: "#dec0aa",
  },
  {
    id: "yellow",
    name: "Yellow",
    pastelName: "Pastel Butter",
    richHex: "#c4941d",
    accentHex: "#f2cd64",
    pastelHex: "#f5ecc2",
    pastelInk: "#29210a",
    pastelMuted: "#63552d",
    darkSurface: "#29210e",
    darkHover: "#362c13",
    darkDeep: "#1a1508",
    darkFg: "#fff8e6",
    darkMuted: "#dfd0a6",
  },
  {
    id: "green",
    name: "Green",
    pastelName: "Pastel Mint",
    richHex: "#1f7d54",
    accentHex: "#6ed6a4",
    pastelHex: "#cde9d8",
    pastelInk: "#102519",
    pastelMuted: "#3f5f4d",
    darkSurface: "#12261d",
    darkHover: "#183327",
    darkDeep: "#0b1913",
    darkFg: "#ebfff5",
    darkMuted: "#a8d4be",
  },
  {
    id: "blue",
    name: "Blue",
    pastelName: "Pastel Sky",
    richHex: "#1e5fa8",
    accentHex: "#74b6f6",
    pastelHex: "#cbe0f5",
    pastelInk: "#102236",
    pastelMuted: "#415973",
    darkSurface: "#122030",
    darkHover: "#192b40",
    darkDeep: "#0b1420",
    darkFg: "#ebf4ff",
    darkMuted: "#a8c4e2",
  },
  {
    id: "indigo",
    name: "Indigo",
    pastelName: "Periwinkle",
    richHex: "#3a45a8",
    accentHex: "#96a2fa",
    pastelHex: "#d4d8f6",
    pastelInk: "#161936",
    pastelMuted: "#484d78",
    darkSurface: "#171a32",
    darkHover: "#202444",
    darkDeep: "#0e1021",
    darkFg: "#eef0ff",
    darkMuted: "#b4b9e6",
  },
  {
    id: "violet",
    name: "Violet",
    pastelName: "Lavender",
    richHex: "#6f3aa8",
    accentHex: "#c296f5",
    pastelHex: "#e6d4f5",
    pastelInk: "#231233",
    pastelMuted: "#5a4270",
    darkSurface: "#22162e",
    darkHover: "#2e1e3e",
    darkDeep: "#150d1e",
    darkFg: "#f6eeff",
    darkMuted: "#cbb4e4",
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function adjustHex(hex: string, amount: number): string {
  const clean = hex.replace("#", "");
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(parseInt(clean.slice(0, 2), 16) + amount);
  const g = clamp(parseInt(clean.slice(2, 4), 16) + amount);
  const b = clamp(parseInt(clean.slice(4, 6), 16) + amount);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function buildFolderPalettes(
  themeId: FolderThemeId,
  signature: FolderThemePalette,
  extraNeutral?: FolderThemePalette,
): FolderThemePalette[] {
  const rich: FolderThemePalette[] = RAINBOW_HUES.map((hue) => {
    switch (themeId) {
      case "tabbed":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.richHex,
          swatchAccent: hue.accentHex,
          surface: hue.richHex,
          surfaceHover: adjustHex(hue.richHex, 14),
          border: hexToRgba("#ffffff", 0.2),
          borderHover: hexToRgba("#ffffff", 0.36),
          fg: "#faf8f5",
          muted: hexToRgba("#ffffff", 0.82),
          accent: hue.accentHex,
          tab: adjustHex(hue.richHex, -22),
          iconBg: hexToRgba("#000000", 0.22),
          iconFg: "#ffffff",
          rule: hexToRgba("#ffffff", 0.24),
          layer: adjustHex(hue.richHex, -30),
          isLight: false,
        };
      case "cassette":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkSurface,
          swatchAccent: hue.accentHex,
          surface: "#17171a",
          surfaceHover: "#1f1f24",
          border: hexToRgba(hue.accentHex, 0.34),
          borderHover: hexToRgba(hue.accentHex, 0.58),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          accent: hue.richHex,
          tab: hue.accentHex,
          iconBg: hexToRgba(hue.accentHex, 0.2),
          iconFg: hue.accentHex,
          rule: hexToRgba(hue.accentHex, 0.32),
          layer: hue.darkDeep,
          isLight: false,
        };
      case "binder":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkHover,
          swatchAccent: hue.pastelHex,
          surface: hue.darkSurface,
          surfaceHover: hue.darkHover,
          border: hexToRgba(hue.pastelHex, 0.28),
          borderHover: hexToRgba(hue.pastelHex, 0.48),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          accent: hue.pastelHex,
          tab: hue.darkHover,
          iconBg: hexToRgba(hue.pastelHex, 0.14),
          iconFg: hue.pastelHex,
          rule: hexToRgba(hue.pastelHex, 0.34),
          layer: hue.darkDeep,
          isLight: false,
        };
      case "stacked":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkHover,
          swatchAccent: hue.accentHex,
          surface: hue.darkSurface,
          surfaceHover: hue.darkHover,
          border: hexToRgba(hue.accentHex, 0.34),
          borderHover: hexToRgba(hue.accentHex, 0.58),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          accent: hue.accentHex,
          tab: hue.richHex,
          iconBg: hexToRgba(hue.accentHex, 0.22),
          iconFg: hue.accentHex,
          rule: hexToRgba(hue.accentHex, 0.24),
          layer: adjustHex(hue.richHex, -18),
          isLight: false,
        };
      case "ticket":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.richHex,
          swatchAccent: "#18181b",
          surface: "#1f1f23",
          surfaceHover: "#26262c",
          border: hexToRgba(hue.accentHex, 0.36),
          borderHover: hexToRgba(hue.accentHex, 0.62),
          fg: "#faf8f5",
          muted: hue.darkMuted,
          accent: hue.richHex,
          tab: hue.accentHex,
          iconBg: hexToRgba(hue.richHex, 0.26),
          iconFg: hue.accentHex,
          rule: hexToRgba(hue.accentHex, 0.38),
          layer: hue.darkDeep,
          isLight: false,
        };
      default:
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkHover,
          swatchAccent: hue.accentHex,
          surface: hue.darkSurface,
          surfaceHover: hue.darkHover,
          border: hexToRgba(hue.accentHex, 0.28),
          borderHover: hexToRgba(hue.accentHex, 0.5),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          accent: hue.accentHex,
          tab: hue.richHex,
          iconBg: hexToRgba(hue.accentHex, 0.2),
          iconFg: hue.accentHex,
          rule: hexToRgba(hue.accentHex, 0.2),
          layer: hue.darkDeep,
          isLight: false,
        };
    }
  });

  const pastels: FolderThemePalette[] = RAINBOW_HUES.map((hue) => {
    const id = `pastel-${hue.id}`;
    const hover = adjustHex(hue.pastelHex, 9);
    const layerTone = adjustHex(hue.pastelHex, -26);

    switch (themeId) {
      case "tabbed":
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.16),
          borderHover: hexToRgba(hue.pastelInk, 0.34),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelInk,
          tab: adjustHex(hue.pastelHex, -18),
          iconBg: hexToRgba(hue.pastelInk, 0.1),
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.16),
          layer: layerTone,
          isLight: true,
        };
      case "cassette":
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelInk,
          surface: "#f4f1ea",
          surfaceHover: "#faf8f2",
          border: hexToRgba(hue.pastelInk, 0.22),
          borderHover: hexToRgba(hue.pastelInk, 0.4),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelHex,
          tab: hue.pastelInk,
          iconBg: hue.pastelHex,
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.2),
          layer: layerTone,
          isLight: true,
        };
      case "binder":
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelMuted,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.22),
          borderHover: hexToRgba(hue.pastelInk, 0.42),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelInk,
          tab: hover,
          iconBg: hexToRgba(hue.pastelInk, 0.1),
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.3),
          layer: layerTone,
          isLight: true,
        };
      case "stacked":
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.18),
          borderHover: hexToRgba(hue.pastelInk, 0.36),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelInk,
          tab: adjustHex(hue.pastelHex, -18),
          iconBg: hexToRgba(hue.pastelInk, 0.1),
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.18),
          layer: layerTone,
          isLight: true,
        };
      case "ticket":
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          swatchAccent: "#f5f2eb",
          surface: "#f5f2eb",
          surfaceHover: "#fcfaf5",
          border: hexToRgba(hue.pastelInk, 0.2),
          borderHover: hexToRgba(hue.pastelInk, 0.38),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelHex,
          tab: hue.pastelInk,
          iconBg: hue.pastelHex,
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.28),
          layer: layerTone,
          isLight: true,
        };
      default:
        return {
          id,
          name: hue.pastelName,
          swatch: hue.pastelHex,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.18),
          borderHover: hexToRgba(hue.pastelInk, 0.36),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          accent: hue.pastelInk,
          tab: adjustHex(hue.pastelHex, -16),
          iconBg: hexToRgba(hue.pastelInk, 0.1),
          iconFg: hue.pastelInk,
          rule: hexToRgba(hue.pastelInk, 0.16),
          layer: layerTone,
          isLight: true,
        };
    }
  });

  return extraNeutral
    ? [signature, extraNeutral, ...rich, ...pastels]
    : [signature, ...rich, ...pastels];
}

export const FOLDER_THEMES: readonly FolderThemeDefinition[] = [
  {
    id: "default",
    name: "Vault Tile",
    tagline: "Current default",
    description: "Clean dark rounded folder tile with a subtle hairline border and tinted icon badge.",
    surfaceNote: "Graphite tile · Full rainbow + pastels",
    palettes: buildFolderPalettes(
      "default",
      {
        id: "classic",
        name: "Classic Blue",
        swatch: "#222224",
        swatchAccent: "#409cff",
        surface: "#222224",
        surfaceHover: "#28282c",
        border: "rgba(255, 255, 255, 0.09)",
        borderHover: "rgba(255, 255, 255, 0.2)",
        fg: "#f5f5f7",
        muted: "#8e8e93",
        accent: "#409cff",
        tab: "#2a2a2e",
        iconBg: "rgba(10, 132, 255, 0.15)",
        iconFg: "#409cff",
        rule: "rgba(255, 255, 255, 0.1)",
        layer: "#171719",
        isLight: false,
      },
      {
        id: "chalk",
        name: "Chalk",
        swatch: "#eae6de",
        surface: "#eae6de",
        surfaceHover: "#f2efe9",
        border: "rgba(24, 22, 20, 0.16)",
        borderHover: "rgba(24, 22, 20, 0.3)",
        fg: "#1c1b19",
        muted: "#565149",
        accent: "#1c1b19",
        tab: "#ded9cf",
        iconBg: "rgba(24, 22, 20, 0.09)",
        iconFg: "#1c1b19",
        rule: "rgba(24, 22, 20, 0.14)",
        layer: "#cfc9be",
        isLight: true,
      },
    ),
  },
  {
    id: "tabbed",
    name: "Manila Tab",
    tagline: "Physical file folder",
    description: "Classic tabbed folder silhouette with a raised top-left ear built for color-coded organization.",
    surfaceNote: "Raised file tab · Full rainbow + pastels",
    palettes: buildFolderPalettes("tabbed", {
      id: "manila",
      name: "Classic Manila",
      swatch: "#e6cfa0",
      surface: "#e6cfa0",
      surfaceHover: "#eedab1",
      border: "rgba(58, 42, 16, 0.18)",
      borderHover: "rgba(58, 42, 16, 0.34)",
      fg: "#2a1f0c",
      muted: "#64502d",
      accent: "#2a1f0c",
      tab: "#d4ba86",
      iconBg: "rgba(42, 31, 12, 0.1)",
      iconFg: "#2a1f0c",
      rule: "rgba(42, 31, 12, 0.16)",
      layer: "#c4a870",
      isLight: true,
    }),
  },
  {
    id: "cassette",
    name: "Mixtape Case",
    tagline: "Retro label deck",
    description: "Playful jewel-case folder topped with a bold color stripe and crisp monospaced label typography.",
    surfaceNote: "Top color stripe · Mono label",
    palettes: buildFolderPalettes("cassette", {
      id: "chrome",
      name: "Studio Chrome",
      swatch: "#1c1c20",
      swatchAccent: "#f59e0b",
      surface: "#17171a",
      surfaceHover: "#1f1f24",
      border: "rgba(255, 255, 255, 0.14)",
      borderHover: "rgba(255, 255, 255, 0.28)",
      fg: "#f5f5f7",
      muted: "#a1a1aa",
      accent: "#d97706",
      tab: "#f59e0b",
      iconBg: "rgba(245, 158, 11, 0.18)",
      iconFg: "#fbbf24",
      rule: "rgba(245, 158, 11, 0.3)",
      layer: "#0e0e11",
      isLight: false,
    }),
  },
  {
    id: "binder",
    name: "Archive Binder",
    tagline: "Stitched clamshell",
    description: "Cozy cloth-bound archive box accented by an inset dashed stitching frame and warm serif title.",
    surfaceNote: "Stitched border · Serif title",
    palettes: buildFolderPalettes("binder", {
      id: "walnut",
      name: "Walnut Linen",
      swatch: "#3a312a",
      swatchAccent: "#e8dac2",
      surface: "#2d2620",
      surfaceHover: "#362e27",
      border: "rgba(232, 218, 194, 0.24)",
      borderHover: "rgba(232, 218, 194, 0.44)",
      fg: "#f5ece0",
      muted: "#c6b9a6",
      accent: "#e8dac2",
      tab: "#3d342c",
      iconBg: "rgba(232, 218, 194, 0.14)",
      iconFg: "#e8dac2",
      rule: "rgba(232, 218, 194, 0.32)",
      layer: "#1c1713",
      isLight: false,
    }),
  },
  {
    id: "stacked",
    name: "Paper Stack",
    tagline: "Layered folio",
    description: "Tactile folder resting over peeking stacked sheets so every collection feels rich and full.",
    surfaceNote: "Offset backing sheets · Depth shadow",
    palettes: buildFolderPalettes("stacked", {
      id: "slate",
      name: "Graphite Stack",
      swatch: "#2c2c32",
      swatchAccent: "#60a5fa",
      surface: "#252529",
      surfaceHover: "#2d2d33",
      border: "rgba(255, 255, 255, 0.14)",
      borderHover: "rgba(255, 255, 255, 0.28)",
      fg: "#f5f5f7",
      muted: "#9a9aa4",
      accent: "#60a5fa",
      tab: "#36363e",
      iconBg: "rgba(96, 165, 250, 0.16)",
      iconFg: "#60a5fa",
      rule: "rgba(255, 255, 255, 0.14)",
      layer: "#18181c",
      isLight: false,
    }),
  },
  {
    id: "ticket",
    name: "Studio Crate",
    tagline: "Japanese stationery",
    description: "Chunky storage crate with a thick color-block lid and a crisp dotted divider above the count.",
    surfaceNote: "Color-block lid · Dotted rule",
    palettes: buildFolderPalettes("ticket", {
      id: "sumi",
      name: "Sumi Cream",
      swatch: "#efe9dc",
      swatchAccent: "#1c1c1e",
      surface: "#f5f2eb",
      surfaceHover: "#fcfaf5",
      border: "rgba(28, 28, 30, 0.18)",
      borderHover: "rgba(28, 28, 30, 0.36)",
      fg: "#1b1a18",
      muted: "#57524a",
      accent: "#1f1f23",
      tab: "#f5f2eb",
      iconBg: "#e8e2d5",
      iconFg: "#1b1a18",
      rule: "rgba(28, 28, 30, 0.26)",
      layer: "#d6d0c4",
      isLight: true,
    }),
  },
] as const;

export type FolderThemeColorMap = Partial<Record<FolderThemeId, string>>;

const VALID_FOLDER_THEME_IDS = new Set<FolderThemeId>(FOLDER_THEMES.map((t) => t.id));

export function getFolderThemeDefinition(id: FolderThemeId): FolderThemeDefinition {
  return FOLDER_THEMES.find((t) => t.id === id) ?? FOLDER_THEMES[0];
}

export function getFolderThemePalette(themeId: FolderThemeId, colorId?: string | null): FolderThemePalette {
  const def = getFolderThemeDefinition(themeId);
  if (colorId) {
    const match = def.palettes.find((p) => p.id === colorId);
    if (match) return match;
  }
  return def.palettes[0];
}

export function getStoredFolderTheme(): FolderThemeId {
  if (typeof window === "undefined") return "default";
  try {
    const raw = window.localStorage.getItem(FOLDER_THEME_STORAGE_KEY);
    if (raw && VALID_FOLDER_THEME_IDS.has(raw as FolderThemeId)) {
      return raw as FolderThemeId;
    }
  } catch {
    // Ignore storage read errors safely.
  }
  return "default";
}

export function getStoredFolderThemeColors(): FolderThemeColorMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(FOLDER_THEME_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: FolderThemeColorMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!VALID_FOLDER_THEME_IDS.has(key as FolderThemeId) || typeof value !== "string") continue;
      const def = getFolderThemeDefinition(key as FolderThemeId);
      if (def.palettes.some((p) => p.id === value)) {
        out[key as FolderThemeId] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function applyFolderTheme(id: FolderThemeId, colorMap?: FolderThemeColorMap): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolvedColors = colorMap ?? getStoredFolderThemeColors();
  const palette = getFolderThemePalette(id, resolvedColors[id]);
  const def = getFolderThemeDefinition(id);
  const isDefault = id === "default" && palette.id === def.palettes[0].id;

  if (isDefault) {
    delete root.dataset.folderTheme;
    delete root.dataset.folderColorMode;
    for (const [, cssVar] of CSS_VAR_MAP) {
      root.style.removeProperty(cssVar);
    }
    return;
  }

  root.dataset.folderTheme = id;
  root.dataset.folderColorMode = palette.isLight ? "light" : "dark";
  for (const [prop, cssVar] of CSS_VAR_MAP) {
    const value = palette[prop];
    if (typeof value === "string") {
      root.style.setProperty(cssVar, value);
    }
  }
}

function broadcastFolderTheme(theme: FolderThemeId, colors: FolderThemeColorMap) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(FOLDER_THEME_CHANGE_EVENT, { detail: { theme, colors } }),
    );
  }
}

export function setFolderTheme(id: FolderThemeId): void {
  const safeId: FolderThemeId = VALID_FOLDER_THEME_IDS.has(id) ? id : "default";
  const colors = getStoredFolderThemeColors();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FOLDER_THEME_STORAGE_KEY, safeId);
    } catch {
      // Ignore storage write errors safely.
    }
  }
  applyFolderTheme(safeId, colors);
  broadcastFolderTheme(safeId, colors);
}

export function setFolderThemeColor(themeId: FolderThemeId, colorId: string, alsoActivate = false): FolderThemePalette {
  const def = getFolderThemeDefinition(themeId);
  const palette = def.palettes.find((p) => p.id === colorId) ?? def.palettes[0];
  const nextColors: FolderThemeColorMap = {
    ...getStoredFolderThemeColors(),
    [themeId]: palette.id,
  };
  const currentTheme = alsoActivate ? themeId : getStoredFolderTheme();

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FOLDER_THEME_COLORS_STORAGE_KEY, JSON.stringify(nextColors));
      if (alsoActivate) {
        window.localStorage.setItem(FOLDER_THEME_STORAGE_KEY, themeId);
      }
    } catch {
      // Ignore storage write errors safely.
    }
  }

  applyFolderTheme(currentTheme, nextColors);
  broadcastFolderTheme(currentTheme, nextColors);
  return palette;
}

export function cycleFolderThemeColor(themeId: FolderThemeId, direction: -1 | 1): FolderThemePalette {
  const def = getFolderThemeDefinition(themeId);
  const colors = getStoredFolderThemeColors();
  const currentId = colors[themeId] ?? def.palettes[0].id;
  const currentIndex = Math.max(
    0,
    def.palettes.findIndex((p) => p.id === currentId),
  );
  const nextIndex = (currentIndex + direction + def.palettes.length) % def.palettes.length;
  const nextPalette = def.palettes[nextIndex];
  const isAlreadyActive = getStoredFolderTheme() === themeId;
  return setFolderThemeColor(themeId, nextPalette.id, isAlreadyActive);
}

export function useFolderThemeState(): { theme: FolderThemeId; colors: FolderThemeColorMap } {
  const [state, setState] = useState<{ theme: FolderThemeId; colors: FolderThemeColorMap }>({
    theme: "default",
    colors: {},
  });

  useEffect(() => {
    const sync = () => {
      const nextTheme = getStoredFolderTheme();
      const nextColors = getStoredFolderThemeColors();
      applyFolderTheme(nextTheme, nextColors);
      setState({ theme: nextTheme, colors: nextColors });
    };
    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: FolderThemeId; colors?: FolderThemeColorMap }>).detail;
      const nextTheme =
        detail?.theme && VALID_FOLDER_THEME_IDS.has(detail.theme) ? detail.theme : getStoredFolderTheme();
      const nextColors = detail?.colors ?? getStoredFolderThemeColors();
      applyFolderTheme(nextTheme, nextColors);
      setState({ theme: nextTheme, colors: nextColors });
    };
    sync();
    window.addEventListener(FOLDER_THEME_CHANGE_EVENT, onThemeChange);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(FOLDER_THEME_CHANGE_EVENT, onThemeChange);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return state;
}
