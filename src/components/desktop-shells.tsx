import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  CheckSquare,
  Copy,
  Database,
  Download,
  ExternalLink,
  Film,
  Folder as FolderIcon,
  HardDrive,
  Home,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Menu,
  Monitor,
  Palette,
  Star,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import { isVideoMime } from "@/lib/vault/db";
import { useCulledBlobUrl, useMediaInView } from "@/lib/vault/media-culling";
import { getCardThemeDefinition, useCardThemeState } from "@/lib/vault/card-theme";
import {
  getDesktopLayoutDefinition,
  type DesktopLayoutId,
} from "@/lib/vault/desktop-layout";
import { useLibraryFolderCardIds } from "@/lib/vault/library-folder-refs";
import { normalizeLoras } from "@/lib/vault/lora-models";
import { allCards, useVault, visibleVaultCards } from "@/lib/vault/store";
import { LIBRARY_FOLDERS_KEY, type VaultItem } from "@/lib/vault/types";
import { LibrarySelectPill } from "./library-command-pill";

export type WorkspaceMode = "vault" | "blank" | "favorites" | "presets";

export interface DesktopWorkspaceActions {
  onOpenImport: () => void;
  onOpenExport: () => void;
  onOpenDrive: (tab: "backup" | "restore") => void;
  onOpenCardThemes: () => void;
  onOpenDesktopLayouts: () => void;
  onOpenStorageViewer: () => void;
  onOpenClearConfirm: () => void;
}

