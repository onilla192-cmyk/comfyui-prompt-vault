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

export const CARD_THEMES: readonly CardThemeDefinition[] = [
  {
    id: "default",
    name: "Studio Glass",
    tagline: "Current default",
    description: "Rounded container with a subtle hairline frame and clean sans title beneath each square plate.",
    surfaceNote: "Rounded surface · Hairline border",
    palettes: [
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
        id: "midnight",
        name: "Midnight",
        swatch: "#1f2735",
        surface: "#1f2735",
        surfaceHover: "#283346",
        border: "rgba(130, 174, 255, 0.24)",
        borderHover: "rgba(150, 190, 255, 0.42)",
        fg: "#eef4ff",
        muted: "#b6c7e2",
        meta: "#8ea3c4",
        rule: "rgba(130, 174, 255, 0.18)",
        mat: "transparent",
        scrimStrong: "rgba(8, 16, 30, 0.92)",
        scrimMid: "rgba(8, 16, 30, 0.55)",
        thumbBg: "#141a24",
        isLight: false,
      },
      {
        id: "forest",
        name: "Pine",
        swatch: "#1d2924",
        surface: "#1d2924",
        surfaceHover: "#25362f",
        border: "rgba(124, 208, 168, 0.22)",
        borderHover: "rgba(146, 224, 186, 0.4)",
        fg: "#edf7f2",
        muted: "#b3c9bd",
        meta: "#8ca899",
        rule: "rgba(124, 208, 168, 0.16)",
        mat: "transparent",
        scrimStrong: "rgba(6, 18, 12, 0.92)",
        scrimMid: "rgba(6, 18, 12, 0.55)",
        thumbBg: "#131c18",
        isLight: false,
      },
      {
        id: "espresso",
        name: "Cocoa",
        swatch: "#2c2320",
        surface: "#2c2320",
        surfaceHover: "#382c28",
        border: "rgba(232, 192, 162, 0.22)",
        borderHover: "rgba(240, 206, 180, 0.38)",
        fg: "#f7efe8",
        muted: "#cbb9ac",
        meta: "#a39184",
        rule: "rgba(232, 192, 162, 0.16)",
        mat: "transparent",
        scrimStrong: "rgba(22, 14, 10, 0.92)",
        scrimMid: "rgba(22, 14, 10, 0.55)",
        thumbBg: "#1d1714",
        isLight: false,
      },
      {
        id: "plum",
        name: "Plum",
        swatch: "#28202f",
        surface: "#28202f",
        surfaceHover: "#34293d",
        border: "rgba(208, 168, 242, 0.22)",
        borderHover: "rgba(220, 184, 248, 0.38)",
        fg: "#f5effb",
        muted: "#c6b7d4",
        meta: "#9f8eb0",
        rule: "rgba(208, 168, 242, 0.16)",
        mat: "transparent",
        scrimStrong: "rgba(18, 10, 26, 0.92)",
        scrimMid: "rgba(18, 10, 26, 0.55)",
        thumbBg: "#1b1521",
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
    ],
  },
  {
    id: "cinema",
    name: "Cinema Poster",
    tagline: "Full-bleed frame",
    description: "Edge-to-edge poster artwork with a deep tinted scrim that lets titles float cleanly inside the frame.",
    surfaceNote: "Zero-padding plate · Overlaid title",
    palettes: [
      {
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
      },
      {
        id: "cobalt",
        name: "Cobalt",
        swatch: "#10325e",
        swatchAccent: "#05142c",
        surface: "#0b1a2e",
        surfaceHover: "#11243f",
        border: "rgba(110, 174, 255, 0.24)",
        borderHover: "rgba(138, 194, 255, 0.44)",
        fg: "#eef6ff",
        muted: "#a9c4e6",
        meta: "#7e9ec4",
        rule: "rgba(110, 174, 255, 0.2)",
        mat: "transparent",
        scrimStrong: "rgba(5, 20, 44, 0.95)",
        scrimMid: "rgba(8, 32, 64, 0.62)",
        thumbBg: "#071426",
        isLight: false,
      },
      {
        id: "crimson",
        name: "Crimson",
        swatch: "#6b1524",
        swatchAccent: "#2a070e",
        surface: "#240b10",
        surfaceHover: "#311017",
        border: "rgba(244, 128, 146, 0.24)",
        borderHover: "rgba(250, 152, 168, 0.42)",
        fg: "#fff0f2",
        muted: "#dfb2ba",
        meta: "#b88790",
        rule: "rgba(244, 128, 146, 0.2)",
        mat: "transparent",
        scrimStrong: "rgba(42, 7, 14, 0.95)",
        scrimMid: "rgba(62, 12, 22, 0.62)",
        thumbBg: "#1b060a",
        isLight: false,
      },
      {
        id: "emerald",
        name: "Jade",
        swatch: "#0d4a3a",
        swatchAccent: "#041c16",
        surface: "#081f1a",
        surfaceHover: "#0e2b24",
        border: "rgba(104, 214, 180, 0.24)",
        borderHover: "rgba(130, 228, 198, 0.42)",
        fg: "#ebfff8",
        muted: "#aad6c8",
        meta: "#7cb0a0",
        rule: "rgba(104, 214, 180, 0.2)",
        mat: "transparent",
        scrimStrong: "rgba(4, 28, 22, 0.95)",
        scrimMid: "rgba(8, 42, 34, 0.62)",
        thumbBg: "#051713",
        isLight: false,
      },
      {
        id: "amber",
        name: "Tungsten",
        swatch: "#6a4112",
        swatchAccent: "#261605",
        surface: "#221608",
        surfaceHover: "#2f1f0c",
        border: "rgba(242, 188, 108, 0.26)",
        borderHover: "rgba(250, 204, 130, 0.44)",
        fg: "#fff4e2",
        muted: "#dcc4a0",
        meta: "#b39972",
        rule: "rgba(242, 188, 108, 0.2)",
        mat: "transparent",
        scrimStrong: "rgba(38, 22, 5, 0.95)",
        scrimMid: "rgba(58, 34, 10, 0.6)",
        thumbBg: "#191005",
        isLight: false,
      },
      {
        id: "violet",
        name: "Dusk",
        swatch: "#41236b",
        swatchAccent: "#1a0c30",
        surface: "#170e28",
        surfaceHover: "#211438",
        border: "rgba(182, 146, 250, 0.26)",
        borderHover: "rgba(200, 168, 255, 0.44)",
        fg: "#f4eeff",
        muted: "#c6b4e6",
        meta: "#9a87bc",
        rule: "rgba(182, 146, 250, 0.2)",
        mat: "transparent",
        scrimStrong: "rgba(26, 12, 48, 0.95)",
        scrimMid: "rgba(40, 18, 70, 0.62)",
        thumbBg: "#11091f",
        isLight: false,
      },
    ],
  },
  {
    id: "polaroid",
    name: "Contact Sheet",
    tagline: "Archival matte",
    description: "Tactile photo stock with a generous lower border and crisp printed caption beneath each shot.",
    surfaceNote: "Photo paper stock · Generous base",
    palettes: [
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
        id: "blush",
        name: "Dusty Rose",
        swatch: "#eedde0",
        surface: "#eedde0",
        surfaceHover: "#f5e7ea",
        border: "rgba(255, 255, 255, 0.24)",
        borderHover: "rgba(255, 255, 255, 0.42)",
        fg: "#26161a",
        muted: "#5e454b",
        meta: "#6e5359",
        rule: "rgba(38, 22, 26, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#dac7ca",
        isLight: true,
      },
      {
        id: "sage",
        name: "Sage Paper",
        swatch: "#dde5dc",
        surface: "#dde5dc",
        surfaceHover: "#e6ede5",
        border: "rgba(255, 255, 255, 0.24)",
        borderHover: "rgba(255, 255, 255, 0.42)",
        fg: "#172219",
        muted: "#465748",
        meta: "#556857",
        rule: "rgba(23, 34, 25, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#c7d1c6",
        isLight: true,
      },
      {
        id: "sky",
        name: "Powder Blue",
        swatch: "#dce6f0",
        surface: "#dce6f0",
        surfaceHover: "#e6eef7",
        border: "rgba(255, 255, 255, 0.24)",
        borderHover: "rgba(255, 255, 255, 0.42)",
        fg: "#13202e",
        muted: "#435568",
        meta: "#52667a",
        rule: "rgba(19, 32, 46, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#c4d1de",
        isLight: true,
      },
      {
        id: "ochre",
        name: "Sunlit Sand",
        swatch: "#f0e6c8",
        surface: "#f0e6c8",
        surfaceHover: "#f6eed6",
        border: "rgba(255, 255, 255, 0.28)",
        borderHover: "rgba(255, 255, 255, 0.44)",
        fg: "#262010",
        muted: "#5c5236",
        meta: "#6b6041",
        rule: "rgba(38, 32, 16, 0.14)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#d9cfa9",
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
    ],
  },
  {
    id: "editorial",
    name: "Monograph Print",
    tagline: "Museum catalog",
    description: "Boxless zero-radius gallery plates set directly on the canvas with a fine dividing rule and serif title.",
    surfaceNote: "Open canvas · Tinted hairline rule",
    palettes: [
      {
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
      },
      {
        id: "gilt",
        name: "Gilt Gold",
        swatch: "#deb874",
        surface: "transparent",
        surfaceHover: "rgba(222, 184, 116, 0.05)",
        border: "rgba(222, 184, 116, 0.5)",
        borderHover: "rgba(238, 200, 132, 0.84)",
        fg: "#f6ead4",
        muted: "#ccb894",
        meta: "#a49170",
        rule: "rgba(222, 184, 116, 0.5)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1c1914",
        isLight: false,
      },
      {
        id: "cerulean",
        name: "Gallery Blue",
        swatch: "#6eaef2",
        surface: "transparent",
        surfaceHover: "rgba(110, 174, 242, 0.05)",
        border: "rgba(110, 174, 242, 0.5)",
        borderHover: "rgba(138, 196, 255, 0.82)",
        fg: "#e8f2ff",
        muted: "#a4c0de",
        meta: "#7c9aba",
        rule: "rgba(110, 174, 242, 0.5)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#141a21",
        isLight: false,
      },
      {
        id: "terracotta",
        name: "Sienna Clay",
        swatch: "#e08a6c",
        surface: "transparent",
        surfaceHover: "rgba(224, 138, 108, 0.05)",
        border: "rgba(224, 138, 108, 0.5)",
        borderHover: "rgba(240, 158, 128, 0.84)",
        fg: "#fae8e0",
        muted: "#d1aa9a",
        meta: "#a98273",
        rule: "rgba(224, 138, 108, 0.5)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1f1714",
        isLight: false,
      },
      {
        id: "verdigris",
        name: "Verdigris",
        swatch: "#82c4a6",
        surface: "transparent",
        surfaceHover: "rgba(130, 196, 166, 0.05)",
        border: "rgba(130, 196, 166, 0.5)",
        borderHover: "rgba(154, 216, 188, 0.82)",
        fg: "#e7f5ee",
        muted: "#a4c7b7",
        meta: "#7ea191",
        rule: "rgba(130, 196, 166, 0.5)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#141c18",
        isLight: false,
      },
      {
        id: "mauve",
        name: "Dusty Mauve",
        swatch: "#da9ab2",
        surface: "transparent",
        surfaceHover: "rgba(218, 154, 178, 0.05)",
        border: "rgba(218, 154, 178, 0.5)",
        borderHover: "rgba(234, 174, 196, 0.82)",
        fg: "#f8e9ef",
        muted: "#cca4b3",
        meta: "#a67e8d",
        rule: "rgba(218, 154, 178, 0.5)",
        mat: "transparent",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1f161a",
        isLight: false,
      },
    ],
  },
  {
    id: "obsidian",
    name: "Smoked Obsidian",
    tagline: "Precision hardware",
    description: "Deep matte bezel with a tight satin inner highlight and crisp tracked uppercase labeling.",
    surfaceNote: "Machined bezel · Tracked caps",
    palettes: [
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
      {
        id: "bronze",
        name: "Bronze",
        swatch: "#4a3824",
        swatchAccent: "#dab080",
        surface: "#17120e",
        surfaceHover: "#211913",
        border: "rgba(218, 176, 128, 0.3)",
        borderHover: "rgba(232, 194, 148, 0.5)",
        fg: "#f5e6d2",
        muted: "#c7b095",
        meta: "#a38d72",
        rule: "rgba(218, 176, 128, 0.2)",
        mat: "rgba(218, 176, 128, 0.16)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#0e0b08",
        isLight: false,
      },
      {
        id: "gunmetal",
        name: "Steel Blue",
        swatch: "#1a283d",
        swatchAccent: "#76aef5",
        surface: "#0c121b",
        surfaceHover: "#131c29",
        border: "rgba(118, 174, 245, 0.3)",
        borderHover: "rgba(144, 192, 255, 0.5)",
        fg: "#e4efff",
        muted: "#9bb7d9",
        meta: "#7a95b8",
        rule: "rgba(118, 174, 245, 0.2)",
        mat: "rgba(118, 174, 245, 0.16)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#070b11",
        isLight: false,
      },
      {
        id: "olive",
        name: "Field Olive",
        swatch: "#2e3524",
        swatchAccent: "#a8ba80",
        surface: "#121510",
        surfaceHover: "#1b2017",
        border: "rgba(168, 186, 128, 0.28)",
        borderHover: "rgba(190, 208, 148, 0.48)",
        fg: "#edf2e4",
        muted: "#b5bfa3",
        meta: "#929c81",
        rule: "rgba(168, 186, 128, 0.18)",
        mat: "rgba(168, 186, 128, 0.15)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#0a0d09",
        isLight: false,
      },
      {
        id: "oxblood",
        name: "Oxblood",
        swatch: "#471c25",
        swatchAccent: "#d88090",
        surface: "#180d10",
        surfaceHover: "#241317",
        border: "rgba(216, 128, 144, 0.3)",
        borderHover: "rgba(232, 150, 166, 0.5)",
        fg: "#f8e6ea",
        muted: "#c99ea7",
        meta: "#a37a83",
        rule: "rgba(216, 128, 144, 0.2)",
        mat: "rgba(216, 128, 144, 0.16)",
        scrimStrong: "rgba(0, 0, 0, 0.92)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#10080a",
        isLight: false,
      },
    ],
  },
  {
    id: "linen",
    name: "Linen Portfolio",
    tagline: "Cloth-bound book",
    description: "Woven bookcloth framing each image inside a fine museum mat with warm serif captions.",
    surfaceNote: "Cloth binding · Framed mat",
    palettes: [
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
        id: "moss",
        name: "Moss Cloth",
        swatch: "#324435",
        swatchAccent: "#d2e2cc",
        surface: "#222a23",
        surfaceHover: "#2a352c",
        border: "rgba(210, 226, 204, 0.24)",
        borderHover: "rgba(210, 226, 204, 0.44)",
        fg: "#ecf3ea",
        muted: "#b7c4b4",
        meta: "#95a592",
        rule: "rgba(210, 226, 204, 0.15)",
        mat: "rgba(210, 226, 204, 0.3)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#171d18",
        isLight: false,
      },
      {
        id: "oxford",
        name: "Oxford Navy",
        swatch: "#283650",
        swatchAccent: "#cad8ee",
        surface: "#1c2330",
        surfaceHover: "#242d3e",
        border: "rgba(202, 216, 238, 0.24)",
        borderHover: "rgba(202, 216, 238, 0.44)",
        fg: "#e9f0fa",
        muted: "#b0bed1",
        meta: "#8c9db5",
        rule: "rgba(202, 216, 238, 0.15)",
        mat: "rgba(202, 216, 238, 0.3)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#131822",
        isLight: false,
      },
      {
        id: "garnet",
        name: "Garnet",
        swatch: "#562c34",
        swatchAccent: "#eeccd0",
        surface: "#331e22",
        surfaceHover: "#3e2429",
        border: "rgba(238, 204, 208, 0.24)",
        borderHover: "rgba(238, 204, 208, 0.44)",
        fg: "#f6e9eb",
        muted: "#c9aeb2",
        meta: "#ab8d92",
        rule: "rgba(238, 204, 208, 0.15)",
        mat: "rgba(238, 204, 208, 0.28)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#221417",
        isLight: false,
      },
      {
        id: "saddle",
        name: "Saddle Ochre",
        swatch: "#5c482c",
        swatchAccent: "#f0dcb4",
        surface: "#352b1e",
        surfaceHover: "#413525",
        border: "rgba(240, 220, 180, 0.26)",
        borderHover: "rgba(240, 220, 180, 0.46)",
        fg: "#f7efdf",
        muted: "#c9bb9e",
        meta: "#a8997b",
        rule: "rgba(240, 220, 180, 0.16)",
        mat: "rgba(240, 220, 180, 0.3)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#241d14",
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
    ],
  },
  {
    id: "blueprint",
    name: "Drafting Sheet",
    tagline: "Cyanotype index",
    description: "Architectural index card lined with crisp drafting hairlines and monospaced catalog typography.",
    surfaceNote: "Drafting lines · Mono caption",
    palettes: [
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
        id: "phosphor",
        name: "Phosphor",
        swatch: "#12382b",
        swatchAccent: "#68e0ae",
        surface: "#0e1b17",
        surfaceHover: "#132620",
        border: "rgba(104, 224, 174, 0.32)",
        borderHover: "rgba(130, 238, 192, 0.58)",
        fg: "#e2fff3",
        muted: "#8ec2ae",
        meta: "#6fa38f",
        rule: "rgba(104, 224, 174, 0.22)",
        mat: "rgba(104, 224, 174, 0.25)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#08120f",
        isLight: false,
      },
      {
        id: "amber",
        name: "Draft Amber",
        swatch: "#473212",
        swatchAccent: "#f5ba5c",
        surface: "#1c160c",
        surfaceHover: "#261e10",
        border: "rgba(245, 186, 92, 0.36)",
        borderHover: "rgba(255, 206, 120, 0.62)",
        fg: "#fff2dc",
        muted: "#ccb084",
        meta: "#a88f67",
        rule: "rgba(245, 186, 92, 0.24)",
        mat: "rgba(245, 186, 92, 0.26)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#120e07",
        isLight: false,
      },
      {
        id: "vermilion",
        name: "Vermilion",
        swatch: "#4a1e20",
        swatchAccent: "#f28282",
        surface: "#1e1112",
        surfaceHover: "#291718",
        border: "rgba(242, 130, 130, 0.34)",
        borderHover: "rgba(250, 156, 156, 0.6)",
        fg: "#ffe9e9",
        muted: "#c99898",
        meta: "#a87878",
        rule: "rgba(242, 130, 130, 0.24)",
        mat: "rgba(242, 130, 130, 0.26)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#140b0c",
        isLight: false,
      },
      {
        id: "iris",
        name: "Blueprint Iris",
        swatch: "#2c2252",
        swatchAccent: "#b09aff",
        surface: "#161224",
        surfaceHover: "#1f1933",
        border: "rgba(176, 154, 255, 0.34)",
        borderHover: "rgba(198, 180, 255, 0.6)",
        fg: "#efeaff",
        muted: "#b0a3d4",
        meta: "#8f82b5",
        rule: "rgba(176, 154, 255, 0.24)",
        mat: "rgba(176, 154, 255, 0.26)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#0e0b18",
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
    ],
  },
  {
    id: "vinyl",
    name: "Gatefold Sleeve",
    tagline: "Split-tone jacket",
    description: "Full-bleed upper artwork paired with a flush colored jacket strip and bold ink divider below.",
    surfaceNote: "Split-tone sleeve · Colored band",
    palettes: [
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
        id: "mustard",
        name: "Mustard",
        swatch: "#ebd27a",
        swatchAccent: "#1d180a",
        surface: "#ebd27a",
        surfaceHover: "#f2dc8e",
        border: "rgba(255, 240, 190, 0.28)",
        borderHover: "rgba(255, 245, 210, 0.48)",
        fg: "#1d180a",
        muted: "#4f4420",
        meta: "#5f5228",
        rule: "#1d180a",
        mat: "rgba(29, 24, 10, 0.18)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1b1810",
        isLight: true,
      },
      {
        id: "coral",
        name: "Coral",
        swatch: "#eb9d86",
        swatchAccent: "#24110c",
        surface: "#eb9d86",
        surfaceHover: "#f2ab96",
        border: "rgba(255, 210, 196, 0.26)",
        borderHover: "rgba(255, 224, 214, 0.46)",
        fg: "#24110c",
        muted: "#573024",
        meta: "#663a2c",
        rule: "#24110c",
        mat: "rgba(36, 17, 12, 0.18)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#1c120f",
        isLight: true,
      },
      {
        id: "mint",
        name: "Studio Mint",
        swatch: "#c6e3d4",
        swatchAccent: "#10241b",
        surface: "#c6e3d4",
        surfaceHover: "#d4ece0",
        border: "rgba(210, 240, 224, 0.26)",
        borderHover: "rgba(224, 248, 236, 0.46)",
        fg: "#10241b",
        muted: "#325444",
        meta: "#3e6452",
        rule: "#10241b",
        mat: "rgba(16, 36, 27, 0.18)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#111a16",
        isLight: true,
      },
      {
        id: "sky",
        name: "Verve Sky",
        swatch: "#bdd6ec",
        swatchAccent: "#0e2030",
        surface: "#bdd6ec",
        surfaceHover: "#cde1f3",
        border: "rgba(202, 226, 248, 0.26)",
        borderHover: "rgba(220, 238, 252, 0.46)",
        fg: "#0e2030",
        muted: "#304d66",
        meta: "#3d5c78",
        rule: "#0e2030",
        mat: "rgba(14, 32, 48, 0.18)",
        scrimStrong: "rgba(0, 0, 0, 0.9)",
        scrimMid: "rgba(0, 0, 0, 0.55)",
        thumbBg: "#101820",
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
    ],
  },
] as const;

export type CardThemeColorMap = Partial<Record<CardThemeId, string>>;

const VALID_THEME_IDS = new Set<CardThemeId>(CARD_THEMES.map((theme) => theme.id));

export function getCardThemeDefinition(id: CardThemeId): CardThemeDefinition {
  return CARD_THEMES.find((theme) => theme.id === id) ?? CARD_THEMES[0];
}

export function getThemePalette(themeId: CardThemeId, colorId?: string | null): CardThemePalette {
  const def = getCardThemeDefinition(themeId);
  if (colorId) {
    const match = def.palettes.find((p) => p.id === colorId);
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
      const def = getCardThemeDefinition(key as CardThemeId);
      if (def.palettes.some((p) => p.id === value)) {
        out[key as CardThemeId] = value;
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
  const palette = def.palettes.find((p) => p.id === colorId) ?? def.palettes[0];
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
  const currentId = colors[themeId] ?? def.palettes[0].id;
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
