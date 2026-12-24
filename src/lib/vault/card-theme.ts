import { useEffect, useState } from "react";

export type CardThemeId =
  | "default"
  | "cinema"
  | "polaroid"
  | "editorial"
  | "obsidian"
  | "linen"
  | "blueprint"
  | "vinyl";

export interface CardThemePalette {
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
  meta: string;
  rule: string;
  mat: string;
  scrimStrong: string;
  scrimMid: string;
  thumbBg: string;
  isLight: boolean;
}

export interface CardThemeDefinition {
  id: CardThemeId;
  name: string;
  tagline: string;
  description: string;
  surfaceNote: string;
  palettes: readonly CardThemePalette[];
}

export const CARD_THEME_STORAGE_KEY = "prompt-vault-card-theme";
export const CARD_THEME_COLORS_STORAGE_KEY = "prompt-vault-card-theme-colors";
export const CARD_THEME_CHANGE_EVENT = "card-theme-changed";

const CSS_VAR_MAP: ReadonlyArray<readonly [keyof CardThemePalette, string]> = [
  ["surface", "--ct-surface"],
  ["surfaceHover", "--ct-surface-hover"],
  ["border", "--ct-border"],
  ["borderHover", "--ct-border-hover"],
  ["fg", "--ct-fg"],
  ["muted", "--ct-muted"],
  ["meta", "--ct-meta"],
  ["rule", "--ct-rule"],
  ["mat", "--ct-mat"],
  ["scrimStrong", "--ct-scrim-strong"],
  ["scrimMid", "--ct-scrim-mid"],
  ["thumbBg", "--ct-thumb-bg"],
];

interface HueSpec {
  id: string;
  name: string;
  /** Hue angle 0–360 */
  h: number;
  /** Rich dark swatch hex */
  richHex: string;
  /** Vivid accent / hairline hex */
  accentHex: string;
  /** Light pastel surface hex */
  pastelHex: string;
  /** Deep ink hex for light pastel surfaces */
  pastelInk: string;
  /** Muted secondary ink for light pastel surfaces */
  pastelMuted: string;
  /** Dark base background for dark themes */
  darkSurface: string;
  darkHover: string;
  darkDeep: string;
  darkFg: string;
  darkMuted: string;
  darkMeta: string;
}

const RAINBOW_SPECTRUM: readonly HueSpec[] = [
  {
    id: "red",
    name: "Red",
    h: 355,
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
    darkMeta: "#b88a91",
  },
  {
    id: "orange",
    name: "Orange",
    h: 24,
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
    darkMeta: "#b8967d",
  },
  {
    id: "yellow",
    name: "Yellow",
    h: 45,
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
    darkMeta: "#b8a678",
  },
  {
    id: "green",
    name: "Green",
    h: 152,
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
    darkMeta: "#7fae97",
  },
  {
    id: "blue",
    name: "Blue",
    h: 212,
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
    darkMeta: "#7e9ec0",
  },
  {
    id: "indigo",
    name: "Indigo",
    h: 236,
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
    darkMeta: "#8c92c2",
  },
  {
    id: "violet",
    name: "Violet",
    h: 274,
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
    darkMeta: "#a38ab8",
  },
];

const PASTEL_NAMES: Record<string, string> = {
  red: "Pastel Rose",
  orange: "Pastel Peach",
  yellow: "Pastel Butter",
  green: "Pastel Mint",
  blue: "Pastel Sky",
  indigo: "Periwinkle",
  violet: "Lavender",
};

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