function readFolderCount(): number {
  try {
    const raw = window.localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function useLiveCounts() {
  const datasets = useVault((s) => s.datasets);
  const presets = useVault((s) => s.presets);
  const folderedCardIds = useLibraryFolderCardIds();
  const [folderCount, setFolderCount] = useState(0);

  useEffect(() => {
    const sync = () => setFolderCount(readFolderCount());
    sync();
    window.addEventListener("library-folders-updated", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("library-folders-updated", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return useMemo(() => {
    const mainCount = visibleVaultCards(datasets, false).filter((item) => !folderedCardIds.has(item.id)).length;
    const favCount = visibleVaultCards(datasets, true).length;
    const totalCards = allCards(datasets).length;
    const presetCount = presets.length;
    return { mainCount, favCount, folderCount, totalCards, presetCount };
  }, [datasets, folderCount, folderedCardIds, presets.length]);
}

async function copyPromptSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function getModeTitle(mode: WorkspaceMode): string {
  switch (mode) {
    case "blank":
      return "Folder Category";
    case "favorites":
      return "Favorites";
    case "presets":
      return "Presets";
    default:
      return "Main Page";
  }
}

function InspectorMedia({ item }: { item: VaultItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const media = item.images[0];
  const isVideo = isVideoMime(media?.mimeType);
  const key = isVideo ? media?.posterKey : media?.cacheKey;
  const inView = useMediaInView(ref, { enabled: Boolean(key) });
  const url = useCulledBlobUrl(key, inView);
  const videoPromptCount = item.videoPrompts
    ? [item.videoPrompts[0], item.videoPrompts[1], item.videoPrompts[2]].filter(
        (entry) => typeof entry === "string" && entry.trim().length > 0,
      ).length
    : 0;
  const loraCount = normalizeLoras(item.loras).length;

  return (
    <div
      ref={ref}
      className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-white/[0.1] bg-[#161619]"
    >
      {url ? (
        <img src={url} alt="" decoding="async" className="block h-full w-full object-cover" />
      ) : (
        <span className="preset-image-placeholder absolute inset-0">
          {isVideo ? <Film aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}
        </span>
      )}
      {isVideo ? (
        <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[10.5px] font-medium text-[#f5f5f7]">
          <Film className="size-3" />
          <span>MP4</span>
        </span>
      ) : null}
      {loraCount > 0 || videoPromptCount > 0 ? (
        <div className="absolute right-2.5 bottom-2.5 flex items-center gap-1">
          {loraCount > 0 ? (
            <span
              title={`${loraCount} LoRA model${loraCount === 1 ? "" : "s"}`}
              aria-label={`${loraCount} LoRA model${loraCount === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-1 rounded-md border border-[#c084fc]/50 bg-black/78 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#d8b4fe] shadow-[0_2px_8px_rgba(0,0,0,0.45)] backdrop-blur-xs"
            >
              <BookOpen className="size-3 shrink-0" />
              <span className="tabular-nums">{loraCount}</span>
            </span>
          ) : null}
          {videoPromptCount > 0 ? (
            <span
              title={`${videoPromptCount} video prompt${videoPromptCount === 1 ? "" : "s"}`}
              aria-label={`${videoPromptCount} video prompt${videoPromptCount === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-1 rounded-md border border-[#0a84ff]/50 bg-black/78 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#70b8ff] shadow-[0_2px_8px_rgba(0,0,0,0.45)] backdrop-blur-xs"
            >
              <Video className="size-3 shrink-0" />
              <span className="tabular-nums">{videoPromptCount}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SplitInspectorPane({
  inspectedId,
  onSelectInspect,
}: {
  inspectedId: string | null;
  onSelectInspect: (id: string) => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const setScreen = useVault((s) => s.setScreen);
  const toggleCardFavorite = useVault((s) => s.toggleCardFavorite);
  const toast = useVault((s) => s.toast);
  const counts = useLiveCounts();
  const [copied, setCopied] = useState(false);

  const cards = useMemo(() => allCards(datasets), [datasets]);
  const activeItem = useMemo(() => {
    if (inspectedId) {
      const match = cards.find((c) => c.id === inspectedId);
      if (match) return match;
    }
    return cards[0] ?? null;
  }, [cards, inspectedId]);

  useEffect(() => {
    setCopied(false);
  }, [activeItem?.id]);

  function handleCopy() {
    if (!activeItem) return;
    const text = activeItem.prompt || "";
    if (!text.trim()) {
      toast("This card has no prompt text yet.", true);
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
    void copyPromptSafe(text).then((ok) => {
      if (!ok) {
        setCopied(false);
        toast("Could not copy prompt.", true);
        return;
      }
      toast("Prompt copied.");
    });
  }

  return (
    <aside
      aria-label="Card inspector"
      className="flex h-full w-[340px] shrink-0 flex-col border-l border-white/[0.1] bg-[#161619] xl:w-[376px]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-5">
        <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">
          Inspector
        </span>
        <span className="text-[12px] tabular-nums text-[#8e8e93]">
          {counts.totalCards} total
        </span>
      </div>

      {activeItem ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
          <InspectorMedia item={activeItem} />

          <div className="mt-4">
            <h2 className="text-[17px] leading-snug font-semibold tracking-[-0.02em] text-white">
              {activeItem.name || "Untitled"}
            </h2>
            <p className="mt-1 text-[12px] text-[#8e8e93]">
              {activeItem.fromPreset ? "From preset" : "Library card"}
              {activeItem.favorited ? " · Favorite" : ""}
              {activeItem.images.length > 0 ? ` · ${activeItem.images.length} media` : ""}
            </p>
          </div>

          <div className="mt-4 flex-1">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#8e8e93]">
              Prompt
            </p>
            <div className="max-h-[260px] overflow-y-auto rounded-xl border border-white/[0.08] bg-[#1e1e22] p-3.5 text-[13px] leading-relaxed whitespace-pre-wrap text-[#e5e5ea]">
              {activeItem.prompt?.trim() ? (
                activeItem.prompt
              ) : (
                <span className="text-[#787880]">No prompt text added yet.</span>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 pt-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0a84ff] px-3.5 text-[13px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#2994ff]"
              >
                {copied ? <Check className="size-4 shrink-0" /> : <Copy className="size-4 shrink-0" />}
                <span>{copied ? "Copied" : "Copy prompt"}</span>
              </button>
              <button
                type="button"
                aria-label={activeItem.favorited ? "Remove from favorites" : "Add to favorites"}
                aria-pressed={!!activeItem.favorited}
                onClick={() => toggleCardFavorite(activeItem.id)}
                className={`grid size-10 shrink-0 place-items-center rounded-xl border transition-colors ${
                  activeItem.favorited
                    ? "border-[#f5c542]/45 bg-[#f5c542]/16 text-[#f5c542]"
                    : "border-white/[0.12] bg-[#242428] text-[#c7c7cc] hover:bg-[#2e2e33] hover:text-white"
                }`}
              >
                <Star className={`size-4${activeItem.favorited ? " fill-current" : ""}`} />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setScreen({ name: "card", id: activeItem.id })}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#242428] px-3.5 text-[13px] font-medium whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-[#2e2e33]"
            >
              <ExternalLink className="size-3.5 shrink-0 text-[#98989f]" />
              <span>Open full editor</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <ImageIcon className="size-7 text-[#6e6e73]" />
          <p className="mt-3 text-sm font-medium text-[#d1d1d6]">Nothing to inspect yet</p>
          <p className="mt-1 text-xs leading-relaxed text-[#8e8e93]">
            Create a card and hover over it to preview and copy its prompt right here.
          </p>
        </div>
      )}

      {cards.length > 1 ? (
        <div className="shrink-0 border-t border-white/[0.08] px-5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#8e8e93]">
            <span>Quick switch</span>
            <span className="tabular-nums">
              {cards.findIndex((c) => c.id === activeItem?.id) + 1}/{cards.length}
            </span>
          </div>
          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
            {cards.slice(0, 6).map((card) => {
              const isCurrent = card.id === activeItem?.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onSelectInspect(card.id)}
                  className={`max-w-[116px] shrink-0 truncate rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    isCurrent
                      ? "border-[#0a84ff]/50 bg-[#0a84ff]/16 text-white"
                      : "border-white/[0.08] bg-[#222226] text-[#a1a1aa] hover:border-white/[0.2] hover:text-white"
                  }`}
                >
                  {card.name || "Untitled"}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </aside>
  );
}

export function DesktopShell({
  layout,
  mode,
  drawerMenu,
  drawerOpen,
  setDrawerOpen,
  actions,
  children,
}: {
  layout: Exclude<DesktopLayoutId, "default">;
  mode: WorkspaceMode;
  drawerMenu: ReactNode;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  actions: DesktopWorkspaceActions;
  children: ReactNode;
}) {
  const setScreen = useVault((s) => s.setScreen);
  const grid = useVault((s) => !!s.layouts.library);
  const toggleLayout = useVault((s) => s.toggleLayout);
  const selectMode = useVault((s) => s.selectMode);
  const toggleSelect = useVault((s) => s.toggleSelect);
  const cardTheme = useCardThemeState().theme;
  const counts = useLiveCounts();
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const closeDrawer = () => setDrawerOpen(false);

  const navigate = (target: WorkspaceMode) => {
    closeDrawer();
    if (target === "vault") setScreen({ name: "vault" });
    else if (target === "blank") setScreen({ name: "blank" });
    else if (target === "favorites") setScreen({ name: "favorites" });
    else setScreen({ name: "presets" });
  };

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, setDrawerOpen]);

  // In Split Inspector mode, hovering over any card row updates the right inspector seamlessly
  const handleCanvasPointerOver = (event: React.MouseEvent<HTMLDivElement>) => {
    if (layout !== "split") return;
    const target = event.target as HTMLElement | null;
    const cardEl = target?.closest("[data-card-id]") as HTMLElement | null;
    const nextId = cardEl?.dataset.cardId;
    if (nextId && nextId !== inspectedId) {
      setInspectedId(nextId);
    }
  };

  const navItems: Array<{
    id: WorkspaceMode;
    label: string;
    shortLabel: string;
    icon: typeof Home;
    count: number;
  }> = [
    { id: "vault", label: "Main Page", shortLabel: "Main Page", icon: Home, count: counts.mainCount },
    { id: "blank", label: "Folder Category", shortLabel: "Folders", icon: FolderIcon, count: counts.folderCount },
    { id: "favorites", label: "Favorites", shortLabel: "Favorites", icon: Star, count: counts.favCount },
    { id: "presets", label: "Presets", shortLabel: "Presets", icon: Layers, count: counts.presetCount },
  ];

  // Right slide-over options drawer shared by Command Bar & Split Inspector
  const slideOverDrawer = (
    <>
      <div
        aria-hidden={!drawerOpen}
        onClick={closeDrawer}
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 ${
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <aside
        role="dialog"
        aria-label="Menu"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        className={`fixed top-0 right-0 bottom-0 z-40 flex w-[min(25rem,92vw)] flex-col border-l border-white/[0.12] bg-[#1c1c1e]/98 shadow-[-20px_0_48px_rgba(0,0,0,0.55)] backdrop-blur-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          drawerOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.1] px-5">
          <span className="text-[14px] font-semibold text-white">Menu</span>
          <button
            type="button"
            aria-label="Close menu"
            onClick={closeDrawer}
            className="grid size-8 place-items-center rounded-lg text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {drawerMenu}
        </div>
      </aside>
    </>
  );

  // 1. STUDIO SIDEBAR
  if (layout === "sidebar") {
    return (
      <div className="flex h-full min-h-0 w-full overflow-hidden bg-[#111113]">
        <aside
          aria-label="Workspace navigation"
          className="flex h-full w-[252px] shrink-0 flex-col border-r border-white/[0.09] bg-[#161619]"
        >
          <div className="flex h-14 shrink-0 items-center border-b border-white/[0.08] px-5">
            <span className="truncate text-[16px] font-semibold tracking-[-0.025em] whitespace-nowrap text-white">
              Prompt Vault
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
            {/* Primary Navigation */}
            <nav aria-label="Primary views" className="space-y-1">
              <p className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#787880]">
                Library
              </p>
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => navigate(item.id)}
                    className={`flex h-9 w-full items-center justify-between rounded-xl px-2.5 text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-[#0a84ff]/16 text-white ring-1 ring-inset ring-[#0a84ff]/35"
                        : "text-[#b4b4bc] hover:bg-white/[0.05] hover:text-white"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`size-4 shrink-0 ${
                          active
                            ? item.id === "favorites"
                              ? "fill-current text-[#f5c542]"
                              : "text-[#409cff]"
                            : "text-[#8e8e93]"
                        }`}
                      />
                      <span className="truncate whitespace-nowrap">{item.label}</span>
                    </span>
                    <span className="shrink-0 pl-2 text-[11.5px] tabular-nums text-[#787880]">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Appearance */}
            <div className="space-y-1 border-t border-white/[0.07] pt-4">
              <p className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#787880]">
                Customize
              </p>
              <button
                type="button"
                onClick={actions.onOpenCardThemes}
                className="flex h-9 w-full items-center justify-between rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Palette className="size-4 shrink-0 text-[#8e8e93]" />
                  <span className="truncate whitespace-nowrap">Card Themes</span>
                </span>
                <span className="max-w-[78px] shrink-0 truncate pl-2 text-[11px] font-normal text-[#787880]">
                  {getCardThemeDefinition(cardTheme).name}
                </span>
              </button>
              <button
                type="button"
                onClick={actions.onOpenDesktopLayouts}
                className="flex h-9 w-full items-center justify-between rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Monitor className="size-4 shrink-0 text-[#8e8e93]" />
                  <span className="truncate whitespace-nowrap">Desktop Layouts</span>
                </span>
                <span className="max-w-[74px] shrink-0 truncate pl-2 text-[11px] font-normal text-[#787880]">
                  {getDesktopLayoutDefinition(layout).name.split(" ")[0]}
                </span>
              </button>
            </div>

            {/* Data & Backup */}
            <div className="space-y-1 border-t border-white/[0.07] pt-4">
              <p className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#787880]">
                Data & Backup
              </p>
              <button
                type="button"
                onClick={() => actions.onOpenDrive("backup")}
                className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <HardDrive className="size-4 shrink-0 text-[#8e8e93]" />
                <span className="truncate whitespace-nowrap">Google Drive</span>
              </button>
              <button
                type="button"
                onClick={actions.onOpenImport}
                className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <Upload className="size-4 shrink-0 text-[#8e8e93]" />
                <span className="truncate whitespace-nowrap">Import JSON</span>
              </button>
              <button
                type="button"
                onClick={actions.onOpenExport}
                className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <Download className="size-4 shrink-0 text-[#8e8e93]" />
                <span className="truncate whitespace-nowrap">Export JSON</span>
              </button>
              <button
                type="button"
                onClick={actions.onOpenStorageViewer}
                className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-medium text-[#b4b4bc] transition-colors hover:bg-white/[0.05] hover:text-white"
              >
                <Database className="size-4 shrink-0 text-[#8e8e93]" />
                <span className="truncate whitespace-nowrap">IndexedDB viewer</span>
              </button>
            </div>
          </div>

          <div className="shrink-0 space-y-1.5 border-t border-white/[0.08] p-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#222226] text-[12.5px] font-medium text-[#e5e5ea] transition-colors hover:bg-[#2c2c32]"
            >
              <Menu className="size-3.5 shrink-0" />
              <span>All options</span>
            </button>
            <button
              type="button"
              onClick={actions.onOpenClearConfirm}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-xl text-[12.5px] font-medium text-[#ff857e] transition-colors hover:bg-[#ff453a]/12"
            >
              <Trash2 className="size-3.5 shrink-0" />
              <span>Clear library</span>
            </button>
          </div>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/[0.09] bg-[#161619]/90 px-6 backdrop-blur-md">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <h1 className="truncate text-[17px] font-semibold tracking-[-0.02em] text-white">
                {getModeTitle(mode)}
              </h1>
              {mode !== "presets" ? (
                <span className="shrink-0 text-[12.5px] tabular-nums text-[#8e8e93]">
                  {mode === "vault"
                    ? `${counts.mainCount} cards`
                    : mode === "favorites"
                      ? `${counts.favCount} cards`
                      : `${counts.folderCount} folders`}
                </span>
              ) : null}
            </div>

            {mode !== "presets" ? (
              <div className="flex shrink-0 items-center gap-2">
                <div
                  role="group"
                  aria-label="Card layout"
                  className="inline-flex items-center rounded-xl border border-white/[0.1] bg-[#202024] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={grid}
                    onClick={() => {
                      if (!grid) toggleLayout("library");
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[12px] font-semibold whitespace-nowrap transition-colors ${
                      grid ? "bg-[#323238] text-white" : "text-[#98989f] hover:text-white"
                    }`}
                  >
                    <LayoutGrid className="size-3.5 shrink-0" />
                    <span>Grid</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={!grid}
                    onClick={() => {
                      if (grid) toggleLayout("library");
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[12px] font-semibold whitespace-nowrap transition-colors ${
                      !grid ? "bg-[#323238] text-white" : "text-[#98989f] hover:text-white"
                    }`}
                  >
                    <List className="size-3.5 shrink-0" />
                    <span>List</span>
                  </button>
                </div>

                <button
                  type="button"
                  aria-pressed={selectMode}
                  onClick={toggleSelect}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                    selectMode
                      ? "border-[#0a84ff]/50 bg-[#0a84ff]/18 text-[#70b8ff]"
                      : "border-white/[0.1] bg-[#222226] text-[#f5f5f7] hover:bg-[#2c2c32]"
                  }`}
                >
                  <CheckSquare className="size-3.5 shrink-0" />
                  <span>{selectMode ? "Done" : "Select"}</span>
                </button>
              </div>
            ) : null}
          </header>

          <div
            className={`min-h-0 flex-1 overflow-x-hidden overscroll-contain ${
              mode === "presets" ? "overflow-y-hidden" : "overflow-y-auto"
            }`}
          >
            {children}
          </div>

          <div className="pointer-events-none fixed right-0 bottom-5 left-[252px] z-20 flex justify-center [&>*]:pointer-events-auto">
            <div className="relative">
              <LibrarySelectPill />
            </div>
          </div>
        </div>
        {slideOverDrawer}
      </div>
    );
  }

  // 2. COMMAND BAR (Top horizontal 3-zone header + right slide-over menu)
  if (layout === "topbar") {
    return (
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#111113]">
        <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-white/[0.1] bg-[#161619]/95 px-7 backdrop-blur-md">
          {/* Zone 1: Single-element Brand */}
          <span className="shrink-0 text-[16px] font-semibold tracking-[-0.025em] whitespace-nowrap text-white">
            Prompt Vault
          </span>

          {/* Zone 2: Clean single-line text nav links */}
          <nav aria-label="Primary views" className="flex items-center gap-6">
            {navItems.map((item) => {
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => navigate(item.id)}
                  className={`relative inline-flex h-14 shrink-0 items-center text-[13.5px] font-medium whitespace-nowrap transition-colors ${
                    active ? "text-white" : "text-[#98989f] hover:text-[#e5e5ea]"
                  }`}
                >
                  <span>{item.shortLabel}</span>
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#0a84ff]"
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-white/[0.12] bg-[#242428] px-3.5 text-[13px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-[#2e2e34]"
            >
              <Menu className="size-4 shrink-0" />
              <span>Menu</span>
            </button>
          </div>
        </header>

        <div
          className={`min-h-0 flex-1 overflow-x-hidden overscroll-contain ${
            mode === "presets" ? "overflow-y-hidden" : "overflow-y-auto"
          }`}
        >
          <div className={mode === "presets" ? "h-full" : "mx-auto w-full max-w-[1440px]"}>
            {children}
          </div>
        </div>

        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex justify-center [&>*]:pointer-events-auto">
          <div className="relative">
            <LibrarySelectPill />
          </div>
        </div>
        {slideOverDrawer}
      </div>
    );
  }

  // 3. SPLIT INSPECTOR (Slim icon rail + Center canvas + Live right inspector)
  if (layout === "split") {
    return (
      <div className="flex h-full min-h-0 w-full overflow-hidden bg-[#111113]">
        <nav
          aria-label="Workspace rail"
          className="flex h-full w-[68px] shrink-0 flex-col items-center gap-1.5 border-r border-white/[0.09] bg-[#161619] py-3"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                onClick={() => navigate(item.id)}
                className={`grid size-11 shrink-0 place-items-center rounded-xl transition-colors ${
                  active
                    ? "bg-[#0a84ff]/20 text-[#70b8ff] ring-1 ring-inset ring-[#0a84ff]/40"
                    : "text-[#8e8e93] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <Icon
                  className={`size-[19px] shrink-0${
                    active && item.id === "favorites" ? " fill-current text-[#f5c542]" : ""
                  }`}
                />
              </button>
            );
          })}

          <span aria-hidden="true" className="my-2 h-px w-8 bg-white/[0.1]" />

          {mode !== "presets" ? (
            <>
              <button
                type="button"
                title={grid ? "Switch to list view" : "Switch to grid view"}
                aria-label={grid ? "Switch to list view" : "Switch to grid view"}
                onClick={() => toggleLayout("library")}
                className="grid size-11 shrink-0 place-items-center rounded-xl text-[#8e8e93] transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                {grid ? <List className="size-[19px]" /> : <LayoutGrid className="size-[19px]" />}
              </button>
              <button
                type="button"
                title={selectMode ? "Exit select mode" : "Select cards"}
                aria-label={selectMode ? "Exit select mode" : "Select cards"}
                aria-pressed={selectMode}
                onClick={toggleSelect}
                className={`grid size-11 shrink-0 place-items-center rounded-xl transition-colors ${
                  selectMode
                    ? "bg-[#0a84ff]/20 text-[#70b8ff]"
                    : "text-[#8e8e93] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <CheckSquare className="size-[19px]" />
              </button>
            </>
          ) : null}

          <div className="mt-auto flex flex-col items-center gap-1.5">
            <button
              type="button"
              title="Card Themes"
              aria-label="Card Themes"
              onClick={actions.onOpenCardThemes}
              className="grid size-11 shrink-0 place-items-center rounded-xl text-[#8e8e93] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Palette className="size-[19px]" />
            </button>
            <button
              type="button"
              title="Desktop Layouts"
              aria-label="Desktop Layouts"
              onClick={actions.onOpenDesktopLayouts}
              className="grid size-11 shrink-0 place-items-center rounded-xl text-[#8e8e93] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Monitor className="size-[19px]" />
            </button>
            <button
              type="button"
              title="Menu"
              aria-label="Menu"
              onClick={() => setDrawerOpen(true)}
              className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/[0.1] bg-[#242428] text-[#f5f5f7] transition-colors hover:bg-[#2e2e34]"
            >
              <Menu className="size-[19px]" />
            </button>
          </div>
        </nav>

        <div
          onMouseOver={handleCanvasPointerOver}
          className={`relative min-w-0 flex-1 overflow-x-hidden overscroll-contain ${
            mode === "presets" ? "overflow-y-hidden" : "overflow-y-auto"
          }`}
        >
          {children}
        </div>

        {mode !== "presets" ? (
          <SplitInspectorPane inspectedId={inspectedId} onSelectInspect={setInspectedId} />
        ) : null}

        <div
          className={`pointer-events-none fixed bottom-5 left-[68px] z-20 flex justify-center [&>*]:pointer-events-auto ${
            mode === "presets" ? "right-0" : "right-[340px] xl:right-[376px]"
          }`}
        >
          <div className="relative">
            <LibrarySelectPill />
          </div>
        </div>
        {slideOverDrawer}
      </div>
    );
  }

  // 4. FLOATING DOCK (Edge-to-edge gallery + floating bottom capsule dock + pop-up drawer)
  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#111113]">
      <div
        className={`min-h-0 flex-1 overflow-x-hidden overscroll-contain ${
          mode === "presets" ? "overflow-y-hidden pb-20" : "overflow-y-auto pb-24"
        }`}
      >
        {children}
      </div>

      <div
        aria-hidden={!drawerOpen}
        onClick={closeDrawer}
        className={`fixed inset-0 z-20 bg-black/45 backdrop-blur-[2px] transition-opacity duration-200 ${
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      {/* Floating pop-up drawer anchored right above the capsule */}
      <div
        role="menu"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        className={`fixed bottom-[82px] left-1/2 z-30 max-h-[min(74dvh,40rem)] w-[min(42rem,calc(100vw-2.5rem))] -translate-x-1/2 overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#1e1e22]/96 px-5 py-4 shadow-[0_24px_64px_rgba(0,0,0,0.68)] backdrop-blur-xl transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          drawerOpen
            ? "translate-y-0 scale-100 opacity-100"
            : "pointer-events-none translate-y-4 scale-[0.98] opacity-0"
        }`}
      >
        {drawerMenu}
      </div>

      {/* Centered floating navigation capsule */}
      <nav
        aria-label="Floating dock navigation"
        className="fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/[0.16] bg-[#1d1d21]/92 p-1.5 shadow-[0_14px_40px_rgba(0,0,0,0.65)] backdrop-blur-xl"
      >
        {selectMode ? (
          <div className="pointer-events-none absolute bottom-[calc(100%+12px)] left-1/2 -translate-x-1/2 [&>*]:pointer-events-auto">
            <div className="relative">
              <LibrarySelectPill />
            </div>
          </div>
        ) : null}

        {navItems.map((item) => {
          const Icon = item.icon;
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(item.id)}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                active
                  ? "bg-[#0a84ff] text-white shadow-[0_2px_10px_rgba(10,132,255,0.45)]"
                  : "text-[#c7c7cc] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <Icon
                className={`size-3.5 shrink-0${
                  active && item.id === "favorites" ? " fill-current" : ""
                }`}
              />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}

        <span aria-hidden="true" className="mx-1 h-5 w-px bg-white/[0.14]" />

        {mode !== "presets" ? (
          <>
            <button
              type="button"
              title={grid ? "List view" : "Grid view"}
              aria-label={grid ? "List view" : "Grid view"}
              onClick={() => toggleLayout("library")}
              className="grid size-10 shrink-0 place-items-center rounded-full text-[#c7c7cc] transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              {grid ? <List className="size-4" /> : <LayoutGrid className="size-4" />}
            </button>
            <button
              type="button"
              title={selectMode ? "Exit select mode" : "Select cards"}
              aria-label={selectMode ? "Exit select mode" : "Select cards"}
              aria-pressed={selectMode}
              onClick={toggleSelect}
              className={`grid size-10 shrink-0 place-items-center rounded-full transition-colors ${
                selectMode
                  ? "bg-[#0a84ff]/20 text-[#70b8ff]"
                  : "text-[#c7c7cc] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <CheckSquare className="size-4" />
            </button>
          </>
        ) : null}

        <button
          type="button"
          aria-label="Menu"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((prev) => !prev)}
          className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
            drawerOpen
              ? "bg-white text-[#111113]"
              : "bg-white/[0.09] text-white hover:bg-white/[0.16]"
          }`}
        >
          <Menu className="size-4 shrink-0" />
          <span>Menu</span>
        </button>
      </nav>
    </div>
  );
}
