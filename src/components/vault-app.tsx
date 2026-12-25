import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { getBlob, isImageOrMp4, isVideoMime, videoPosterBlob } from "@/lib/vault/db";
import {
  useCulledBlobUrl,
  useFullscreenMediaCover,
  useMediaInView,
  usePageVisible,
  useVideoRelease,
} from "@/lib/vault/media-culling";
import { isVaultExportPayload, normalizeVaultExportPayload, summarizeVaultExportPayload } from "@/lib/vault/backup-format";
import { useLibraryFolderCardIds } from "@/lib/vault/library-folder-refs";
import { getCardThemeDefinition, getThemePalette, useCardThemeState } from "@/lib/vault/card-theme";
import { getDesktopLayoutDefinition, useDesktopLayoutState, useIsDesktop } from "@/lib/vault/desktop-layout";
import { useFolderThemeState } from "@/lib/vault/folder-theme";
import { allCards, useVault, visibleVaultCards } from "@/lib/vault/store";
import { cardDepthHandlers } from "@/lib/vault/use-card-depth";
import { formatLoraStrength, normalizeLoras } from "@/lib/vault/lora-models";
import type { LoraSelection, VaultItem } from "@/lib/vault/types";
import { ArrowLeft, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Film, Image as ImageIcon, ImagePlus, Layers, Link2, Maximize2, Menu, Minimize2, Star, Trash2, Upload, Video, X } from "lucide-react";
import { CardThemesPage } from "./card-themes-page";
import { DesktopLayoutsPage } from "./desktop-layouts-page";
import { DesktopShell, type DesktopWorkspaceActions, type WorkspaceMode } from "./desktop-shells";
import { ErrorBoundary } from "./error-boundary";
import { GoogleDriveBackupDialog, GoogleDriveDrawerSection, type DriveDialogTab } from "./google-drive-section";
import { IndexedDbViewerDialog } from "./indexeddb-viewer";
import { LibraryExportDialog } from "./library-export-dialog";
import { LibrarySelectPill, SelectCheckbox } from "./library-command-pill";
import { LibraryFoldersView, getActiveLibraryFolderId } from "./library-folders";
import { LoraPickerPage } from "./lora-picker-page";
import { PresetDetailView } from "./preset-detail-view";
import { PresetsWorkspace } from "./presets-workspace";
import { VideoFrameStudio } from "./video-frame-studio";