function buildThemePalettes(
  themeId: CardThemeId,
  signature: CardThemePalette,
  extraNeutral?: CardThemePalette,
): CardThemePalette[] {
  const richPalettes: CardThemePalette[] = RAINBOW_SPECTRUM.map((hue) => {
    switch (themeId) {
      case "cinema":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.richHex,
          swatchAccent: hue.darkDeep,
          surface: hue.darkSurface,
          surfaceHover: hue.darkHover,
          border: hexToRgba(hue.accentHex, 0.28),
          borderHover: hexToRgba(hue.accentHex, 0.5),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          meta: hue.darkMeta,
          rule: hexToRgba(hue.accentHex, 0.22),
          mat: "transparent",
          scrimStrong: hexToRgba(hue.darkDeep, 0.96),
          scrimMid: hexToRgba(hue.darkSurface, 0.66),
          thumbBg: hue.darkDeep,
          isLight: false,
        };
      case "polaroid":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.richHex,
          surface: hue.richHex,
          surfaceHover: adjustHex(hue.richHex, 14),
          border: hexToRgba("#ffffff", 0.2),
          borderHover: hexToRgba("#ffffff", 0.36),
          fg: "#faf8f5",
          muted: hexToRgba("#ffffff", 0.84),
          meta: hexToRgba("#ffffff", 0.72),
          rule: hexToRgba("#ffffff", 0.22),
          mat: "transparent",
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: adjustHex(hue.richHex, -34),
          isLight: false,
        };
      case "editorial":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.accentHex,
          surface: "transparent",
          surfaceHover: hexToRgba(hue.accentHex, 0.06),
          border: hexToRgba(hue.accentHex, 0.52),
          borderHover: hexToRgba(hue.accentHex, 0.86),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          meta: hue.darkMeta,
          rule: hexToRgba(hue.accentHex, 0.54),
          mat: "transparent",
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: hue.darkDeep,
          isLight: false,
        };
      case "obsidian":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkDeep,
          swatchAccent: hue.accentHex,
          surface: hue.darkDeep,
          surfaceHover: hue.darkSurface,
          border: hexToRgba(hue.accentHex, 0.34),
          borderHover: hexToRgba(hue.accentHex, 0.58),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          meta: hue.darkMeta,
          rule: hexToRgba(hue.accentHex, 0.22),
          mat: hexToRgba(hue.accentHex, 0.22),
          scrimStrong: "rgba(0, 0, 0, 0.92)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: adjustHex(hue.darkDeep, -6),
          isLight: false,
        };
      case "linen":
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
          meta: hue.darkMeta,
          rule: hexToRgba(hue.pastelHex, 0.18),
          mat: hexToRgba(hue.pastelHex, 0.34),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: hue.darkDeep,
          isLight: false,
        };
      case "blueprint":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.darkSurface,
          swatchAccent: hue.accentHex,
          surface: hue.darkDeep,
          surfaceHover: hue.darkSurface,
          border: hexToRgba(hue.accentHex, 0.4),
          borderHover: hexToRgba(hue.accentHex, 0.68),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          meta: hue.darkMeta,
          rule: hexToRgba(hue.accentHex, 0.28),
          mat: hexToRgba(hue.accentHex, 0.32),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: adjustHex(hue.darkDeep, -8),
          isLight: false,
        };
      case "vinyl":
        return {
          id: hue.id,
          name: hue.name,
          swatch: hue.richHex,
          swatchAccent: "#faf8f5",
          surface: hue.richHex,
          surfaceHover: adjustHex(hue.richHex, 14),
          border: hexToRgba(hue.accentHex, 0.38),
          borderHover: hexToRgba(hue.accentHex, 0.62),
          fg: "#faf8f5",
          muted: hexToRgba("#ffffff", 0.85),
          meta: hexToRgba("#ffffff", 0.72),
          rule: adjustHex(hue.darkDeep, -6),
          mat: hexToRgba("#ffffff", 0.24),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: hue.darkDeep,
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
          borderHover: hexToRgba(hue.accentHex, 0.48),
          fg: hue.darkFg,
          muted: hue.darkMuted,
          meta: hue.darkMeta,
          rule: hexToRgba(hue.accentHex, 0.18),
          mat: "transparent",
          scrimStrong: hexToRgba(hue.darkDeep, 0.92),
          scrimMid: hexToRgba(hue.darkSurface, 0.55),
          thumbBg: hue.darkDeep,
          isLight: false,
        };
    }
  });

  const pastelPalettes: CardThemePalette[] = RAINBOW_SPECTRUM.map((hue) => {
    const pastelId = `pastel-${hue.id}`;
    const pastelName = PASTEL_NAMES[hue.id] ?? `Pastel ${hue.name}`;
    const hover = adjustHex(hue.pastelHex, 9);
    const thumbLight = adjustHex(hue.pastelHex, -20);

    switch (themeId) {
      case "cinema":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelInk,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.16),
          borderHover: hexToRgba(hue.pastelInk, 0.34),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.14),
          mat: "transparent",
          scrimStrong: hexToRgba(hue.pastelHex, 0.95),
          scrimMid: hexToRgba(hue.pastelHex, 0.72),
          thumbBg: thumbLight,
          isLight: true,
        };
      case "polaroid":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba("#ffffff", 0.28),
          borderHover: hexToRgba("#ffffff", 0.48),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.15),
          mat: "transparent",
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: thumbLight,
          isLight: true,
        };
      case "editorial":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          surface: "transparent",
          surfaceHover: hexToRgba(hue.pastelHex, 0.06),
          border: hexToRgba(hue.pastelHex, 0.56),
          borderHover: hexToRgba(hue.pastelHex, 0.88),
          fg: adjustHex(hue.pastelHex, 10),
          muted: hexToRgba(hue.pastelHex, 0.76),
          meta: hexToRgba(hue.pastelHex, 0.6),
          rule: hexToRgba(hue.pastelHex, 0.58),
          mat: "transparent",
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: hue.darkDeep,
          isLight: false,
        };
      case "obsidian":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelMuted,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.2),
          borderHover: hexToRgba(hue.pastelInk, 0.4),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.15),
          mat: hexToRgba("#ffffff", 0.55),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: thumbLight,
          isLight: true,
        };
      case "linen":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelInk,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.2),
          borderHover: hexToRgba(hue.pastelInk, 0.38),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.16),
          mat: hexToRgba(hue.pastelInk, 0.26),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: thumbLight,
          isLight: true,
        };
      case "blueprint":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelInk,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.34),
          borderHover: hexToRgba(hue.pastelInk, 0.58),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.24),
          mat: hexToRgba(hue.pastelInk, 0.28),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: thumbLight,
          isLight: true,
        };
      case "vinyl":
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          swatchAccent: hue.pastelInk,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba("#ffffff", 0.28),
          borderHover: hexToRgba("#ffffff", 0.48),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hue.pastelInk,
          mat: hexToRgba(hue.pastelInk, 0.18),
          scrimStrong: "rgba(0, 0, 0, 0.9)",
          scrimMid: "rgba(0, 0, 0, 0.55)",
          thumbBg: hue.darkDeep,
          isLight: true,
        };
      default:
        return {
          id: pastelId,
          name: pastelName,
          swatch: hue.pastelHex,
          surface: hue.pastelHex,
          surfaceHover: hover,
          border: hexToRgba(hue.pastelInk, 0.16),
          borderHover: hexToRgba(hue.pastelInk, 0.32),
          fg: hue.pastelInk,
          muted: hue.pastelMuted,
          meta: adjustHex(hue.pastelMuted, 10),
          rule: hexToRgba(hue.pastelInk, 0.14),
          mat: "transparent",
          scrimStrong: "rgba(0, 0, 0, 0.85)",
          scrimMid: "rgba(0, 0, 0, 0.45)",
          thumbBg: thumbLight,
          isLight: true,
        };
    }
  });

  return extraNeutral
    ? [signature, extraNeutral, ...richPalettes, ...pastelPalettes]
    : [signature, ...richPalettes, ...pastelPalettes];
}

