import { useEffect, useState } from "react";

export type DesktopLayoutId =
  | "default"
  | "sidebar"
  | "topbar"
  | "split"
  | "rail";

export interface DesktopLayoutDefinition {
  id: DesktopLayoutId;
  name: string;
  tagline: string;
  description: string;
  structureNote: string;
  highlights: readonly string[];
}

export const DESKTOP_LAYOUT_STORAGE_KEY = "prompt-vault-desktop-layout";
export const DESKTOP_LAYOUT_CHANGE_EVENT = "desktop-layout-changed";
export const DESKTOP_BREAKPOINT_QUERY = "(min-width: 1024px)";

export const DESKTOP_LAYOUTS: readonly DesktopLayoutDefinition[] = [
  {
    id: "default",
    name: "Bottom Dock",
    tagline: "Current default",
    description:
      "The classic full-width canvas with the permanent three-segment bottom dock, slide-up drawer, and subtle page indicator.",
    structureNote: "Full-width canvas · Bottom drawer",
    highlights: ["Matches mobile layout", "Slide-up drawer", "Page switcher bar"],
  },
  {
    id: "sidebar",
    name: "Studio Sidebar",
    tagline: "Left workspace rail",
    description:
      "A calm desktop workstation with a persistent left navigation sidebar for views, counts, tools, and Google Drive backup.",
    structureNote: "252px left rail · Contextual header",
    highlights: ["Always-visible navigation", "Live item counts", "Direct tool access"],
  },
  {
    id: "topbar",
    name: "Command Bar",
    tagline: "Editorial top header",
    description:
      "An airy gallery led by a crisp single-row top navigation bar and a slide-over right-hand menu drawer for every option.",
    structureNote: "Top nav bar · Right slide-over menu",
    highlights: ["Maximum vertical height", "Centered 1440px canvas", "Quick slide-over tools"],
  },
  {
    id: "split",
    name: "Split Inspector",
    tagline: "Master-detail studio",
    description:
      "Built for browsing and copying fast: a slim icon rail on the left, your gallery in the center, and a live card inspector on the right.",
    structureNote: "Slim icon rail · 360px live inspector",
    highlights: ["Live card preview pane", "One-click prompt copy", "Instant favorite toggle"],
  },
  {
    id: "rail",
    name: "Floating Dock",
    tagline: "Full-bleed canvas",
    description:
      "Edge-to-edge gallery space anchored by a sleek floating navigation capsule hovering above the bottom edge with a pop-up drawer.",
    structureNote: "Edge-to-edge gallery · Floating capsule",
    highlights: ["Immersive gallery view", "Compact capsule nav", "Pop-up options drawer"],
  },
] as const;

const VALID_LAYOUT_IDS = new Set<DesktopLayoutId>(DESKTOP_LAYOUTS.map((l) => l.id));

export function getDesktopLayoutDefinition(id: DesktopLayoutId): DesktopLayoutDefinition {
  return DESKTOP_LAYOUTS.find((l) => l.id === id) ?? DESKTOP_LAYOUTS[0];
}

export function getStoredDesktopLayout(): DesktopLayoutId {
  if (typeof window === "undefined") return "default";
  try {
    const raw = window.localStorage.getItem(DESKTOP_LAYOUT_STORAGE_KEY);
    if (raw && VALID_LAYOUT_IDS.has(raw as DesktopLayoutId)) {
      return raw as DesktopLayoutId;
    }
  } catch {
    // Ignore storage read errors safely.
  }
  return "default";
}

export function applyDesktopLayoutAttribute(id: DesktopLayoutId): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (id === "default") {
    delete root.dataset.desktopLayout;
  } else {
    root.dataset.desktopLayout = id;
  }
}

export function setDesktopLayout(id: DesktopLayoutId): void {
  const safeId: DesktopLayoutId = VALID_LAYOUT_IDS.has(id) ? id : "default";
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DESKTOP_LAYOUT_STORAGE_KEY, safeId);
    } catch {
      // Ignore storage write errors safely.
    }
  }
  applyDesktopLayoutAttribute(safeId);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DESKTOP_LAYOUT_CHANGE_EVENT, { detail: { layout: safeId } }),
    );
  }
}

/**
 * Hydration-safe desktop layout state.
 * Always initializes to "default" during SSR and first client render,
 * then syncs with localStorage inside useEffect.
 */
export function useDesktopLayoutState(): DesktopLayoutId {
  const [layout, setLayout] = useState<DesktopLayoutId>("default");

  useEffect(() => {
    const sync = () => {
      const next = getStoredDesktopLayout();
      applyDesktopLayoutAttribute(next);
      setLayout(next);
    };
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ layout?: DesktopLayoutId }>).detail;
      const next =
        detail?.layout && VALID_LAYOUT_IDS.has(detail.layout)
          ? detail.layout
          : getStoredDesktopLayout();
      applyDesktopLayoutAttribute(next);
      setLayout(next);
    };
    sync();
    window.addEventListener(DESKTOP_LAYOUT_CHANGE_EVENT, onChange);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(DESKTOP_LAYOUT_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return layout;
}

/**
 * Hydration-safe media query hook locked to desktop (>= 1024px).
 * Returns false on SSR and initial render so mobile stays strictly default.
 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DESKTOP_BREAKPOINT_QUERY);
    const update = () => setIsDesktop(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return isDesktop;
}