export function VaultApp() {
  const { theme: cardTheme, colors: cardThemeColors } = useCardThemeState();
  useFolderThemeState();
  const desktopLayout = useDesktopLayoutState();
  const isDesktop = useIsDesktop();
  const activeDesktopLayout = isDesktop ? desktopLayout : "default";

  const boot = useVault((state) => state.boot);
  const notice = useVault((state) => state.notice);
  const screen = useVault((state) => state.screen);
  const setScreen = useVault((state) => state.setScreen);
  const toggleSelect = useVault((state) => state.toggleSelect);
  const selectMode = useVault((state) => state.selectMode);
  const clearLibrary = useVault((state) => state.clearLibrary);
  const toggleGrid = useVault((state) => state.toggleLayout);
  const grid = useVault((state) => !!state.layouts.library);

  const [slideDir, setSlideDir] = useState<"prev" | "next" | null>(null);
  const [menu, setMenu] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<{ folderId: string | null } | null>(null);
  const [driveDialog, setDriveDialog] = useState<{ tab: DriveDialogTab; folderId: string | null } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [storageViewerOpen, setStorageViewerOpen] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);
  const [desktopLayoutsOpen, setDesktopLayoutsOpen] = useState(false);
  const closeMenu = () => setMenu(false);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("vault-drawer-toggled", { detail: { open: menu } }));
  }, [menu]);

  useEffect(() => {
    return () => {
      window.dispatchEvent(new CustomEvent("vault-drawer-toggled", { detail: { open: false } }));
    };
  }, []);

  const dockMode: "vault" | "favorites" | "blank" | null =
    screen.name === "vault"
      ? "vault"
      : screen.name === "favorites"
        ? "favorites"
        : screen.name === "blank"
          ? "blank"
          : null;

  const workspaceMode: WorkspaceMode =
    screen.name === "presets"
      ? "presets"
      : screen.name === "favorites"
        ? "favorites"
        : screen.name === "blank"
          ? "blank"
          : "vault";

  const dialogActiveMode: "vault" | "favorites" | "blank" = dockMode ?? "vault";
  const favoritesActive = workspaceMode === "favorites";

  function navigateCarousel(direction: "prev" | "next") {
    if (!dockMode) return;
    if (direction === "prev") {
      if (dockMode === "vault") return;
      setSlideDir("prev");
      setScreen({ name: "vault" });
      return;
    }
    if (dockMode === "blank") return;
    setSlideDir("next");
    setScreen({ name: "blank" });
  }

  const workspaceActions: DesktopWorkspaceActions = {
    onOpenImport: () => {
      closeMenu();
      setImporting(true);
    },
    onOpenExport: () => {
      closeMenu();
      setExporting({
        folderId: workspaceMode === "blank" ? getActiveLibraryFolderId() : null,
      });
    },
    onOpenDrive: (tab) => {
      closeMenu();
      setDriveDialog({
        tab,
        folderId: workspaceMode === "blank" ? getActiveLibraryFolderId() : null,
      });
    },
    onOpenCardThemes: () => {
      closeMenu();
      setThemesOpen(true);
    },
    onOpenDesktopLayouts: () => {
      closeMenu();
      setDesktopLayoutsOpen(true);
    },
    onOpenStorageViewer: () => {
      closeMenu();
      setStorageViewerOpen(true);
    },
    onOpenClearConfirm: () => {
      closeMenu();
      setConfirmClear(true);
    },
  };

  const sharedDrawerMenu = (
    <div className="mx-auto w-full max-w-2xl space-y-3">
      {activeDesktopLayout === "default" || activeDesktopLayout === "rail" ? (
        <div aria-hidden="true" className="mx-auto h-1 w-9 rounded-full bg-white/20" />
      ) : null}

      {/* Navigation: Library | Presets | Favorites */}
      <div>
        <p className="mb-1.5 px-1 text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#8e8e93]">
          Navigate
        </p>
        <div className="grid grid-cols-3 gap-1.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === "vault"}
            onClick={() => {
              closeMenu();
              if (workspaceMode !== "vault") setScreen({ name: "vault" });
            }}
            className={`h-10 rounded-xl border text-[13px] font-semibold transition-colors ${
              workspaceMode === "vault"
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-white"
                : "border-white/[0.08] bg-[#262629] text-[#c7c7cc] hover:bg-[#303034] hover:text-white"
            }`}
          >
            Library
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === "presets"}
            onClick={() => {
              closeMenu();
              setScreen({ name: "presets" });
            }}
            className={`h-10 rounded-xl border text-[13px] font-semibold transition-colors ${
              workspaceMode === "presets"
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-white"
                : "border-white/[0.08] bg-[#262629] text-[#c7c7cc] hover:bg-[#303034] hover:text-white"
            }`}
          >
            Presets
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={favoritesActive}
            onClick={() => {
              closeMenu();
              setScreen({ name: favoritesActive ? "vault" : "favorites" });
            }}
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-semibold transition-colors ${
              favoritesActive
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-white"
                : "border-white/[0.08] bg-[#262629] text-[#c7c7cc] hover:bg-[#303034] hover:text-white"
            }`}
          >
            <Star className={`size-3.5 shrink-0${favoritesActive ? " fill-current text-[#f5c542]" : ""}`} />
            <span>Favorites</span>
          </button>
        </div>
      </div>

      {/* Google Drive JSON Backup & Restore */}
      <GoogleDriveDrawerSection
        activeMode={dialogActiveMode}
        activeFolderId={workspaceMode === "blank" ? getActiveLibraryFolderId() : null}
        onCloseDrawer={closeMenu}
        onOpenManager={(tab) => workspaceActions.onOpenDrive(tab)}
      />

      {/* Options Grid */}
      <div>
        <p className="mb-1.5 px-1 text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#8e8e93]">
          Options
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={workspaceActions.onOpenImport}
            className="flex min-h-[40px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#262629] px-3 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034]"
          >
            Import
          </button>
          <button
            type="button"
            onClick={workspaceActions.onOpenExport}
            className="flex min-h-[40px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#262629] px-3 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034]"
          >
            Export
          </button>
          <button
            type="button"
            onClick={() => toggleGrid("library")}
            className={`flex min-h-[40px] items-center justify-center rounded-xl border px-3 text-[13px] font-medium transition-colors ${
              grid
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-[#70b8ff]"
                : "border-white/[0.08] bg-[#262629] text-[#f5f5f7] hover:bg-[#303034]"
            }`}
          >
            Grid view
          </button>
          <button
            type="button"
            onClick={() => {
              toggleSelect();
              closeMenu();
            }}
            className={`flex min-h-[40px] items-center justify-center rounded-xl border px-3 text-[13px] font-medium transition-colors ${
              selectMode
                ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-[#70b8ff]"
                : "border-white/[0.08] bg-[#262629] text-[#f5f5f7] hover:bg-[#303034]"
            }`}
          >
            Select
          </button>
          <button
            type="button"
            onClick={workspaceActions.onOpenCardThemes}
            className="col-span-2 flex min-h-[40px] items-center justify-between rounded-xl border border-white/[0.08] bg-[#262629] px-3.5 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034]"
          >
            <span>Card Themes</span>
            <span className="truncate pl-3 text-[12px] font-normal text-[#98989f]">
              {getCardThemeDefinition(cardTheme).name} · {getThemePalette(cardTheme, cardThemeColors[cardTheme]).name}
            </span>
          </button>
          <button
            type="button"
            onClick={workspaceActions.onOpenDesktopLayouts}
            className="col-span-2 flex min-h-[40px] items-center justify-between rounded-xl border border-white/[0.08] bg-[#262629] px-3.5 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034]"
          >
            <span>Desktop Layouts</span>
            <span className="truncate pl-3 text-[12px] font-normal text-[#98989f]">
              {isDesktop
                ? getDesktopLayoutDefinition(desktopLayout).name
                : `${getDesktopLayoutDefinition(desktopLayout).name} · Desktop only`}
            </span>
          </button>
          <button
            type="button"
            onClick={workspaceActions.onOpenStorageViewer}
            className="col-span-2 flex min-h-[40px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#262629] px-3 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034]"
          >
            IndexedDB viewer
          </button>
          <button
            type="button"
            onClick={workspaceActions.onOpenClearConfirm}
            className="col-span-2 flex min-h-[40px] items-center justify-center rounded-xl border border-[#ff453a]/25 bg-[#ff453a]/10 px-3 text-[13px] font-medium text-[#ff857e] transition-colors hover:bg-[#ff453a]/18"
          >
            Clear library
          </button>
        </div>
      </div>
    </div>
  );

  const isDetailScreen = screen.name === "card" || screen.name === "preset";
  const useCustomDesktopShell = !isDetailScreen && activeDesktopLayout !== "default";

  return (
    <ErrorBoundary>
      <div
        className={`fixed inset-0 flex h-full w-full flex-col overflow-hidden text-fg ${
          dockMode || useCustomDesktopShell ? "bg-[#111113]" : "bg-bg"
        }`}
      >
        {isDetailScreen ? (
          <div className="min-h-0 w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [touch-action:pan-y]">
            {screen.name === "card" ? <CardDetail id={screen.id} /> : null}
            {screen.name === "preset" ? <PresetDetailView id={screen.id} /> : null}
          </div>
        ) : useCustomDesktopShell ? (
          <DesktopShell
            layout={activeDesktopLayout as Exclude<typeof activeDesktopLayout, "default">}
            mode={workspaceMode}
            drawerMenu={sharedDrawerMenu}
            drawerOpen={menu}
            setDrawerOpen={setMenu}
            actions={workspaceActions}
          >
            <Library
              slideDir={slideDir}
              hidePresetsHeader={true}
              onOpenDrive={() => workspaceActions.onOpenDrive("backup")}
            />
          </DesktopShell>
        ) : (
          <>
            <div
              className={`min-h-0 w-full flex-1 overflow-x-hidden overscroll-contain [touch-action:pan-y] ${
                screen.name === "presets" ? "overflow-y-hidden" : "overflow-y-auto"
              }`}
            >
              <Library
                slideDir={slideDir}
                onOpenDrive={() => workspaceActions.onOpenDrive("backup")}
              />
            </div>
            {dockMode ? (
              <VaultDock
                activeMode={dockMode}
                menu={menu}
                setMenu={setMenu}
                drawerMenu={sharedDrawerMenu}
                pageNumber={dockMode === "vault" ? 1 : dockMode === "blank" ? 2 : null}
                pageLabel={dockMode === "vault" ? "Main Page" : dockMode === "blank" ? "Folder Category" : null}
                canPrev={dockMode !== "vault"}
                canNext={dockMode !== "blank"}
                onPrev={() => navigateCarousel("prev")}
                onNext={() => navigateCarousel("next")}
              />
            ) : null}
          </>
        )}

        {/* Shared Overlays available across default & every desktop layout */}
        {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
        {exporting ? (
          <LibraryExportDialog
            activeMode={dialogActiveMode}
            activeFolderId={exporting.folderId}
            onClose={() => setExporting(null)}
          />
        ) : null}
        {driveDialog ? (
          <GoogleDriveBackupDialog
            initialTab={driveDialog.tab}
            activeMode={dialogActiveMode}
            activeFolderId={driveDialog.folderId}
            onClose={() => setDriveDialog(null)}
          />
        ) : null}
        {themesOpen ? <CardThemesPage onClose={() => setThemesOpen(false)} /> : null}
        {desktopLayoutsOpen ? <DesktopLayoutsPage onClose={() => setDesktopLayoutsOpen(false)} /> : null}
        {storageViewerOpen ? <IndexedDbViewerDialog onClose={() => setStorageViewerOpen(false)} /> : null}
        {confirmClear ? (
          <Confirm
            title="Clear the whole library?"
            body="Imported cards, handmade cards, and their images are removed from this browser. Created presets stay."
            confirmLabel="Clear library"
            onCancel={() => setConfirmClear(false)}
            onConfirm={() => {
              setConfirmClear(false);
              void clearLibrary();
            }}
          />
        ) : null}

        {notice ? (
          <p
            role="status"
            className={`fixed left-1/2 z-[60] w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-2xl border border-line px-4 py-3 text-sm ${
              screen.name === "preset" || screen.name === "presets" || screen.name === "card" || screen.name === "favorites" || screen.name === "blank"
                ? "bottom-20 lg:bottom-5"
                : "bottom-5"
            } ${notice.error ? "bg-danger text-paper" : "bg-paper text-ink"}`}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    </ErrorBoundary>
  );
}

function Library({
  slideDir,
  hidePresetsHeader = false,
  onOpenDrive,
}: {
  slideDir: "prev" | "next" | null;
  hidePresetsHeader?: boolean;
  onOpenDrive?: () => void;
}) {
  const screen = useVault((s) => s.screen);
  const setScreen = useVault((s) => s.setScreen);
  const folderId = useVault((s) => s.folderId);
  const setFolderId = useVault((s) => s.setFolderId);
  const mode: "presets" | "favorites" | "blank" | "vault" =
    screen.name === "presets"
      ? "presets"
      : screen.name === "favorites"
        ? "favorites"
        : screen.name === "blank"
          ? "blank"
          : "vault";

  return (
    <div
      className={`flex w-full flex-col ${
        mode === "presets"
          ? "h-full min-h-0 overflow-hidden px-3 pt-2.5 pb-0 lg:px-7 lg:pt-5 lg:pb-6"
          : "app-shell min-h-0 px-5 pt-5 pb-6 sm:px-7"
      }`}
    >
      {mode === "presets" && !hidePresetsHeader ? (
        <header className="app-header hidden items-center justify-end gap-3 border-b border-line pb-4 lg:flex">
          <div className="flex shrink-0 gap-1" role="tablist">
            <Tab active={false} onClick={() => setScreen({ name: "vault" })}>
              Library
            </Tab>
            <Tab active={true} onClick={() => setScreen({ name: "presets" })}>
              Presets
            </Tab>
          </div>
        </header>
      ) : null}
      {mode === "presets" ? (
        <PresetsWorkspace folderId={folderId} setFolderId={setFolderId} />
      ) : (
        <div
          key={mode}
          className={`flex min-h-0 flex-1 flex-col ${
            slideDir === "next" ? "carousel-slide-next" : slideDir === "prev" ? "carousel-slide-prev" : ""
          }`}
        >
          {mode === "blank" ? (
            <LibraryFoldersView
              renderThumb={(item) => <Thumb item={item} />}
              renderCreateCard={({ onClose, onCreated }) => (
                <CreateCard onClose={onClose} onCreated={onCreated} />
              )}
              onOpenDrive={onOpenDrive}
            />
          ) : (
            <VaultGrid favoritesOnly={mode === "favorites"} />
          )}
        </div>
      )}
    </div>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`h-10 border-b px-1 text-sm ${active ? "border-accent text-fg" : "border-transparent text-muted"}`}
    >
      {children}
    </button>
  );
}

function VaultGrid({ favoritesOnly = false }: { favoritesOnly?: boolean }) {
  const datasets = useVault((s) => s.datasets);
  const grid = useVault((s) => !!s.layouts.library);
  const selectMode = useVault((s) => s.selectMode);
  const selected = useVault((s) => s.selected);
  const toggleSelected = useVault((s) => s.toggleSelected);
  const setScreen = useVault((s) => s.setScreen);
  const [creating, setCreating] = useState(false);
  const folderedCardIds = useLibraryFolderCardIds();
  const rawCards = visibleVaultCards(datasets, favoritesOnly);
  const cards = favoritesOnly ? rawCards : rawCards.filter((item) => !folderedCardIds.has(item.id));
  const depthHandlers = cardDepthHandlers({ maxTilt: grid ? 6 : 2.2, parallax: grid ? 5 : 2 });
  const newCardDepth = cardDepthHandlers({ maxTilt: grid ? 5 : 2, parallax: 0 });

  return (
    <section className={`${grid ? "board is-grid mt-0!" : "mt-0"}${selectMode ? " pb-16" : ""}`}>
      {favoritesOnly ? null : (
        <button
          type="button"
          onClick={() => setCreating(true)}
          {...newCardDepth}
          className={
            grid
              ? "card-depth flex h-full min-h-[180px] w-full flex-col items-center justify-center gap-2.5 rounded-2xl border border-line bg-surface p-5 text-center transition-colors hover:border-white/25 hover:bg-[#343438]"
              : "card-depth mb-3 flex w-full max-w-sm items-center gap-3.5 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left transition-colors hover:border-white/25 hover:bg-[#343438]"
          }
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-muted">
            <ImagePlus className="size-5" />
          </span>
          <span className="min-w-0">
            <strong className="block text-sm font-semibold text-fg">New card</strong>
            <p className="mt-0.5 text-xs text-muted">Add a prompt and an optional image.</p>
          </span>
        </button>
      )}
      {cards.map((item) => {
        const isSelected = selected.includes(item.id);
        return (
          <button
            key={item.id}
            type="button"
            data-card-id={item.id}
            onClick={() => (selectMode ? toggleSelected(item.id) : setScreen({ name: "card", id: item.id }))}
            {...depthHandlers}
            className={`row card-depth relative${item.fromPreset ? " is-from-preset" : ""}${isSelected ? " bg-surface ring-2 ring-inset ring-[#0a84ff]/80" : ""}${selectMode && !grid ? " is-select-list" : ""}`}
          >
            <Thumb item={item} />
            {selectMode ? <SelectCheckbox checked={isSelected} grid={grid} /> : null}
          </button>
        );
      })}
      {favoritesOnly && cards.length === 0 ? (
        <div
          className={`flex flex-col items-center justify-center rounded-2xl border border-white/[0.1] bg-[#1a1a1d] px-5 py-10 text-center ${
            grid ? "col-span-full" : ""
          }`}
        >
          <Star className="size-6 text-[#8e8e93]" />
          <p className="mt-3 text-sm font-semibold text-[#f5f5f7]">No favorite cards yet</p>
          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#98989f]">
            Open any card and tap Favorite to keep it here.
          </p>
        </div>
      ) : null}
      {creating && !favoritesOnly ? <CreateCard onClose={() => setCreating(false)} /> : null}
    </section>
  );
}

function normalizeVideoPrompts(value?: string[]): [string, string, string] {
  return [value?.[0] ?? "", value?.[1] ?? "", value?.[2] ?? ""];
}

function countFilledVideoPrompts(value?: string[]): number {
  if (!value) return 0;
  return [value[0], value[1], value[2]].filter((entry) => typeof entry === "string" && entry.trim().length > 0).length;
}

function Thumb({ item }: { item: VaultItem }) {
  const thumbRef = useRef<HTMLSpanElement>(null);
  const media = item.images[0];
  const isVideo = isVideoMime(media?.mimeType);
  const key = isVideo ? media?.posterKey : media?.cacheKey;
  const inView = useMediaInView(thumbRef, { enabled: Boolean(key) });
  const url = useCulledBlobUrl(key, inView);
  const videoPromptCount = countFilledVideoPrompts(item.videoPrompts);
  const loraCount = normalizeLoras(item.loras).length;
  return (
    <>
      <span ref={thumbRef} className="thumb card-depth-media">
        {url ? (
          <img src={url} alt="" decoding="async" />
        ) : (
          <span className="preset-image-placeholder absolute inset-0">
            {isVideo ? <Film aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}
          </span>
        )}
        {isVideo ? (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10.5px] font-medium text-[#f5f5f7] backdrop-blur-xs">
            <Film className="size-3" />
            <span>MP4</span>
          </span>
        ) : null}
        {loraCount > 0 || videoPromptCount > 0 ? (
          <div className="absolute right-1.5 bottom-1.5 flex items-center gap-1">
            {loraCount > 0 ? (
              <span
                title={`${loraCount} LoRA model${loraCount === 1 ? "" : "s"}`}
                aria-label={`${loraCount} LoRA model${loraCount === 1 ? "" : "s"}`}
                className="inline-flex items-center gap-1 rounded-md border border-[#c084fc]/50 bg-black/78 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-[#d8b4fe] shadow-[0_2px_8px_rgba(0,0,0,0.45)] backdrop-blur-xs"
              >
                <BookOpen className="size-3 shrink-0" />
                <span className="tabular-nums">{loraCount}</span>
              </span>
            ) : null}
            {videoPromptCount > 0 ? (
              <span
                title={`${videoPromptCount} video prompt${videoPromptCount === 1 ? "" : "s"}`}
                aria-label={`${videoPromptCount} video prompt${videoPromptCount === 1 ? "" : "s"}`}
                className="inline-flex items-center gap-1 rounded-md border border-[#0a84ff]/50 bg-black/78 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-[#70b8ff] shadow-[0_2px_8px_rgba(0,0,0,0.45)] backdrop-blur-xs"
              >
                <Video className="size-3 shrink-0" />
                <span className="tabular-nums">{videoPromptCount}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </span>
      <span className="card-caption min-w-0 text-left">
        <strong className="block">{item.name || "Untitled"}</strong>
      </span>
    </>
  );
}

function VaultDock({
  activeMode,
  menu,
  setMenu,
  drawerMenu,
  pageNumber,
  pageLabel,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  activeMode: "vault" | "favorites" | "blank";
  menu: boolean;
  setMenu: (open: boolean | ((prev: boolean) => boolean)) => void;
  drawerMenu: ReactNode;
  pageNumber: number | null;
  pageLabel: string | null;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [openFolderId, setOpenFolderId] = useState<string | null>(() =>
    activeMode === "blank" ? getActiveLibraryFolderId() : null,
  );
  const closeMenu = () => setMenu(false);

  useEffect(() => {
    setOpenFolderId(activeMode === "blank" ? getActiveLibraryFolderId() : null);
    const onActiveFolder = (event: Event) => {
      const detail = (event as CustomEvent<{ folderId?: string | null }>).detail;
      setOpenFolderId(detail?.folderId ?? null);
    };
    const onFoldersUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ openFolderId?: string | null }>).detail;
      if (detail && "openFolderId" in detail) {
        setOpenFolderId(detail.openFolderId ?? null);
      }
    };
    window.addEventListener("library-active-folder-changed", onActiveFolder);
    window.addEventListener("library-folders-updated", onFoldersUpdated);
    return () => {
      window.removeEventListener("library-active-folder-changed", onActiveFolder);
      window.removeEventListener("library-folders-updated", onFoldersUpdated);
    };
  }, [activeMode]);

  const hidePageIndicator = activeMode === "blank" && Boolean(openFolderId);

  return (
    <>
      <div
        aria-hidden={!menu}
        onClick={closeMenu}
        className={`dock-backdrop fixed inset-0 z-20 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 ${
          menu ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <footer className="dock">
        <DockShell
          open={menu}
          onClose={closeMenu}
          pageNumber={hidePageIndicator ? null : pageNumber}
          pageLabel={hidePageIndicator ? null : pageLabel}
          menu={drawerMenu}
          bar={
            <>
              <button
                type="button"
                disabled={!canPrev}
                onClick={() => {
                  closeMenu();
                  onPrev();
                }}
                aria-label="Previous page"
                title="Previous page"
                className="dock-seg"
              >
                <ChevronLeft className="size-5 shrink-0 stroke-[2]" />
              </button>
              <button
                type="button"
                aria-label="Menu"
                aria-expanded={menu}
                onClick={() => setMenu((open) => !open)}
                className={`dock-seg${menu ? " is-open" : ""}`}
              >
                <Menu className="size-5 shrink-0 stroke-[2]" />
              </button>
              <button
                type="button"
                disabled={!canNext}
                onClick={() => {
                  closeMenu();
                  onNext();
                }}
                aria-label="Next page"
                title="Next page"
                className="dock-seg"
              >
                <ChevronRight className="size-5 shrink-0 stroke-[2]" />
              </button>
            </>
          }
        />
      </footer>
    </>
  );
}

function DockShell({
  open,
  onClose,
  pageNumber,
  pageLabel,
  menu,
  bar,
}: {
  open: boolean;
  onClose: () => void;
  pageNumber: number | null;
  pageLabel: string | null;
  menu: ReactNode;
  bar: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <div className="dock-anchor w-full">
      {pageNumber !== null ? (
        <span
          aria-label={pageLabel ? `Page ${pageNumber}, ${pageLabel}` : `Page ${pageNumber}`}
          className="pointer-events-none absolute bottom-[calc(100%+8px)] left-4 z-0 inline-flex select-none items-center gap-1.5 text-[11px] font-medium text-[#8e8e93]/85"
        >
          <span className="tabular-nums">{pageNumber}</span>
          {pageLabel ? (
            <>
              <span aria-hidden="true" className="h-2.5 w-px bg-white/20" />
              <span>{pageLabel}</span>
            </>
          ) : null}
        </span>
      ) : null}
      <LibrarySelectPill />
      <div className="dock-drawer-clip">
        <div
          role="menu"
          aria-hidden={!open}
          inert={!open}
          className={`dock-drawer max-h-[min(76dvh,42rem)] overflow-y-auto overscroll-contain px-4 pt-2.5 pb-4 [touch-action:pan-y] sm:px-6${open ? " is-open" : ""}`}
        >
          {menu}
        </div>
      </div>
      <div className="dock-bar">{bar}</div>
    </div>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const importFile = useVault((s) => s.importFile);
  const importBackup = useVault((s) => s.importBackup);
  const toast = useVault((s) => s.toast);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<
    | { kind: "dataset"; records: number; images: number }
    | {
        kind: "backup";
        label: string;
        exportedAt: string;
        cards: number;
        libraryFolders: number;
        presets: number;
        presetFolders: number;
        blobs: number;
        totalBlobBytes: number;
      }
    | null
  >(null);
  const [error, setError] = useState("");
  const [useImages, setUseImages] = useState(true);
  const [usePrompts, setUsePrompts] = useState(true);
  const [skip, setSkip] = useState(true);
  const [busy, setBusy] = useState(false);

  async function read(next: File) {
    setError("");
    setFile(next);
    try {
      const parsed = JSON.parse(await next.text()) as unknown;
      if (isVaultExportPayload(parsed)) {
        const normalized = normalizeVaultExportPayload(parsed);
        setPreview({ kind: "backup", ...summarizeVaultExportPayload(normalized) });
        return;
      }
      const { validateDatasetFile } = await import("@/lib/vault/db");
      const records = validateDatasetFile(parsed);
      setPreview({
        kind: "dataset",
        records: records.length,
        images: records.reduce((sum, row) => sum + row.images.length, 0),
      });
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof SyntaxError ? "That file is not valid JSON." : reason instanceof Error ? reason.message : "Could not read that file.");
    }
  }

  return (
    <Modal title="Import" onClose={onClose}>
      <p className="text-sm text-muted">
        Choose a Prompt Vault backup JSON or a dataset JSON with an items array.
      </p>
      <label className="mt-3 flex h-28 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-line px-4 text-center text-sm text-muted">
        <span className="max-w-full truncate">{file ? file.name : "Choose a .json file"}</span>
        <input
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) void read(next);
          }}
        />
      </label>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      {preview?.kind === "backup" ? (
        <div className="mt-3 space-y-3">
          <div className="rounded-xl border border-[#0a84ff]/40 bg-[#0a84ff]/10 p-3 text-xs">
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
              Backup detected
            </p>
            <p className="mt-0.5 text-sm font-semibold text-[#f5f5f7]">{preview.label}</p>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-[#c7dff8]">
              <span>{preview.cards} card{preview.cards === 1 ? "" : "s"}</span>
              {preview.libraryFolders > 0 ? (
                <span>{preview.libraryFolders} folder{preview.libraryFolders === 1 ? "" : "s"}</span>
              ) : null}
              <span>{preview.blobs} media</span>
              {preview.presets > 0 ? (
                <span>{preview.presets} preset{preview.presets === 1 ? "" : "s"}</span>
              ) : null}
              {preview.presetFolders > 0 ? (
                <span>{preview.presetFolders} preset dir{preview.presetFolders === 1 ? "" : "s"}</span>
              ) : null}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-[#e5e5ea]">
            <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />
            <span>Skip cards and folders that already exist</span>
          </label>
        </div>
      ) : null}
      {preview?.kind === "dataset" ? (
        <div className="mt-3 space-y-2 text-sm">
          <p>
            {preview.records} records, {preview.images} images
          </p>
          <label className="flex gap-2">
            <input type="checkbox" checked={usePrompts} onChange={(event) => setUsePrompts(event.target.checked)} /> Prompts
          </label>
          <label className="flex gap-2">
            <input type="checkbox" checked={useImages} onChange={(event) => setUseImages(event.target.checked)} /> Images
          </label>
          <label className="flex gap-2">
            <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} /> Skip duplicate prompts
          </label>
        </div>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="h-11 rounded-full px-4 text-sm" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={!file || !preview || busy}
          className="h-11 rounded-full bg-accent px-4 text-sm font-semibold text-ink disabled:opacity-40"
          onClick={() => {
            if (!file || !preview) return;
            setBusy(true);
            const run =
              preview.kind === "backup"
                ? importBackup(file, { skipExisting: skip })
                : importFile(file, { useImages, usePrompts, skipDuplicates: skip });
            void run
              .then(() => onClose())
              .catch((reason: unknown) => {
                const message =
                  reason instanceof SyntaxError
                    ? "That file is not valid JSON."
                    : reason instanceof Error
                      ? reason.message
                      : "Import failed.";
                setError(message);
                toast(message, true);
              })
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Importing…" : preview?.kind === "backup" ? "Restore backup" : "Import"}
        </button>
      </div>
    </Modal>
  );
}

function CreateCard({ onClose, onCreated }: { onClose: () => void; onCreated?: (cardId: string) => void }) {
  const addCard = useVault((s) => s.addCard);
  const setCardImage = useVault((s) => s.setCardImage);
  const updateCardPoster = useVault((s) => s.updateCardPoster);
  const toast = useVault((s) => s.toast);
  const inputRef = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pendingVideo, setPendingVideo] = useState<File | null>(null);
  const [sourceVideo, setSourceVideo] = useState<File | null>(null);
  const [customPoster, setCustomPoster] = useState<Blob | null>(null);
  const [preview, setPreview] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const wordCount = prompt.trim() ? prompt.trim().split(/\s+/).length : 0;
  const canCreate = !busy && (!!prompt.trim() || !!file);

  const previewIsVideo = !!file && isVideoMime(file.type);

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    let alive = true;
    let objectUrl = "";
    if (isVideoMime(file.type)) {
      if (customPoster) {
        objectUrl = URL.createObjectURL(customPoster);
        setPreview(objectUrl);
      } else {
        void videoPosterBlob(file)
          .then((poster) => {
            if (!alive) return;
            objectUrl = URL.createObjectURL(poster.blob);
            setPreview(objectUrl);
          })
          .catch(() => {
            if (alive) setPreview("");
          });
      }
    } else {
      objectUrl = URL.createObjectURL(file);
      setPreview(objectUrl);
    }
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, customPoster]);

  useEffect(() => {
    if (pendingVideo) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pendingVideo]);

  function selectFile(next: File | null) {
    if (next && !isImageOrMp4(next)) {
      toast("Choose an image or an MP4 video.", true);
      return;
    }
    if (next && next.size > 16 * 1024 * 1024) {
      toast("Choose a file smaller than 16 MB.", true);
      return;
    }
    if (next && isVideoMime(next.type)) {
      setPendingVideo(next);
      return;
    }
    setCustomPoster(null);
    setSourceVideo(null);
    setFile(next);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const next = event.dataTransfer.files?.[0] ?? null;
    if (next) selectFile(next);
  }

  function handleCreate() {
    if (!canCreate) return;
    setBusy(true);
    void addCard(prompt, file)
      .then(async (createdId) => {
        if (file && isVideoMime(file.type) && customPoster) {
          await updateCardPoster(createdId, customPoster).catch(() => {});
        } else if (file && !isVideoMime(file.type) && sourceVideo) {
          await setCardImage(createdId, file, {
            sourceVideoBlob: sourceVideo,
            sourceVideoName: sourceVideo.name,
          }).catch(() => {});
        }
        onCreated?.(createdId);
        onClose();
      })
      .catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not create the card.", true))
      .finally(() => setBusy(false));
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="New card"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#222225] text-[#f5f5f7] shadow-2xl"
      >
        {/* Header */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[17px] leading-snug font-semibold tracking-tight text-[#f5f5f7]">New card</h2>
            <p className="mt-0.5 text-xs text-[#98989f]">Add an optional image or MP4 and a prompt.</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mt-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-lg text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7]"
          >
            <X className="size-4" />
          </button>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Fixed-height Media Upload Box */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#a1a1aa]">
                Media <span className="font-normal text-[#6e6e73]">(optional)</span>
              </span>
              {file ? (
                <div className="flex items-center gap-2 text-xs">
                  {previewIsVideo ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setPendingVideo(file)}
                        className="font-medium text-[#409cff] transition-colors hover:text-[#66b2ff]"
                      >
                        Pick frame
                      </button>
                      <span aria-hidden="true" className="text-white/15">
                        ·
                      </span>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="font-medium text-[#409cff] transition-colors hover:text-[#66b2ff]"
                  >
                    Replace
                  </button>
                  <span aria-hidden="true" className="text-white/15">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => selectFile(null)}
                    className="inline-flex items-center gap-1 font-medium text-[#ff6961] transition-colors hover:text-[#ff857e]"
                  >
                    <Trash2 className="size-3" />
                    <span>Remove</span>
                  </button>
                </div>
              ) : null}
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`relative flex h-48 w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a84ff] ${
                dragging
                  ? "border-dashed border-[#0a84ff] bg-[#0a84ff]/10"
                  : preview
                    ? "border-white/[0.12] bg-[#161618] p-2 hover:border-white/[0.22]"
                    : "border-dashed border-white/[0.16] bg-[#18181b] hover:border-white/[0.28] hover:bg-[#1d1d21]"
              }`}
            >
              {preview ? (
                <>
                  <img
                    src={preview}
                    alt={file?.name || "Selected card media"}
                    className="h-full w-full rounded-lg object-contain"
                  />
                  {previewIsVideo ? (
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10.5px] font-medium text-[#f5f5f7] backdrop-blur-xs">
                      <Film className="size-3" />
                      <span>MP4</span>
                    </span>
                  ) : null}
                </>
              ) : previewIsVideo ? (
                <div className="flex flex-col items-center gap-2 px-4 text-center">
                  <span className="grid size-10 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#98989f]">
                    <Film className="size-4" />
                  </span>
                  <p className="text-[13px] font-medium text-[#e5e5ea]">MP4 selected</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 px-4 text-center">
                  <span className="grid size-10 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#98989f]">
                    <Upload className="size-4" />
                  </span>
                  <div>
                    <p className="text-[13px] font-medium text-[#e5e5ea]">Click or drop an image or MP4</p>
                    <p className="mt-0.5 text-[11.5px] text-[#7c7c82]">PNG, JPG, WebP, GIF, or MP4</p>
                  </div>
                </div>
              )}

              <input
                ref={inputRef}
                hidden
                type="file"
                accept="image/*,video/mp4"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  if (next) selectFile(next);
                }}
              />
            </div>

            {file ? (
              <p className="mt-1.5 truncate text-[11.5px] text-[#7c7c82]" title={file.name}>
                {file.name}
              </p>
            ) : null}
          </div>

          {/* Prompt Editor */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="new-card-prompt" className="text-xs font-medium text-[#a1a1aa]">
                Prompt
              </label>
              <span className="text-[11px] tabular-nums text-[#7c7c82]">
                {wordCount} word{wordCount === 1 ? "" : "s"} · {prompt.length} char{prompt.length === 1 ? "" : "s"}
              </span>
            </div>
            <textarea
              id="new-card-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  handleCreate();
                }
              }}
              rows={5}
              placeholder="Write or paste your prompt…"
              className="w-full resize-none rounded-xl border border-white/[0.12] bg-[#161618] p-3 text-base leading-relaxed text-[#f5f5f7] placeholder:text-[#6e6e73] transition-colors focus:border-[#0a84ff] focus:outline-none sm:text-sm"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] bg-[#1d1d20] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl border border-white/[0.12] bg-[#2a2a2e] px-4 text-[13px] font-medium text-[#e5e5ea] transition-colors hover:bg-[#343438]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canCreate}
            onClick={handleCreate}
            className="h-10 rounded-xl bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40"
          >
            {busy ? "Creating…" : "Create card"}
          </button>
        </footer>
      </section>
      {pendingVideo ? (
        <VideoFrameStudio
          source={pendingVideo}
          filename={pendingVideo.name}
          mode="upload"
          onCancel={() => setPendingVideo(null)}
          onKeepVideo={(posterBlob) => {
            setSourceVideo(null);
            setFile(pendingVideo);
            setCustomPoster(posterBlob ?? null);
            setPendingVideo(null);
          }}
          onUseFrame={(frameFile) => {
            setCustomPoster(null);
            setSourceVideo(pendingVideo);
            setFile(frameFile);
            setPendingVideo(null);
            toast("Frame selected as image thumbnail.");
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}

function copyCardText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => copyCardTextFallback(text),
    );
  }
  return Promise.resolve(copyCardTextFallback(text));
}

function copyCardTextFallback(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function CardDetail({ id }: { id: string }) {
  const datasets = useVault((s) => s.datasets);
  const returnTo = useVault((s) => s.returnTo);
  const goBack = useVault((s) => s.goBack);
  const updateCardTitle = useVault((s) => s.updateCardTitle);
  const updateCardPrompt = useVault((s) => s.updateCardPrompt);
  const updateCardHookedPrompts = useVault((s) => s.updateCardHookedPrompts);
  const updateCardVideoPrompts = useVault((s) => s.updateCardVideoPrompts);
  const updateCardLoras = useVault((s) => s.updateCardLoras);
  const toggleCardFavorite = useVault((s) => s.toggleCardFavorite);
  const setCardImage = useVault((s) => s.setCardImage);
  const updateCardPoster = useVault((s) => s.updateCardPoster);
  const clearCardImage = useVault((s) => s.clearCardImage);
  const deleteCards = useVault((s) => s.deleteCards);
  const convertCard = useVault((s) => s.convertCard);
  const toast = useVault((s) => s.toast);
  const item = allCards(datasets).find((entry) => entry.id === id);
  const backLabel =
    returnTo?.screen.name === "favorites"
      ? "Favorites"
      : returnTo?.screen.name === "blank"
        ? "Folders"
        : "Library";

  const [title, setTitle] = useState(item?.name ?? "");
  const [prompt, setPrompt] = useState(item?.prompt ?? "");
  const [hookedPrompts, setHookedPrompts] = useState(item?.hookedPrompts ?? "");
  const [videoPrompts, setVideoPrompts] = useState<[string, string, string]>(() =>
    normalizeVideoPrompts(item?.videoPrompts),
  );
  const [videoPromptSlot, setVideoPromptSlot] = useState<0 | 1 | 2>(0);
  const [selectedLoras, setSelectedLoras] = useState<LoraSelection[]>(() =>
    normalizeLoras(item?.loras),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [frameStudio, setFrameStudio] = useState<{
    source: File | Blob;
    filename?: string;
    mode: "upload" | "existing";
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [hookedCopied, setHookedCopied] = useState(false);
  const [videoCopied, setVideoCopied] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [hookedExpanded, setHookedExpanded] = useState(false);
  const [videoExpanded, setVideoExpanded] = useState(false);
  const [loraExpanded, setLoraExpanded] = useState(false);
  const [loraTagsOpen, setLoraTagsOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaFrameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fullscreenTextareaRef = useRef<HTMLTextAreaElement>(null);
  const hookedTextareaRef = useRef<HTMLTextAreaElement>(null);
  const videoTextareaRef = useRef<HTMLTextAreaElement>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const copiedAllTimerRef = useRef<number | null>(null);
  const hookedCopiedTimerRef = useRef<number | null>(null);
  const videoCopiedTimerRef = useRef<number | null>(null);

  const activeImage = item?.images[0] ?? null;
  const isVideo = isVideoMime(activeImage?.mimeType);
  const hasSourceVideo = isVideo || Boolean(activeImage?.sourceVideoKey);
  const hasHookedPrompts = hookedPrompts.trim().length > 0;
  const videoPromptCount = countFilledVideoPrompts(videoPrompts);
  const hasVideoPrompts = videoPromptCount > 0;
  const pageVisible = usePageVisible();
  useFullscreenMediaCover(lightboxOpen);
  const mediaInView = useMediaInView(mediaFrameRef, {
    enabled: Boolean(activeImage?.cacheKey),
    allowOverFullscreen: lightboxOpen,
  });
  const url = useCulledBlobUrl(activeImage?.cacheKey, mediaInView || (lightboxOpen && pageVisible));
  const posterUrl = useCulledBlobUrl(activeImage?.posterKey, mediaInView && isVideo);
  useVideoRelease(videoRef, isVideo ? url : null);

  useEffect(() => {
    setTitle(item?.name ?? "");
  }, [item?.name, item?.id]);

  useEffect(() => {
    setPrompt(item?.prompt ?? "");
  }, [item?.prompt, item?.id]);

  useEffect(() => {
    setHookedPrompts(item?.hookedPrompts ?? "");
  }, [item?.hookedPrompts, item?.id]);

  useEffect(() => {
    setVideoPrompts(normalizeVideoPrompts(item?.videoPrompts));
  }, [item?.videoPrompts, item?.id]);

  useEffect(() => {
    setSelectedLoras(normalizeLoras(item?.loras));
  }, [item?.loras, item?.id]);

  useEffect(() => {
    setLoraTagsOpen(false);
  }, [item?.id]);

  useEffect(() => {
    if (!promptExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = fullscreenTextareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPromptExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [promptExpanded]);

  useEffect(() => {
    if (!hookedExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = hookedTextareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHookedExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hookedExpanded]);

  useEffect(() => {
    if (!videoExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = videoTextareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVideoExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [videoExpanded]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      if (copiedAllTimerRef.current) window.clearTimeout(copiedAllTimerRef.current);
      if (hookedCopiedTimerRef.current) window.clearTimeout(hookedCopiedTimerRef.current);
      if (videoCopiedTimerRef.current) window.clearTimeout(videoCopiedTimerRef.current);
    };
  }, []);

  if (!item) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-start justify-center px-5 py-12">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.12] bg-[#242426] px-3.5 text-sm font-medium text-[#f5f5f7] hover:bg-[#2c2c2e]"
        >
          <ArrowLeft className="size-4 text-[#0a84ff]" />
          <span>Back</span>
        </button>
        <p className="mt-6 text-sm text-[#98989f]">This card is no longer in the library.</p>
      </main>
    );
  }

  function handleCopy() {
    navigator.vibrate?.(15);
    setCopied(true);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    void copyCardText(prompt).then((ok) => {
      if (!ok) {
        setCopied(false);
        toast("Could not copy the prompt.", true);
        return;
      }
      toast("Prompt copied.");
    });
  }

  function handleCopyAll() {
    navigator.vibrate?.(15);
    const combined = [hookedPrompts.trim(), prompt.trim()].filter(Boolean).join("\n\n");
    setCopiedAll(true);
    if (copiedAllTimerRef.current) window.clearTimeout(copiedAllTimerRef.current);
    copiedAllTimerRef.current = window.setTimeout(() => setCopiedAll(false), 1500);
    void copyCardText(combined).then((ok) => {
      if (!ok) {
        setCopiedAll(false);
        toast("Could not copy prompts.", true);
        return;
      }
      toast("All prompts copied.");
    });
  }

  function handleCopyHooked() {
    navigator.vibrate?.(15);
    setHookedCopied(true);
    if (hookedCopiedTimerRef.current) window.clearTimeout(hookedCopiedTimerRef.current);
    hookedCopiedTimerRef.current = window.setTimeout(() => setHookedCopied(false), 1500);
    void copyCardText(hookedPrompts).then((ok) => {
      if (!ok) {
        setHookedCopied(false);
        toast("Could not copy hooked prompts.", true);
        return;
      }
      toast("Hooked prompts copied.");
    });
  }

  function handleCopyVideoPrompt() {
    navigator.vibrate?.(15);
    const activeText = videoPrompts[videoPromptSlot];
    setVideoCopied(true);
    if (videoCopiedTimerRef.current) window.clearTimeout(videoCopiedTimerRef.current);
    videoCopiedTimerRef.current = window.setTimeout(() => setVideoCopied(false), 1500);
    void copyCardText(activeText).then((ok) => {
      if (!ok) {
        setVideoCopied(false);
        toast("Could not copy video prompt.", true);
        return;
      }
      toast(`Video prompt ${videoPromptSlot + 1} copied.`);
    });
  }

  function handleVideoPromptChange(slot: 0 | 1 | 2, value: string) {
    const next: [string, string, string] = [...videoPrompts] as [string, string, string];
    next[slot] = value;
    setVideoPrompts(next);
    updateCardVideoPrompts(id, next);
  }

  function handleImageUpload(file: File | null) {
    if (!file) return;
    if (!isImageOrMp4(file)) {
      toast("Choose an image or an MP4 video.", true);
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      toast("Choose a file smaller than 16 MB.", true);
      return;
    }
    if (isVideoMime(file.type)) {
      setFrameStudio({ source: file, filename: file.name, mode: "upload" });
      return;
    }
    setUploading(true);
    void setCardImage(id, file)
      .catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not upload media.", true))
      .finally(() => setUploading(false));
  }

  async function handleOpenFrameEditor() {
    if (!activeImage?.cacheKey) return;
    const videoKey = isVideo ? activeImage.cacheKey : activeImage.sourceVideoKey;
    if (videoKey) {
      try {
        const blob = await getBlob(videoKey);
        if (!blob) {
          toast("Could not load video file.", true);
          return;
        }
        setFrameStudio({
          source: blob,
          filename: isVideo ? activeImage.filename : activeImage.sourceVideoName || "video.mp4",
          mode: "existing",
        });
      } catch {
        toast("Could not load video file.", true);
      }
      return;
    }
    try {
      const blob = await getBlob(activeImage.cacheKey);
      if (!blob) {
        toast("Could not load current thumbnail.", true);
        return;
      }
      const typedBlob = blob.type ? blob : new Blob([blob], { type: activeImage.mimeType || "image/png" });
      setFrameStudio({
        source: typedBlob,
        filename: activeImage.filename,
        mode: "existing",
      });
    } catch {
      toast("Could not load current thumbnail.", true);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    if (file) handleImageUpload(file);
  }

  return (
    <div className="min-h-screen bg-[#161618] text-[#f5f5f7]">
      {/* Sticky Minimal Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#1c1c1e]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-2 px-3.5 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => goBack()}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-2 text-[14px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.06] hover:text-white active:bg-white/[0.08] sm:px-2.5"
          >
            <ArrowLeft className="size-4 shrink-0 text-[#0a84ff]" />
            <span>{backLabel}</span>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label={item.favorited ? "Remove from Favorites" : "Add to Favorites"}
              aria-pressed={!!item.favorited}
              onClick={() => toggleCardFavorite(id)}
              className={`inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-[13px] font-medium transition-colors ${
                item.favorited
                  ? "border-[#f5c542]/45 bg-[#f5c542]/15 text-[#f5c542] hover:bg-[#f5c542]/22"
                  : "border-white/[0.11] bg-[#262629] text-[#e5e5ea] hover:border-white/[0.2] hover:bg-[#303034]"
              }`}
            >
              <Star className={`size-4${item.favorited ? " fill-current" : " text-[#98989f]"}`} />
              <span className="hidden sm:inline">{item.favorited ? "Favorited" : "Favorite"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void convertCard(id).catch((reason: unknown) =>
                  toast(reason instanceof Error ? reason.message : "Could not convert.", true),
                );
              }}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.11] bg-[#262629] px-3 text-[13px] font-medium text-[#e5e5ea] transition-colors hover:border-white/[0.2] hover:bg-[#303034]"
            >
              <Layers className="size-4 text-[#98989f]" />
              <span>Make preset</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className={`hidden h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-[13px] font-semibold transition-colors sm:inline-flex ${
                copied ? "bg-[#30d158] text-[#0b1f10]" : "bg-[#0a84ff] text-white hover:bg-[#2994ff]"
              }`}
            >
              {copied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
              <span>{copied ? "Copied" : "Copy prompt"}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyAll}
              className={`hidden h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-[13px] font-semibold transition-colors sm:inline-flex ${
                copiedAll
                  ? "border-[#30d158] bg-[#30d158] text-[#0b1f10]"
                  : "border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#66b2ff] hover:bg-[#0a84ff]/25"
              }`}
            >
              {copiedAll ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
              <span>{copiedAll ? "Copied all" : "Copy All"}</span>
            </button>

            <button
              type="button"
              aria-label="Delete card"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#ff453a]/35 bg-[#ff453a]/10 px-3 text-[13px] font-medium text-[#ff6961] transition-colors hover:bg-[#ff453a]/20"
            >
              <Trash2 className="size-4" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="mx-auto w-full max-w-[1400px] px-3.5 pt-4 pb-28 sm:px-6 sm:pt-6 sm:pb-12 lg:px-8">
        <div className="mb-4 sm:mb-5">
          <input
            type="text"
            value={title}
            maxLength={300}
            aria-label="Card title"
            placeholder="Untitled card"
            onChange={(event) => {
              setTitle(event.target.value);
              updateCardTitle(id, event.target.value);
            }}
            onBlur={() => {
              const trimmed = title.trim();
              if (!trimmed) {
                setTitle("Untitled card");
                updateCardTitle(id, "Untitled card");
              } else if (trimmed !== title) {
                setTitle(trimmed);
                updateCardTitle(id, trimmed);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            className="w-full rounded-xl border border-transparent bg-transparent px-2.5 py-1.5 text-xl font-semibold tracking-tight text-[#f5f5f7] placeholder:text-[#6e6e73] transition-colors hover:border-white/[0.08] hover:bg-white/[0.03] focus:border-[#0a84ff]/60 focus:bg-[#1c1c1e] focus:outline-none sm:text-2xl"
          />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start lg:gap-8">
          {/* Left Column: Reference Image / Video Upload & Preview */}
          <section aria-label="Card media" className="flex flex-col">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`overflow-hidden rounded-2xl border transition-colors ${
                dragging
                  ? "border-dashed border-[#0a84ff] bg-[#0a84ff]/10"
                  : activeImage
                    ? "border-white/[0.1] bg-[#111113]"
                    : "border-dashed border-white/[0.16] bg-[#1c1c1e] hover:border-white/[0.28] hover:bg-[#222225]"
              }`}
            >
              <div ref={mediaFrameRef} className="relative h-56 lg:h-80">
                {activeImage && url && isVideo ? (
                  <div className="flex h-full w-full items-center justify-center p-2">
                    <video
                      ref={videoRef}
                      src={url}
                      poster={posterUrl || undefined}
                      controls
                      loop
                      playsInline
                      preload="metadata"
                      className="h-full w-full rounded-xl object-contain"
                    />
                  </div>
                ) : activeImage && url ? (
                  <div className="group relative flex h-full w-full items-center justify-center p-2">
                    <button
                      type="button"
                      aria-label="Expand image"
                      onClick={() => setLightboxOpen(true)}
                      className="flex h-full w-full items-center justify-center overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a84ff]"
                    >
                      <img
                        src={url}
                        alt=""
                        decoding="async"
                        className="h-full w-full rounded-xl object-contain"
                      />
                    </button>
                    <button
                      type="button"
                      aria-label="Expand image"
                      onClick={() => setLightboxOpen(true)}
                      className="absolute top-3.5 right-3.5 grid size-9 place-items-center rounded-xl border border-white/15 bg-black/65 text-white backdrop-blur-sm transition-opacity hover:bg-black/80 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                    >
                      <Maximize2 className="size-4" />
                    </button>
                  </div>
                ) : activeImage ? (
                  <div className="grid h-full w-full place-items-center text-sm text-[#8e8e93]">
                    {mediaInView ? (isVideo ? "Loading video…" : "Loading image…") : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] disabled:opacity-60"
                  >
                    <span className="grid size-12 place-items-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-[#98989f]">
                      <Upload className="size-5" />
                    </span>
                    <div>
                      <p className="text-[15px] font-medium text-[#f5f5f7]">
                        {uploading ? "Uploading media…" : "Add an image or MP4"}
                      </p>
                      <p className="mt-1 text-xs text-[#8e8e93]">Click or drop PNG, JPG, WebP, GIF, or MP4</p>
                    </div>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#19191c] px-3 py-2">
                <span
                  className="min-w-0 truncate text-xs text-[#8e8e93]"
                  title={activeImage?.filename || "No media attached"}
                >
                  {activeImage ? activeImage.filename : "No media attached"}
                </span>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!activeImage || uploading}
                    onClick={() => void handleOpenFrameEditor()}
                    title={
                      !activeImage
                        ? "Add media first to open Frame Editor"
                        : hasSourceVideo
                          ? "Open Video Frame Editor for this card's media"
                          : "Open Frame Editor for this card's current thumbnail"
                    }
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-40 ${
                      hasSourceVideo
                        ? "border-[#0a84ff]/45 bg-[#0a84ff]/18 text-[#8ac4ff] hover:bg-[#0a84ff]/28"
                        : "border-white/[0.12] bg-[#242426] text-[#e5e5ea] hover:bg-[#2f2f33]"
                    }`}
                  >
                    <Film className={`size-3.5 shrink-0 ${hasSourceVideo ? "text-[#409cff]" : "text-[#98989f]"}`} />
                    <span>Frame Editor</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.11] bg-[#242426] px-2.5 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-[#2f2f33] disabled:opacity-50"
                  >
                    <Upload className="size-3.5 shrink-0 text-[#98989f]" />
                    <span>{uploading ? "Uploading…" : activeImage ? "Replace" : "Upload"}</span>
                  </button>
                  {activeImage ? (
                    <button
                      type="button"
                      onClick={() => {
                        void clearCardImage(id).catch((reason: unknown) =>
                          toast(reason instanceof Error ? reason.message : "Could not clear media.", true),
                        );
                      }}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#ff453a]/30 bg-[#ff453a]/10 px-2.5 text-xs font-medium text-[#ff6961] transition-colors hover:bg-[#ff453a]/20"
                    >
                      <Trash2 className="size-3.5 shrink-0" />
                      <span>{isVideo ? "Clear video" : "Clear image"}</span>
                    </button>
                  ) : null}
                </div>
              </div>

              <input
                ref={fileInputRef}
                hidden
                type="file"
                accept="image/*,video/mp4"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  handleImageUpload(next);
                }}
              />
              {frameStudio ? (
                <VideoFrameStudio
                  source={frameStudio.source}
                  filename={frameStudio.filename}
                  mode={frameStudio.mode}
                  onCancel={() => setFrameStudio(null)}
                  onKeepVideo={async (posterBlob) => {
                    if (frameStudio.mode === "upload" && frameStudio.source instanceof File) {
                      setUploading(true);
                      try {
                        await setCardImage(id, frameStudio.source, { posterBlob });
                        setFrameStudio(null);
                      } finally {
                        setUploading(false);
                      }
                    } else if (frameStudio.mode === "existing" && isVideo && posterBlob) {
                      setUploading(true);
                      try {
                        await updateCardPoster(id, posterBlob);
                        setFrameStudio(null);
                      } finally {
                        setUploading(false);
                      }
                    } else if (
                      frameStudio.mode === "existing" &&
                      !isVideo &&
                      activeImage?.sourceVideoKey &&
                      posterBlob
                    ) {
                      setUploading(true);
                      try {
                        const sourceBlob = await getBlob(activeImage.sourceVideoKey);
                        if (sourceBlob) {
                          const videoFile = new File(
                            [sourceBlob],
                            activeImage.sourceVideoName || "video.mp4",
                            { type: sourceBlob.type || "video/mp4" },
                          );
                          await setCardImage(id, videoFile, { posterBlob });
                        }
                        setFrameStudio(null);
                      } finally {
                        setUploading(false);
                      }
                    } else {
                      setFrameStudio(null);
                    }
                  }}
                  onUseFrame={async (frameFile) => {
                    setUploading(true);
                    try {
                      if (
                        frameStudio.mode === "upload" &&
                        frameStudio.source instanceof File &&
                        isVideoMime(frameStudio.source.type)
                      ) {
                        await setCardImage(id, frameFile, {
                          sourceVideoBlob: frameStudio.source,
                          sourceVideoName: frameStudio.source.name,
                        });
                      } else if (frameStudio.mode === "existing" && hasSourceVideo) {
                        await setCardImage(id, frameFile, { preserveSourceVideo: true });
                      } else {
                        await setCardImage(id, frameFile);
                      }
                      setFrameStudio(null);
                      toast("Frame saved as card thumbnail.");
                    } finally {
                      setUploading(false);
                    }
                  }}
                />
              ) : null}
            </div>
          </section>

          {/* Right Column: Hooked Prompts + Video Camera Button + Click-to-Expand Prompt Box */}
          <section aria-label="Prompt editor" className="flex flex-col">
            <div className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1c1c1e] transition-colors hover:border-white/[0.2]">
              <div className="flex items-stretch border-b border-white/[0.08]">
                <button
                  type="button"
                  aria-label="Open Hooked Prompts"
                  onClick={() => setHookedExpanded(true)}
                  className={`flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:px-5 ${
                    hasHookedPrompts
                      ? "bg-[#0a84ff]/20 hover:bg-[#0a84ff]/28"
                      : "bg-[#19191c] hover:bg-[#232327]"
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Link2 className={`size-3.5 shrink-0 ${hasHookedPrompts ? "text-[#66b2ff]" : "text-[#98989f]"}`} />
                    <span
                      className={`truncate text-[13px] ${
                        hasHookedPrompts ? "font-semibold text-[#e5f1ff]" : "font-medium text-[#e5e5ea]"
                      }`}
                    >
                      Hooked Prompts
                    </span>
                  </span>
                  <ChevronRight className={`size-4 shrink-0 ${hasHookedPrompts ? "text-[#66b2ff]" : "text-[#8e8e93]"}`} />
                </button>
                <button
                  type="button"
                  aria-label={
                    hasVideoPrompts
                      ? `Open video prompts (${videoPromptCount} saved)`
                      : "Open video prompts"
                  }
                  title={
                    hasVideoPrompts
                      ? `Video prompts (${videoPromptCount}/3 filled)`
                      : "Video prompts"
                  }
                  onClick={() => setVideoExpanded(true)}
                  className={`inline-flex shrink-0 items-center justify-center gap-1.5 border-l border-white/[0.08] px-3.5 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:px-4 ${
                    hasVideoPrompts
                      ? "bg-[#0a84ff]/20 text-[#66b2ff] hover:bg-[#0a84ff]/28"
                      : "bg-[#19191c] text-[#98989f] hover:bg-[#232327] hover:text-[#f5f5f7]"
                  }`}
                >
                  <Video className="size-4 shrink-0" />
                  {hasVideoPrompts ? (
                    <span className="text-[12px] font-semibold tabular-nums text-[#e5f1ff]">
                      {videoPromptCount}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={
                    selectedLoras.length > 0
                      ? `Open LoRA models (${selectedLoras.length} selected)`
                      : "Open LoRA models"
                  }
                  title={
                    selectedLoras.length > 0
                      ? `LoRA models (${selectedLoras.length} selected)`
                      : "LoRA models"
                  }
                  onClick={() => setLoraExpanded(true)}
                  className={`inline-flex shrink-0 items-center justify-center gap-1.5 border-l border-white/[0.08] px-3.5 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:px-4 ${
                    selectedLoras.length > 0
                      ? "bg-[#0a84ff]/20 text-[#66b2ff] hover:bg-[#0a84ff]/28"
                      : "bg-[#19191c] text-[#98989f] hover:bg-[#232327] hover:text-[#f5f5f7]"
                  }`}
                >
                  <BookOpen className="size-4 shrink-0" />
                  {selectedLoras.length > 0 ? (
                    <span className="text-[12px] font-semibold tabular-nums text-[#e5f1ff]">
                      {selectedLoras.length}
                    </span>
                  ) : null}
                </button>
              </div>
              {selectedLoras.length > 0 ? (
                <div className="border-b border-white/[0.08] bg-[#18181b]">
                  <button
                    type="button"
                    aria-expanded={loraTagsOpen}
                    onClick={() => setLoraTagsOpen((open) => !open)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:px-5"
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <BookOpen className="size-3.5 shrink-0 text-[#66b2ff]" />
                      <span className="truncate text-[12.5px] font-medium text-[#e5e5ea]">
                        LoRA Models
                      </span>
                      <span className="text-[11.5px] tabular-nums text-[#8e8e93]">
                        · {selectedLoras.length}
                      </span>
                    </span>
                    <ChevronDown
                      className={`size-4 shrink-0 text-[#8e8e93] transition-transform duration-150 ${
                        loraTagsOpen ? "rotate-180 text-[#66b2ff]" : ""
                      }`}
                    />
                  </button>
                  {loraTagsOpen ? (
                    <div
                      aria-label="Selected LoRA models"
                      className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] px-4 py-2 sm:px-5"
                    >
                      {selectedLoras.map((lora) => (
                        <span
                          key={lora.id}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#0a84ff]/30 bg-[#0a84ff]/12 py-0.5 pr-1 pl-2 font-mono text-[11.5px] text-[#dceeff]"
                        >
                          <button
                            type="button"
                            onClick={() => setLoraExpanded(true)}
                            title={`Edit ${lora.name}`}
                            className="min-w-0 truncate text-left hover:text-white"
                          >
                            {lora.name}
                            <span className="ml-1.5 font-semibold tabular-nums text-[#66b2ff]">
                              {formatLoraStrength(lora.strength)}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${lora.name}`}
                            onClick={() => {
                              const next = selectedLoras.filter((entry) => entry.id !== lora.id);
                              setSelectedLoras(next);
                              updateCardLoras(id, next);
                            }}
                            className="grid size-4 shrink-0 place-items-center rounded text-[#8ac4ff] transition-colors hover:bg-white/[0.12] hover:text-white"
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <button
                type="button"
                aria-label="Open full-screen prompt editor"
                onClick={() => setPromptExpanded(true)}
                className="group relative flex min-h-[240px] w-full flex-1 cursor-text flex-col items-start justify-start p-4 text-left transition-colors hover:bg-[#202023] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:p-5 lg:min-h-[calc(100dvh-184px)]"
              >
                <span
                  className={`block w-full whitespace-pre-wrap break-words font-sans text-[16px] leading-[1.65] sm:text-[15px] ${
                    prompt ? "text-[#f5f5f7]" : "text-[#6e6e73]"
                  }`}
                >
                  {prompt || "Write or paste your prompt…"}
                </span>
              </button>
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Sticky Thumb-Zone Copy Bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.1] bg-[#1c1c1e]/92 px-3.5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:hidden">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-semibold transition-colors active:scale-[0.99] ${
              copied ? "bg-[#30d158] text-[#0b1f10]" : "bg-[#0a84ff] text-white active:bg-[#2994ff]"
            }`}
          >
            {copied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
            <span>{copied ? "Copied" : "Copy prompt"}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyAll}
            className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl border text-[15px] font-semibold transition-colors active:scale-[0.99] ${
              copiedAll
                ? "border-[#30d158] bg-[#30d158] text-[#0b1f10]"
                : "border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#66b2ff] active:bg-[#0a84ff]/25"
            }`}
          >
            {copiedAll ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
            <span>{copiedAll ? "Copied all" : "Copy All"}</span>
          </button>
        </div>
      </div>

      {/* Fullscreen Prompt Editor */}
      {promptExpanded && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Full-screen prompt editor"
              className="fixed inset-0 z-50 flex flex-col bg-[#161618] text-[#f5f5f7]"
            >
              <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#1c1c1e]/95 px-3.5 backdrop-blur-md sm:px-6">
                <button
                  type="button"
                  onClick={() => setPromptExpanded(false)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.11] bg-[#262629] px-3.5 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#303034]"
                >
                  <Minimize2 className="size-4 text-[#98989f]" />
                  <span>Done</span>
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-[13px] font-semibold transition-colors ${
                      copied ? "bg-[#30d158] text-[#0b1f10]" : "bg-[#0a84ff] text-white hover:bg-[#2994ff]"
                    }`}
                  >
                    {copied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
                    <span>{copied ? "Copied" : "Copy prompt"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyAll}
                    className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-[13px] font-semibold transition-colors ${
                      copiedAll
                        ? "border-[#30d158] bg-[#30d158] text-[#0b1f10]"
                        : "border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#66b2ff] hover:bg-[#0a84ff]/25"
                    }`}
                  >
                    {copiedAll ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
                    <span>{copiedAll ? "Copied all" : "Copy All"}</span>
                  </button>
                </div>
              </header>
              <textarea
                ref={fullscreenTextareaRef}
                autoFocus
                value={prompt}
                aria-label="Prompt"
                placeholder="Write or paste your prompt…"
                onChange={(event) => {
                  setPrompt(event.target.value);
                  updateCardPrompt(id, event.target.value);
                }}
                className="min-h-0 flex-1 w-full resize-none bg-transparent p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] font-sans text-[16px] leading-[1.7] text-[#f5f5f7] placeholder:text-[#6e6e73] outline-none sm:p-6 lg:p-8"
              />
            </div>,
            document.body,
          )
        : null}

      {/* Fullscreen Hooked Prompts Editor */}
      {hookedExpanded && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Hooked Prompts"
              className="fixed inset-0 z-50 flex flex-col bg-[#161618] text-[#f5f5f7]"
            >
              <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#1c1c1e]/95 px-3.5 backdrop-blur-md sm:px-6">
                <button
                  type="button"
                  onClick={() => setHookedExpanded(false)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.11] bg-[#262629] px-3.5 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#303034]"
                >
                  <Minimize2 className="size-4 text-[#98989f]" />
                  <span>Done</span>
                </button>
                <span className="truncate text-[14px] font-medium text-[#e5e5ea]">Hooked Prompts</span>
                <button
                  type="button"
                  onClick={handleCopyHooked}
                  className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-[13px] font-semibold transition-colors ${
                    hookedCopied
                      ? "border-[#30d158] bg-[#30d158] text-[#0b1f10]"
                      : "border-white/[0.11] bg-[#262629] text-[#f5f5f7] hover:bg-[#303034]"
                  }`}
                >
                  {hookedCopied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
                  <span>{hookedCopied ? "Copied" : "Copy"}</span>
                </button>
              </header>
              <textarea
                ref={hookedTextareaRef}
                autoFocus
                value={hookedPrompts}
                aria-label="Hooked Prompts"
                placeholder="Write or paste hooked prompts…"
                onChange={(event) => {
                  setHookedPrompts(event.target.value);
                  updateCardHookedPrompts(id, event.target.value);
                }}
                className="min-h-0 flex-1 w-full resize-none bg-transparent p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] font-sans text-[16px] leading-[1.7] text-[#f5f5f7] placeholder:text-[#6e6e73] outline-none sm:p-6 lg:p-8"
              />
            </div>,
            document.body,
          )
        : null}

      {/* Fullscreen Video Prompts Editor (3 interchangeable prompt boxes) */}
      {videoExpanded && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Video Prompts"
              className="fixed inset-0 z-50 flex flex-col bg-[#161618] text-[#f5f5f7]"
            >
              <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#1c1c1e]/95 px-3.5 backdrop-blur-md sm:px-6">
                <button
                  type="button"
                  onClick={() => setVideoExpanded(false)}
                  className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/[0.11] bg-[#262629] px-3 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#303034] sm:px-3.5"
                >
                  <Minimize2 className="size-4 text-[#98989f]" />
                  <span className="hidden sm:inline">Done</span>
                </button>

                <div
                  role="tablist"
                  aria-label="Video prompt slots"
                  className="inline-flex min-w-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-[#141416] p-1"
                >
                  {([0, 1, 2] as const).map((slot) => {
                    const active = videoPromptSlot === slot;
                    const filled = videoPrompts[slot].trim().length > 0;
                    return (
                      <button
                        key={slot}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setVideoPromptSlot(slot);
                          setVideoCopied(false);
                          window.requestAnimationFrame(() => {
                            const el = videoTextareaRef.current;
                            if (el) {
                              el.focus();
                              el.setSelectionRange(el.value.length, el.value.length);
                            }
                          });
                        }}
                        className={`relative inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold transition-colors sm:px-3.5 ${
                          active
                            ? "bg-[#0a84ff] text-white shadow-[0_1px_6px_rgba(10,132,255,0.4)]"
                            : "text-[#b0b0b6] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                        }`}
                      >
                        <Video className="hidden size-3.5 shrink-0 sm:block" />
                        <span>
                          <span className="hidden sm:inline">Prompt </span>
                          {slot + 1}
                        </span>
                        {filled ? (
                          <span
                            aria-hidden="true"
                            className={`size-1.5 shrink-0 rounded-full ${
                              active ? "bg-white" : "bg-[#0a84ff]"
                            }`}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleCopyVideoPrompt}
                  className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-[13px] font-semibold transition-colors sm:px-3.5 ${
                    videoCopied
                      ? "border-[#30d158] bg-[#30d158] text-[#0b1f10]"
                      : "border-white/[0.11] bg-[#262629] text-[#f5f5f7] hover:bg-[#303034]"
                  }`}
                >
                  {videoCopied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
                  <span className="hidden sm:inline">{videoCopied ? "Copied" : "Copy"}</span>
                </button>
              </header>
              <textarea
                key={videoPromptSlot}
                ref={videoTextareaRef}
                autoFocus
                value={videoPrompts[videoPromptSlot]}
                aria-label={`Video prompt ${videoPromptSlot + 1}`}
                placeholder={`Write or paste video prompt ${videoPromptSlot + 1}…`}
                onChange={(event) => handleVideoPromptChange(videoPromptSlot, event.target.value)}
                className="min-h-0 flex-1 w-full resize-none bg-transparent p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] font-sans text-[16px] leading-[1.7] text-[#f5f5f7] placeholder:text-[#6e6e73] outline-none sm:p-6 lg:p-8"
              />
            </div>,
            document.body,
          )
        : null}

      {/* Fullscreen LoRA Models Selector */}
      {loraExpanded ? (
        <LoraPickerPage
          selected={selectedLoras}
          onChange={(next) => {
            setSelectedLoras(next);
            updateCardLoras(id, next);
          }}
          onClose={() => setLoraExpanded(false)}
        />
      ) : null}

      {/* Fullscreen Image Lightbox */}
      {lightboxOpen && url && !isVideo && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Image preview"
              onClick={() => setLightboxOpen(false)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4 backdrop-blur-sm"
            >
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setLightboxOpen(false)}
                className="absolute top-4 right-4 grid size-11 place-items-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-white/15"
              >
                <X className="size-5" />
              </button>
              <img
                src={url}
                alt=""
                onClick={(event) => event.stopPropagation()}
                className="max-h-[90dvh] max-w-[94vw] rounded-xl object-contain"
              />
            </div>,
            document.body,
          )
        : null}

      {/* Centered Delete Confirmation */}
      {confirmDelete ? (
        <Confirm
          title="Delete this card?"
          body="This card and its image will be removed from the library."
          confirmLabel="Delete card"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void deleteCards([id]).catch((reason: unknown) =>
              toast(reason instanceof Error ? reason.message : "Could not delete the card.", true),
            );
          }}
        />
      ) : null}
    </div>
  );
}





function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-40 grid place-items-center bg-ink/70 p-4" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-auto rounded-3xl bg-surface p-5 text-fg ring-1 ring-line"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-2xl">{title}</h2>
          <button type="button" aria-label="Close" className="grid size-10 place-items-center text-xl" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.body,
  );
}

function Confirm({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p className="text-sm text-muted">{body}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="h-11 px-4 text-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="h-11 rounded-full bg-danger px-4 text-sm text-paper" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