export const CARD_THEMES: readonly CardThemeDefinition[] = [
  {
    id: "default",
    name: "Studio Glass",
    tagline: "Current default",
    description: "Rounded container with a subtle hairline frame and clean sans title beneath each square plate.",
    surfaceNote: "Rounded surface · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "default",
      {
        id: "graphite",
        name: "Graphite",
        swatch: "#2c2c2e",
        surface: "#2c2c2e",
        surfaceHover: "#363639",
        border: "rgba(255, 255, 255, 0.13)",
        borderHover: "rgba(255, 255, 255, 0.24)",
        fg: "#f5f5f7",
        muted: "#b8b8be",
        meta: "#8e8e93",
        rule: "rgba(255, 255, 255, 0.1)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#241f1a",
        isLight: false,
      },
      {
        id: "chalk",
        name: "Chalk",
        swatch: "#e8e5df",
        surface: "#e8e5df",
        surfaceHover: "#f1eee8",
        border: "rgba(24, 22, 20, 0.16)",
        borderHover: "rgba(24, 22, 20, 0.3)",
        fg: "#1c1b19",
        muted: "#524e47",
        meta: "#69645c",
        rule: "rgba(24, 22, 20, 0.12)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.85)",
        scrimMid: "rgba(0, 0, 0, 0.45)",
        thumbBg: "#d2cec6",
        isLight: true,
      },
    ),
  },
  {
    id: "cinema",
    name: "Cinema Poster",
    tagline: "Full-bleed frame",
    description: "Edge-to-edge poster artwork with a deep tinted scrim that lets titles float cleanly inside the frame.",
    surfaceNote: "Zero-padding plate · Full rainbow + pastels",
    palettes: buildThemePalettes("cinema", {
      id: "noir",
      name: "Noir",
      swatch: "#141418",
      swatchAccent: "#000000",
      surface: "#141418",
      surfaceHover: "#1b1b21",
      border: "rgba(255, 255, 255, 0.1)",
      borderHover: "rgba(255, 255, 255, 0.24)",
      fg: "#ffffff",
      muted: "#b8b8c0",
      meta: "#8e8e98",
      rule: "rgba(255, 255, 255, 0.1)",
      mat: "transparent",
      scrimStrong: "rgba(0, 0, 0, 0.94)",
      scrimMid: "rgba(0, 0, 0, 0.62)",
      thumbBg: "#0d0d10",
      isLight: false,
    }),
  },
  {
    id: "polaroid",
    name: "Contact Sheet",
    tagline: "Archival matte",
    description: "Tactile photo stock with a generous lower border and crisp printed caption beneath each shot.",
    surfaceNote: "Photo paper stock · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "polaroid",
      {
        id: "cream",
        name: "Warm Cream",
        swatch: "#ede8df",
        surface: "#ede8df",
        surfaceHover: "#f3efe7",
        border: "rgba(255, 255, 255, 0.24)",
        borderHover: "rgba(255, 255, 255, 0.4)",
        fg: "#1b1916",
        muted: "#524b42",
        meta: "#625a50",
        rule: "rgba(27, 25, 22, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#d8d1c5",
        isLight: true,
      },
      {
        id: "darkroom",
        name: "Darkroom",
        swatch: "#262422",
        surface: "#262422",
        surfaceHover: "#302d2a",
        border: "rgba(255, 255, 255, 0.16)",
        borderHover: "rgba(255, 255, 255, 0.3)",
        fg: "#f1ece4",
        muted: "#c2b8aa",
        meta: "#9e9487",
        rule: "rgba(255, 255, 255, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#171514",
        isLight: false,
      },
    ),
  },
  {
    id: "editorial",
    name: "Monograph Print",
    tagline: "Museum catalog",
    description: "Boxless zero-radius gallery plates set directly on the canvas with a fine dividing rule and serif title.",
    surfaceNote: "Open canvas · Full rainbow + pastels",
    palettes: buildThemePalettes("editorial", {
      id: "ivory",
      name: "Ivory Rule",
      swatch: "#f5f3ef",
      surface: "transparent",
      surfaceHover: "rgba(255, 255, 255, 0.03)",
      border: "rgba(255, 255, 255, 0.22)",
      borderHover: "rgba(255, 255, 255, 0.52)",
      fg: "#f5f3ef",
      muted: "#b8b6b0",
      meta: "#8e8d88",
      rule: "rgba(255, 255, 255, 0.22)",
      mat: "transparent",
      scrimStrong: "rgba(0, 0, 0, 0.9)",
      scrimMid: "rgba(0, 0, 0, 0.55)",
      thumbBg: "#1a1a1d",
      isLight: false,
    }),
  },
  {
    id: "obsidian",
    name: "Smoked Obsidian",
    tagline: "Precision hardware",
    description: "Deep matte bezel with a tight satin inner highlight and crisp tracked uppercase labeling.",
    surfaceNote: "Machined bezel · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "obsidian",
      {
        id: "carbon",
        name: "Carbon",
        swatch: "#0a0a0c",
        surface: "#0a0a0c",
        surfaceHover: "#101014",
        border: "rgba(255, 255, 255, 0.12)",
        borderHover: "rgba(255, 255, 255, 0.28)",
        fg: "#e8eaef",
        muted: "#9ca1ad",
        meta: "#7e838f",
        rule: "rgba(255, 255, 255, 0.1)",
        mat: "rgba(255, 255, 255, 0.08)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#050506",
        isLight: false,
      },
      {
        id: "titanium",
        name: "Titanium",
        swatch: "#262930",
        swatchAccent: "#cdd4e2",
        surface: "#1b1d22",
        surfaceHover: "#24272e",
        border: "rgba(205, 212, 226, 0.26)",
        borderHover: "rgba(220, 226, 240, 0.46)",
        fg: "#f2f4f8",
        muted: "#b8bfcc",
        meta: "#8f97a6",
        rule: "rgba(205, 212, 226, 0.16)",
        mat: "rgba(205, 212, 226, 0.14)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#111216",
        isLight: false,
      },
    ),
  },
  {
    id: "linen",
    name: "Linen Portfolio",
    tagline: "Cloth-bound book",
    description: "Woven bookcloth framing each image inside a fine museum mat with warm serif captions.",
    surfaceNote: "Cloth binding · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "linen",
      {
        id: "umber",
        name: "Raw Umber",
        swatch: "#4a4035",
        swatchAccent: "#ebdec8",
        surface: "#2b2621",
        surfaceHover: "#332d27",
        border: "rgba(235, 222, 200, 0.22)",
        borderHover: "rgba(235, 222, 200, 0.42)",
        fg: "#f2e9dc",
        muted: "#c9bfb0",
        meta: "#a89d8e",
        rule: "rgba(235, 222, 200, 0.14)",
        mat: "rgba(235, 222, 200, 0.28)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1f1b17",
        isLight: false,
      },
      {
        id: "pebble",
        name: "Pebble",
        swatch: "#41464c",
        swatchAccent: "#dee2e6",
        surface: "#282b2e",
        surfaceHover: "#32363b",
        border: "rgba(222, 226, 230, 0.24)",
        borderHover: "rgba(222, 226, 230, 0.42)",
        fg: "#f0f2f4",
        muted: "#b9bec4",
        meta: "#979da4",
        rule: "rgba(222, 226, 230, 0.14)",
        mat: "rgba(222, 226, 230, 0.28)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1b1d20",
        isLight: false,
      },
    ),
  },
  {
    id: "blueprint",
    name: "Drafting Sheet",
    tagline: "Cyanotype index",
    description: "Architectural index card lined with crisp drafting hairlines and monospaced catalog typography.",
    surfaceNote: "Drafting lines · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "blueprint",
      {
        id: "cyan",
        name: "Cyanotype",
        swatch: "#16304f",
        swatchAccent: "#74b2ff",
        surface: "#101924",
        surfaceHover: "#14202e",
        border: "rgba(116, 178, 255, 0.34)",
        borderHover: "rgba(140, 195, 255, 0.62)",
        fg: "#e2efff",
        muted: "#9ab3cc",
        meta: "#7c98b5",
        rule: "rgba(116, 178, 255, 0.24)",
        mat: "rgba(116, 178, 255, 0.26)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#0b121a",
        isLight: false,
      },
      {
        id: "vellum",
        name: "Vellum",
        swatch: "#e9eef2",
        swatchAccent: "#1c3a5c",
        surface: "#e9eef2",
        surfaceHover: "#f2f6f9",
        border: "rgba(28, 58, 92, 0.34)",
        borderHover: "rgba(28, 58, 92, 0.58)",
        fg: "#13293f",
        muted: "#48627c",
        meta: "#58728c",
        rule: "rgba(28, 58, 92, 0.22)",
        mat: "rgba(28, 58, 92, 0.24)",
        scrimStrong: "rgba(0, 0, 0, 0.85)",
        scrimMid: "rgba(0, 0, 0, 0.45)",
        thumbBg: "#d2dce4",
        isLight: true,
      },
    ),
  },
  {
    id: "vinyl",
    name: "Gatefold Sleeve",
    tagline: "Split-tone jacket",
    description: "Full-bleed upper artwork paired with a flush colored jacket strip and bold ink divider below.",
    surfaceNote: "Split-tone sleeve · Full rainbow + pastels",
    palettes: buildThemePalettes(
      "vinyl",
      {
        id: "cream",
        name: "Cream Obi",
        swatch: "#efe9dc",
        swatchAccent: "#181715",
        surface: "#efe9dc",
        surfaceHover: "#f5f0e6",
        border: "rgba(255, 255, 255, 0.16)",
        borderHover: "rgba(255, 255, 255, 0.34)",
        fg: "#181715",
        muted: "#4c463d",
        meta: "#5d564b",
        rule: "#181715",
        mat: "rgba(24, 23, 21, 0.16)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1b1a18",
        isLight: true,
      },
      {
        id: "noir",
        name: "Obi Black",
        swatch: "#161618",
        swatchAccent: "#f2efe9",
        surface: "#161618",
        surfaceHover: "#222226",
        border: "rgba(242, 239, 233, 0.24)",
        borderHover: "rgba(242, 239, 233, 0.44)",
        fg: "#f5f2ec",
        muted: "#beb8ae",
        meta: "#9a948a",
        rule: "#f2efe9",
        mat: "rgba(242, 239, 233, 0.18)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#0b0b0d",
        isLight: false,
      },
    ),
  },
] as const;

const LEGACY_COLOR_ALIASES: Record<string, string> = {
  midnight: "blue",
  forest: "green",
  espresso: "orange",
  plum: "violet",
  cobalt: "blue",
  crimson: "red",
  emerald: "green",
  amber: "yellow",
  blush: "pastel-red",
  sage: "pastel-green",
  sky: "pastel-blue",
  ochre: "pastel-yellow",
  gilt: "yellow",
  cerulean: "blue",
  terracotta: "orange",
  verdigris: "green",
  mauve: "pastel-violet",
  bronze: "orange",
  gunmetal: "blue",
  olive: "green",
  oxblood: "red",
  moss: "green",
  oxford: "indigo",
  garnet: "red",
  saddle: "orange",
  phosphor: "green",
  vermilion: "red",
  iris: "indigo",
  mustard: "yellow",
  coral: "pastel-orange",
  mint: "pastel-green",
};

export type CardThemeColorMap = Partial<Record<CardThemeId, string>>;

const VALID_THEME_IDS = new Set<CardThemeId>(CARD_THEMES.map((theme) => theme.id));

function resolvePaletteId(themeId: CardThemeId, colorId?: string | null): string | undefined {
  if (!colorId) return undefined;
  const def = getCardThemeDefinition(themeId);
  if (def.palettes.some((p) => p.id === colorId)) return colorId;
  const mapped = LEGACY_COLOR_ALIASES[colorId];
  if (mapped && def.palettes.some((p) => p.id === mapped)) return mapped;
  return undefined;
}

export function getCardThemeDefinition(id: CardThemeId): CardThemeDefinition {
  return CARD_THEMES.find((theme) => theme.id === id) ?? CARD_THEMES[0];
}

export function getThemePalette(themeId: CardThemeId, colorId?: string | null): CardThemePalette {
  const def = getCardThemeDefinition(themeId);
  const resolved = resolvePaletteId(themeId, colorId);
  if (resolved) {
    const match = def.palettes.find((p) => p.id === resolved);
    if (match) return match;
  }
  return def.palettes[0];
}

export function getStoredCardTheme(): CardThemeId {
  if (typeof window === "undefined") return "default";
  try {
    const raw = window.localStorage.getItem(CARD_THEME_STORAGE_KEY);
    if (raw && VALID_THEME_IDS.has(raw as CardThemeId)) {
      return raw as CardThemeId;
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return "default";
}

export function getStoredCardThemeColors(): CardThemeColorMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CARD_THEME_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: CardThemeColorMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!VALID_THEME_IDS.has(key as CardThemeId) || typeof value !== "string") continue;
      const resolved = resolvePaletteId(key as CardThemeId, value);
      if (resolved) {
        out[key as CardThemeId] = resolved;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function applyCardTheme(id: CardThemeId, colorMap?: CardThemeColorMap): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolvedColors = colorMap ?? getStoredCardThemeColors();
  const palette = getThemePalette(id, resolvedColors[id]);
  const def = getCardThemeDefinition(id);
  const isDefaultPalette = id === "default" && palette.id === def.palettes[0].id;

  if (isDefaultPalette) {
    delete root.dataset.cardTheme;
    delete root.dataset.cardColorMode;
    for (const [, cssVar] of CSS_VAR_MAP) {
      root.style.removeProperty(cssVar);
    }
    return;
  }

  root.dataset.cardTheme = id;
  root.dataset.cardColorMode = palette.isLight ? "light" : "dark";
  for (const [prop, cssVar] of CSS_VAR_MAP) {
    const value = palette[prop];
    if (typeof value === "string") {
      root.style.setProperty(cssVar, value);
    }
  }
}

function broadcastThemeChange(theme: CardThemeId, colors: CardThemeColorMap) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CARD_THEME_CHANGE_EVENT, { detail: { theme, colors } }),
    );
  }
}

export function setCardTheme(id: CardThemeId): void {
  const safeId: CardThemeId = VALID_THEME_IDS.has(id) ? id : "default";
  const colors = getStoredCardThemeColors();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CARD_THEME_STORAGE_KEY, safeId);
    } catch {
      // Ignore storage write failures in restricted environments.
    }
  }
  applyCardTheme(safeId, colors);
  broadcastThemeChange(safeId, colors);
}

export function setCardThemeColor(themeId: CardThemeId, colorId: string, alsoActivate = false): CardThemePalette {
  const def = getCardThemeDefinition(themeId);
  const resolved = resolvePaletteId(themeId, colorId);
  const palette = def.palettes.find((p) => p.id === resolved) ?? def.palettes[0];
  const nextColors: CardThemeColorMap = {
    ...getStoredCardThemeColors(),
    [themeId]: palette.id,
  };
  const currentTheme = alsoActivate ? themeId : getStoredCardTheme();

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CARD_THEME_COLORS_STORAGE_KEY, JSON.stringify(nextColors));
      if (alsoActivate) {
        window.localStorage.setItem(CARD_THEME_STORAGE_KEY, themeId);
      }
    } catch {
      // Ignore storage write failures in restricted environments.
    }
  }

  applyCardTheme(currentTheme, nextColors);
  broadcastThemeChange(currentTheme, nextColors);
  return palette;
}

export function cycleCardThemeColor(themeId: CardThemeId, direction: -1 | 1): CardThemePalette {
  const def = getCardThemeDefinition(themeId);
  const colors = getStoredCardThemeColors();
  const currentId = resolvePaletteId(themeId, colors[themeId]) ?? def.palettes[0].id;
  const currentIndex = Math.max(
    0,
    def.palettes.findIndex((p) => p.id === currentId),
  );
  const nextIndex = (currentIndex + direction + def.palettes.length) % def.palettes.length;
  const nextPalette = def.palettes[nextIndex];
  const isAlreadyActive = getStoredCardTheme() === themeId;
  return setCardThemeColor(themeId, nextPalette.id, isAlreadyActive);
}

export function useCardThemeState(): { theme: CardThemeId; colors: CardThemeColorMap } {
  const [state, setState] = useState<{ theme: CardThemeId; colors: CardThemeColorMap }>({
    theme: "default",
    colors: {},
  });

  useEffect(() => {
    const sync = () => {
      const nextTheme = getStoredCardTheme();
      const nextColors = getStoredCardThemeColors();
      applyCardTheme(nextTheme, nextColors);
      setState({ theme: nextTheme, colors: nextColors });
    };
    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: CardThemeId; colors?: CardThemeColorMap }>).detail;
      const nextTheme =
        detail?.theme && VALID_THEME_IDS.has(detail.theme) ? detail.theme : getStoredCardTheme();
      const nextColors = detail?.colors ?? getStoredCardThemeColors();
      applyCardTheme(nextTheme, nextColors);
      setState({ theme: nextTheme, colors: nextColors });
    };
    sync();
    window.addEventListener(CARD_THEME_CHANGE_EVENT, onThemeChange);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CARD_THEME_CHANGE_EVENT, onThemeChange);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return state;
}

export function useCardTheme(): CardThemeId {
  return useCardThemeState().theme;
}
