import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Film,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  ImagePlus,
  Layers,
  List,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { CulledImage } from "@/lib/vault/media-culling";
import { useVault } from "@/lib/vault/store";
import { cardDepthHandlers } from "@/lib/vault/use-card-depth";
import type { Folder, Preset, PresetTag, Thumbnail } from "@/lib/vault/types";
import { CloudAccountMenuSection } from "./cloud-account-menu";

type SortMode = "starred" | "newest" | "oldest" | "title-asc" | "title-desc";

const SORT_OPTIONS: Array<{ value: SortMode; label: string }> = [
  { value: "starred", label: "Starred first" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title-asc", label: "Title A–Z" },
  { value: "title-desc", label: "Title Z–A" },
];

function copyPromptText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => copyPromptTextFallback(text),
    );
  }
  return Promise.resolve(copyPromptTextFallback(text));
}

function copyPromptTextFallback(text: string): boolean {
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

function formatShortDate(timestamp: number): string {
  try {
    const date = new Date(timestamp);
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildFolderAncestors(folderId: string | null, folderMap: Map<string, Folder>): Folder[] {
  const trail: Folder[] = [];
  const seen = new Set<string>();
  let cursor = folderId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = folderMap.get(cursor);
    if (!folder) break;
    trail.unshift(folder);
    cursor = folder.parentId ?? null;
  }
  return trail;
}

function buildFlattenedFolders(
  folders: Folder[],
  parentId: string | null = null,
  depth = 0,
  visited = new Set<string>(),
): Array<{ folder: Folder; depth: number; pathLabel: string }> {
  const children = folders
    .filter((f) => (f.parentId || null) === parentId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const result: Array<{ folder: Folder; depth: number; pathLabel: string }> = [];
  for (const child of children) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    const prefix = depth > 0 ? `${"— ".repeat(depth)}` : "";
    result.push({ folder: child, depth, pathLabel: `${prefix}${child.name}` });
    result.push(...buildFlattenedFolders(folders, child.id, depth + 1, visited));
  }
  return result;
}

export function PresetsWorkspace({
  folderId,
  setFolderId,
}: {
  folderId: string | null;
  setFolderId: (id: string | null) => void;
}) {
  const folders = useVault((s) => s.folders);
  const presets = useVault((s) => s.presets);
  const isListLayout = useVault((s) => !!s.layouts[folderId ?? "presets"]);
  const toggleLayout = useVault((s) => s.toggleLayout);
  const starredOnly = useVault((s) => s.starredOnly);
  const toggleStarredOnly = useVault((s) => s.toggleStarredOnly);
  const selectMode = useVault((s) => s.selectMode);
  const toggleSelect = useVault((s) => s.toggleSelect);
  const selected = useVault((s) => s.selected);
  const toggleSelected = useVault((s) => s.toggleSelected);
  const setSelected = useVault((s) => s.setSelected);
  const setScreen = useVault((s) => s.setScreen);
  const updatePreset = useVault((s) => s.updatePreset);
  const deletePreset = useVault((s) => s.deletePreset);
  const deleteSelectedPresets = useVault((s) => s.deleteSelectedPresets);
  const moveSelected = useVault((s) => s.moveSelected);
  const deleteFolder = useVault((s) => s.deleteFolder);
  const exportPresets = useVault((s) => s.exportPresets);
  const importPresets = useVault((s) => s.importPresets);
  const savePresetDraft = useVault((s) => s.savePresetDraft);
  const convertPreset = useVault((s) => s.convertPreset);
  const convertPresetFolderToLibrary = useVault((s) => s.convertPresetFolderToLibrary);
  const cloudUser = useVault((s) => s.cloudUser);
  const savingPresetsToLocal = useVault((s) => s.savingPresetsToLocal);
  const transferPresetsToLocal = useVault((s) => s.transferPresetsToLocal);
  const toast = useVault((s) => s.toast);

  const [browseAll, setBrowseAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("starred");
  const [mobileDockOpen, setMobileDockOpen] = useState(false);
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editorState, setEditorState] = useState<{ mode: "new" } | { mode: "edit"; preset: Preset } | null>(null);
  const [folderDialog, setFolderDialog] = useState<
    { mode: "new"; parentId: string | null } | { mode: "edit"; folder: Folder } | null
  >(null);
  const [moveDialog, setMoveDialog] = useState<{ ids: string[]; label: string } | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const desktopSearchInputRef = useRef<HTMLInputElement>(null);
  const importPresetsRef = useRef<HTMLInputElement>(null);
  const importFolderRef = useRef<HTMLInputElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const pageId = folderId ?? "presets";
  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const currentFolder = folderId ? (folderMap.get(folderId) ?? null) : null;
  const parentFolder = currentFolder?.parentId ? (folderMap.get(currentFolder.parentId) ?? null) : null;
  const breadcrumbs = useMemo(
    () => (browseAll ? [] : buildFolderAncestors(folderId, folderMap)),
    [browseAll, folderId, folderMap],
  );

  // Compute direct and recursive counts per folder
  const folderStats = useMemo(() => {
    const directPresets = new Map<string, number>();
    const childFolders = new Map<string | null, Folder[]>();
    for (const f of folders) {
      const parent = f.parentId || null;
      const list = childFolders.get(parent) ?? [];
      list.push(f);
      childFolders.set(parent, list);
    }
    for (const p of presets) {
      if (p.folderId) {
        directPresets.set(p.folderId, (directPresets.get(p.folderId) ?? 0) + 1);
      }
    }
    const recursivePresets = new Map<string, number>();
    const computeRecursive = (id: string, stack = new Set<string>()): number => {
      if (recursivePresets.has(id)) return recursivePresets.get(id)!;
      if (stack.has(id)) return 0;
      stack.add(id);
      let count = directPresets.get(id) ?? 0;
      for (const child of childFolders.get(id) ?? []) {
        count += computeRecursive(child.id, stack);
      }
      recursivePresets.set(id, count);
      return count;
    };
    for (const f of folders) computeRecursive(f.id);
    return { directPresets, recursivePresets, childFolders };
  }, [folders, presets]);

  const rootPresetCount = useMemo(() => presets.filter((p) => !p.folderId).length, [presets]);
  const totalStarredCount = useMemo(() => presets.filter((p) => !!p.starred).length, [presets]);

  // Expand ancestor folders automatically when navigating into a nested folder
  useEffect(() => {
    if (!folderId) return;
    const trail = buildFolderAncestors(folderId, folderMap);
    if (trail.length > 1) {
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const ancestor of trail.slice(0, -1)) {
          next[ancestor.id] = true;
        }
        return next;
      });
    }
  }, [folderId, folderMap]);

  // Keyboard shortcut: "/" to focus desktop search
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      desktopSearchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!mobileDockOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileDockOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileDockOpen]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleFolders = useMemo(() => {
    if (browseAll) return [];
    const list = folders
      .filter((f) => (f.parentId || null) === folderId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!normalizedQuery) return list;
    return list.filter((f) => f.name.toLowerCase().includes(normalizedQuery));
  }, [browseAll, folders, folderId, normalizedQuery]);

  const scopedPresets = useMemo(() => {
    if (browseAll) return presets;
    return presets.filter((preset) => (preset.folderId || null) === folderId);
  }, [browseAll, presets, folderId]);

  const visiblePresets = useMemo(() => {
    const filtered = scopedPresets
      .filter((preset) => !starredOnly || preset.starred)
      .filter((preset) => {
        if (!normalizedQuery) return true;
        if (preset.title.toLowerCase().includes(normalizedQuery)) return true;
        if (preset.prompt.toLowerCase().includes(normalizedQuery)) return true;
        if (
          preset.tags?.some(
            (tag) =>
              tag.name.toLowerCase().includes(normalizedQuery) ||
              tag.info.toLowerCase().includes(normalizedQuery),
          )
        ) {
          return true;
        }
        const folderName = preset.folderId ? folderMap.get(preset.folderId)?.name : "";
        if (folderName && folderName.toLowerCase().includes(normalizedQuery)) return true;
        return false;
      });

    return filtered.slice().sort((a, b) => {
      if (sortMode === "starred") {
        return Number(!!b.starred) - Number(!!a.starred) || a.createdAt - b.createdAt;
      }
      if (sortMode === "newest") return b.createdAt - a.createdAt;
      if (sortMode === "oldest") return a.createdAt - b.createdAt;
      if (sortMode === "title-asc") return a.title.localeCompare(b.title);
      return b.title.localeCompare(a.title);
    });
  }, [scopedPresets, starredOnly, normalizedQuery, folderMap, sortMode]);

  const visiblePresetIds = useMemo(() => visiblePresets.map((p) => p.id), [visiblePresets]);
  const allVisibleSelected = visiblePresetIds.length > 0 && visiblePresetIds.every((id) => selected.includes(id));
  const selectedInViewCount = useMemo(
    () => selected.filter((id) => visiblePresetIds.includes(id)).length,
    [selected, visiblePresetIds],
  );
  const scopedStarredCount = useMemo(() => scopedPresets.filter((p) => !!p.starred).length, [scopedPresets]);

  function openFolder(id: string | null, allMode = false) {
    setBrowseAll(allMode);
    setFolderId(id);
    setMobileFoldersOpen(false);
  }

  function handleCopyPreset(preset: Preset, event?: MouseEvent) {
    event?.stopPropagation();
    void copyPromptText(preset.prompt).then((ok) => {
      if (!ok) {
        toast("Could not copy the prompt.", true);
        return;
      }
      setCopiedId(preset.id);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
      toast(`Copied "${preset.title}".`);
    });
  }

  function handleDuplicatePreset(preset: Preset) {
    let candidate = `${preset.title} copy`;
    let n = 2;
    const existingTitles = new Set(presets.map((p) => p.title.toLowerCase()));
    while (existingTitles.has(candidate.toLowerCase())) {
      candidate = `${preset.title} copy ${n}`;
      n += 1;
    }
    void savePresetDraft({
      title: candidate,
      prompt: preset.prompt,
      folderId: preset.folderId ?? null,
      thumbnail: preset.thumbnail ?? null,
      starred: preset.starred,
      tags: preset.tags,
    }).catch((reason: unknown) => {
      toast(reason instanceof Error ? reason.message : "Could not duplicate preset.", true);
    });
  }

  function requestDeletePreset(preset: Preset) {
    setConfirmState({
      title: `Delete "${preset.title}"?`,
      body: "This preset and its thumbnail will be permanently removed from your vault.",
      confirmLabel: "Delete preset",
      onConfirm: () => {
        setConfirmState(null);
        void deletePreset(preset.id);
      },
    });
  }

  function requestDeleteFolder(folder: Folder) {
    const count = folderStats.recursivePresets.get(folder.id) ?? 0;
    setConfirmState({
      title: `Delete folder "${folder.name}"?`,
      body:
        count > 0
          ? `The folder will be removed, and its ${count} preset${count === 1 ? "" : "s"} and any subfolders will safely move up one level.`
          : "This empty folder will be removed. Any subfolders inside it will move up one level.",
      confirmLabel: "Delete folder",
      onConfirm: () => {
        setConfirmState(null);
        void deleteFolder(folder.id).then(() => {
          if (folderId === folder.id) {
            setFolderId(folder.parentId ?? null);
          }
        });
      },
    });
  }

  function requestDeleteSelected() {
    if (!selected.length) return;
    setConfirmState({
      title: `Delete ${selected.length} preset${selected.length === 1 ? "" : "s"}?`,
      body: "The selected presets will be permanently removed from your vault.",
      confirmLabel: `Delete ${selected.length}`,
      onConfirm: () => {
        setConfirmState(null);
        void deleteSelectedPresets();
      },
    });
  }

  async function handleBatchStar(star: boolean) {
    if (!selected.length) return;
    await Promise.all(selected.map((id) => updatePreset(id, { starred: star })));
    toast(
      star
        ? `Starred ${selected.length} preset${selected.length === 1 ? "" : "s"}.`
        : `Removed star from ${selected.length} preset${selected.length === 1 ? "" : "s"}.`,
    );
  }

  async function handleMovePresets(ids: string[], destinationId: string | null) {
    if (selectMode && ids.length === selected.length && ids.every((id) => selected.includes(id))) {
      await moveSelected(destinationId);
    } else {
      await Promise.all(ids.map((id) => updatePreset(id, { folderId: destinationId ?? undefined })));
      toast(ids.length === 1 ? "Preset moved." : `${ids.length} presets moved.`);
    }
  }

  function handleConvertFolderToLibrary(folder: Folder) {
    setMobileFoldersOpen(false);
    setMobileOptionsOpen(false);
    void convertPresetFolderToLibrary(folder.id).catch((err) => {
      toast(err instanceof Error ? err.message : "Could not convert folder.", true);
    });
  }

  const hasActiveFilters = Boolean(normalizedQuery || starredOnly);
  const hasCustomOptions = sortMode !== "starred" || selectMode;
  const workspaceTitle = browseAll
    ? starredOnly
      ? "Starred presets"
      : "All folders"
    : currentFolder
      ? currentFolder.name
      : "Main presets";

  const sidebarContent = (isMobileSheet: boolean) => (
    <div className="flex h-full flex-col">
      {/* Library Scope Views */}
      <div className={isMobileSheet ? "px-4 pt-2 pb-3" : "p-3"}>
        <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#8e8e93]">Views</p>
        <nav className="space-y-1" aria-label="Preset views">
          <button
            type="button"
            onClick={() => {
              if (starredOnly) toggleStarredOnly();
              openFolder(null, false);
            }}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 text-left font-medium transition-colors ${
              isMobileSheet ? "min-h-[44px] text-[15px]" : "h-9 rounded-lg px-2.5 text-[13px]"
            } ${
              !browseAll && folderId === null && !starredOnly
                ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/40"
                : "text-[#c7c7cc] hover:bg-white/[0.05] hover:text-[#f5f5f7]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Layers
                className={`size-4 shrink-0 ${!browseAll && folderId === null && !starredOnly ? "text-[#0a84ff]" : "text-[#8e8e93]"}`}
              />
              <span className="truncate">Main presets</span>
            </span>
            <span className="text-xs tabular-nums text-[#8e8e93]">{rootPresetCount}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (starredOnly) toggleStarredOnly();
              openFolder(null, true);
            }}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 text-left font-medium transition-colors ${
              isMobileSheet ? "min-h-[44px] text-[15px]" : "h-9 rounded-lg px-2.5 text-[13px]"
            } ${
              browseAll && !starredOnly
                ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/40"
                : "text-[#c7c7cc] hover:bg-white/[0.05] hover:text-[#f5f5f7]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Grid2x2 className={`size-4 shrink-0 ${browseAll && !starredOnly ? "text-[#0a84ff]" : "text-[#8e8e93]"}`} />
              <span className="truncate">All folders</span>
            </span>
            <span className="text-xs tabular-nums text-[#8e8e93]">{presets.length}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!starredOnly) toggleStarredOnly();
              setBrowseAll(true);
              setFolderId(null);
              setMobileFoldersOpen(false);
            }}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 text-left font-medium transition-colors ${
              isMobileSheet ? "min-h-[44px] text-[15px]" : "h-9 rounded-lg px-2.5 text-[13px]"
            } ${
              starredOnly && browseAll
                ? "bg-[#f5c542]/14 text-[#f5f5f7] ring-1 ring-inset ring-[#f5c542]/40"
                : "text-[#c7c7cc] hover:bg-white/[0.05] hover:text-[#f5f5f7]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Star
                className={`size-4 shrink-0 ${starredOnly && browseAll ? "fill-[#f5c542] text-[#f5c542]" : "text-[#8e8e93]"}`}
              />
              <span className="truncate">Starred</span>
            </span>
            <span className="text-xs tabular-nums text-[#8e8e93]">{totalStarredCount}</span>
          </button>
        </nav>
      </div>

      {/* Folder Tree */}
      <div
        className={`flex min-h-0 flex-1 flex-col border-t border-white/[0.08] ${
          isMobileSheet ? "px-4 pt-3 pb-3" : "px-3 pt-3 pb-2"
        }`}
      >
        <div className="mb-1.5 flex items-center justify-between px-2.5">
          <p className="text-[11px] font-medium tracking-wide text-[#8e8e93]">
            Folders{folders.length ? ` · ${folders.length}` : ""}
          </p>
          <button
            type="button"
            onClick={() => {
              setMobileFoldersOpen(false);
              setFolderDialog({ mode: "new", parentId: browseAll ? null : folderId });
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2 font-medium text-[#0a84ff] transition-colors hover:bg-[#0a84ff]/12 ${
              isMobileSheet ? "min-h-[36px] text-[13px]" : "py-1 text-xs"
            }`}
            title="Create new folder"
          >
            <Plus className="size-3.5" />
            <span>New</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5 [touch-action:pan-y]">
          {folders.length === 0 ? (
            <div className="mx-1 mt-1 rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-3.5 text-left">
              <p className="text-xs leading-relaxed text-[#98989f]">
                Organize workflows, LoRAs, and prompt styles into nested folders.
              </p>
              <button
                type="button"
                onClick={() => {
                  setMobileFoldersOpen(false);
                  setFolderDialog({ mode: "new", parentId: null });
                }}
                className="mt-2.5 inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#0a84ff] hover:text-[#409cff]"
              >
                <FolderPlus className="size-3.5" />
                <span>Create first folder</span>
              </button>
            </div>
          ) : (
            <FolderTreeList
              parentId={null}
              depth={0}
              touchMode={isMobileSheet}
              activeFolderId={browseAll ? null : folderId}
              childFoldersMap={folderStats.childFolders}
              recursiveCounts={folderStats.recursivePresets}
              expanded={expandedFolders}
              onToggleExpand={(id) => setExpandedFolders((prev) => ({ ...prev, [id]: !prev[id] }))}
              onSelect={(id) => openFolder(id, false)}
              onNewSubfolder={(id) => {
                setMobileFoldersOpen(false);
                setFolderDialog({ mode: "new", parentId: id });
              }}
              onRename={(folder) => {
                setMobileFoldersOpen(false);
                setFolderDialog({ mode: "edit", folder });
              }}
              onExport={(folder) => {
                setMobileFoldersOpen(false);
                exportPresets(folder);
              }}
              onConvertToLibrary={handleConvertFolderToLibrary}
              onDelete={(folder) => {
                setMobileFoldersOpen(false);
                requestDeleteFolder(folder);
              }}
            />
          )}
        </div>
      </div>

      {/* Backup & Transfer Section */}
      <div
        className={`border-t border-white/[0.08] ${
          isMobileSheet ? "px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]" : "p-3"
        }`}
      >
        <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#8e8e93]">Transfer</p>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setMobileFoldersOpen(false);
              importPresetsRef.current?.click();
            }}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3 font-medium text-[#c7c7cc] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7] ${
              isMobileSheet ? "min-h-[44px] text-[14px]" : "h-8 rounded-lg px-2.5 text-xs"
            }`}
          >
            <Upload className="size-4 shrink-0 text-[#8e8e93]" />
            <span className="truncate">Import presets JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileFoldersOpen(false);
              importFolderRef.current?.click();
            }}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3 font-medium text-[#c7c7cc] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7] ${
              isMobileSheet ? "min-h-[44px] text-[14px]" : "h-8 rounded-lg px-2.5 text-xs"
            }`}
          >
            <FolderInput className="size-4 shrink-0 text-[#8e8e93]" />
            <span className="truncate">Import folder JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileFoldersOpen(false);
              exportPresets();
            }}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3 font-medium text-[#c7c7cc] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7] ${
              isMobileSheet ? "min-h-[44px] text-[14px]" : "h-8 rounded-lg px-2.5 text-xs"
            }`}
          >
            <Download className="size-4 shrink-0 text-[#8e8e93]" />
            <span className="truncate">Export all presets</span>
          </button>
          {cloudUser ? (
            <button
              type="button"
              disabled={savingPresetsToLocal || (!presets.length && !folders.length)}
              onClick={() => {
                setMobileFoldersOpen(false);
                void transferPresetsToLocal();
              }}
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 font-medium text-[#70b8ff] transition-colors hover:bg-[#0a84ff]/12 hover:text-white disabled:opacity-45 ${
                isMobileSheet ? "min-h-[44px] text-[14px]" : "h-8 rounded-lg px-2.5 text-xs"
              }`}
            >
              <Download className="size-4 shrink-0 text-[#409cff]" />
              <span className="truncate">{savingPresetsToLocal ? "Saving to browser…" : "Save all to browser"}</span>
            </button>
          ) : null}
        </div>
        {isMobileSheet ? (
          <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#1a1a1c] p-2">
            <CloudAccountMenuSection onActionDone={() => setMobileFoldersOpen(false)} />
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="presets-studio mt-0 flex min-h-0 flex-1 flex-col overflow-hidden lg:mt-4 lg:min-h-0 lg:flex-row lg:rounded-2xl lg:border lg:border-white/[0.09] lg:bg-[#18181a]">
      {/* Desktop Left Sidebar */}
      <aside
        aria-label="Preset folders and views"
        className="hidden min-h-0 w-[264px] shrink-0 overflow-hidden border-r border-white/[0.08] bg-[#1c1c1e] lg:flex lg:flex-col"
      >
        {sidebarContent(false)}
      </aside>

      {/* Main Content Canvas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:bg-[#18181a]">

        {/* ================================================================= */}
        {/* DESKTOP HEADER & TOOLBAR (lg and up)                              */}
        {/* ================================================================= */}
        <div className="hidden border-b border-white/[0.08] bg-[#1c1c1e]/60 px-6 py-4 lg:block">
          {/* Breadcrumb Trail */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-[#98989f]">
            <button
              type="button"
              onClick={() => openFolder(null, false)}
              className={`transition-colors hover:text-[#f5f5f7] ${!browseAll && !currentFolder ? "font-medium text-[#f5f5f7]" : ""}`}
            >
              Presets
            </button>

            {browseAll ? (
              <>
                <ChevronRight className="size-3.5 text-[#636366]" aria-hidden="true" />
                <span className="font-medium text-[#f5f5f7]">
                  {starredOnly ? "Starred across all folders" : "All folders"}
                </span>
              </>
            ) : (
              breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <span key={crumb.id} className="inline-flex items-center gap-1.5">
                    <ChevronRight className="size-3.5 text-[#636366]" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => openFolder(crumb.id, false)}
                      className={`max-w-[180px] truncate transition-colors hover:text-[#f5f5f7] ${isLast ? "font-medium text-[#f5f5f7]" : ""}`}
                    >
                      {crumb.name}
                    </button>
                  </span>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="truncate text-2xl font-semibold tracking-tight text-[#f5f5f7]">
                  {workspaceTitle}
                </h2>
                {currentFolder && !browseAll ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setFolderDialog({ mode: "edit", folder: currentFolder })}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#98989f] transition-colors hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                    >
                      <Pencil className="size-3" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => exportPresets(currentFolder)}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#98989f] transition-colors hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                    >
                      <Download className="size-3" />
                      <span>Export</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteFolder(currentFolder)}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#ff6961]/85 transition-colors hover:bg-[#ff453a]/12 hover:text-[#ff6961]"
                    >
                      <Trash2 className="size-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                ) : null}
              </div>

              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-[#8e8e93]">
                <span>
                  {scopedPresets.length} preset{scopedPresets.length === 1 ? "" : "s"}
                </span>
                {!browseAll && visibleFolders.length > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {visibleFolders.length} subfolder{visibleFolders.length === 1 ? "" : "s"}
                    </span>
                  </>
                ) : null}
                {scopedStarredCount > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{scopedStarredCount} starred</span>
                  </>
                ) : null}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {cloudUser ? (
                <button
                  type="button"
                  disabled={savingPresetsToLocal || (!presets.length && !folders.length)}
                  onClick={() => void transferPresetsToLocal()}
                  title="Save all synced presets and folders to this browser's IndexedDB storage"
                  className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/[0.12] bg-[#242426] px-3.5 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:border-white/[0.22] hover:bg-[#2c2c2e] disabled:opacity-45"
                >
                  <Download className="size-4 text-[#409cff]" />
                  <span>{savingPresetsToLocal ? "Saving…" : "Save to browser"}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setFolderDialog({ mode: "new", parentId: browseAll ? null : folderId })}
                className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/[0.12] bg-[#242426] px-3.5 text-[13px] font-medium text-[#f5f5f7] transition-colors hover:border-white/[0.22] hover:bg-[#2c2c2e]"
              >
                <FolderPlus className="size-4 text-[#f5c542]" />
                <span>New folder</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorState({ mode: "new" })}
                className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff]"
              >
                <Plus className="size-4" />
                <span>New preset</span>
              </button>
            </div>
          </div>
        </div>

        {/* Desktop Control Toolbar */}
        <div className="hidden flex-wrap items-center gap-2.5 border-b border-white/[0.08] bg-[#18181a] px-6 py-3 lg:flex">
          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#8e8e93]"
              aria-hidden="true"
            />
            <input
              ref={desktopSearchInputRef}
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search titles, prompts, or tags…"
              aria-label="Search presets"
              className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#222224] pr-8 pl-9 text-[13px] text-[#f5f5f7] placeholder:text-[#7c7c82] focus:border-[#0a84ff]/70 focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#f5f5f7]"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-[#7c7c82]">
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label className="relative inline-flex items-center">
              <ArrowUpDown
                className="pointer-events-none absolute left-2.5 size-3.5 text-[#8e8e93]"
                aria-hidden="true"
              />
              <select
                aria-label="Sort presets"
                value={sortMode}
                onChange={(event) => setSortMode(event.target.value as SortMode)}
                className="h-9 cursor-pointer appearance-none rounded-lg border border-white/[0.1] bg-[#222224] pr-7 pl-8 text-xs font-medium text-[#e5e5ea] focus:border-[#0a84ff]/70 focus:outline-none"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2 size-3.5 text-[#8e8e93]"
                aria-hidden="true"
              />
            </label>

            <div
              className="inline-flex h-9 items-center rounded-lg border border-white/[0.1] bg-[#222224] p-0.5"
              role="group"
              aria-label="Filter by starred"
            >
              <button
                type="button"
                onClick={() => {
                  if (starredOnly) toggleStarredOnly();
                }}
                className={`h-full rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  !starredOnly ? "bg-[#323236] text-[#f5f5f7]" : "text-[#98989f] hover:text-[#f5f5f7]"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!starredOnly) toggleStarredOnly();
                }}
                className={`inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  starredOnly ? "bg-[#323236] text-[#f5c542]" : "text-[#98989f] hover:text-[#f5f5f7]"
                }`}
              >
                <Star className={`size-3 ${starredOnly ? "fill-[#f5c542] text-[#f5c542]" : ""}`} />
                <span>Starred</span>
              </button>
            </div>

            <div
              className="inline-flex h-9 items-center rounded-lg border border-white/[0.1] bg-[#222224] p-0.5"
              role="group"
              aria-label="Layout view"
            >
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={!isListLayout}
                onClick={() => {
                  if (isListLayout) toggleLayout(pageId);
                }}
                className={`inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  !isListLayout ? "bg-[#323236] text-[#f5f5f7]" : "text-[#98989f] hover:text-[#f5f5f7]"
                }`}
              >
                <Grid2x2 className="size-3.5" />
                <span>Grid</span>
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={isListLayout}
                onClick={() => {
                  if (!isListLayout) toggleLayout(pageId);
                }}
                className={`inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  isListLayout ? "bg-[#323236] text-[#f5f5f7]" : "text-[#98989f] hover:text-[#f5f5f7]"
                }`}
              >
                <List className="size-3.5" />
                <span>List</span>
              </button>
            </div>

            <button
              type="button"
              aria-pressed={selectMode}
              onClick={toggleSelect}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                selectMode
                  ? "border-[#0a84ff]/60 bg-[#0a84ff]/15 text-[#f5f5f7]"
                  : "border-white/[0.1] bg-[#222224] text-[#c7c7cc] hover:border-white/[0.2] hover:text-[#f5f5f7]"
              }`}
            >
              <CheckSquare className="size-3.5" />
              <span>{selectMode ? "Done" : "Select"}</span>
            </button>
          </div>
        </div>

        {/* Desktop Inline Batch Selection Bar */}
        {selectMode ? (
          <div className="hidden flex-wrap items-center justify-between gap-3 border-b border-[#0a84ff]/25 bg-[#0a84ff]/[0.08] px-6 py-2.5 lg:flex">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold tabular-nums text-[#f5f5f7]">
                {selectedInViewCount} of {visiblePresets.length} selected
              </span>
              <button
                type="button"
                disabled={!visiblePresetIds.length}
                onClick={() => setSelected(allVisibleSelected ? [] : visiblePresetIds)}
                className="font-medium text-[#409cff] hover:underline disabled:opacity-40"
              >
                {allVisibleSelected ? "Clear selection" : "Select all"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!selected.length}
                onClick={() => void handleBatchStar(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#242426] px-2.5 text-xs font-medium text-[#f5f5f7] hover:bg-[#2c2c2e] disabled:opacity-40"
              >
                <Star className="size-3.5 text-[#f5c542]" />
                <span>Star</span>
              </button>
              <button
                type="button"
                disabled={!selected.length}
                onClick={() =>
                  setMoveDialog({
                    ids: selected,
                    label: `${selected.length} preset${selected.length === 1 ? "" : "s"}`,
                  })
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#242426] px-2.5 text-xs font-medium text-[#f5f5f7] hover:bg-[#2c2c2e] disabled:opacity-40"
              >
                <FolderInput className="size-3.5 text-[#0a84ff]" />
                <span>Move</span>
              </button>
              <button
                type="button"
                disabled={!selected.length}
                onClick={requestDeleteSelected}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#ff453a]/35 bg-[#ff453a]/12 px-2.5 text-xs font-medium text-[#ff6961] hover:bg-[#ff453a]/20 disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                onClick={toggleSelect}
                className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {/* ================================================================= */}
        {/* MAIN SCROLLABLE CONTENT AREA                                      */}
        {/* ================================================================= */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pt-0 [touch-action:pan-y] lg:px-6 lg:py-5 ${
            selectMode ? "pb-44 lg:pb-5" : "pb-24 lg:pb-5"
          }`}
        >
          {/* Subfolders Section */}
          {visibleFolders.length > 0 ? (
            <section aria-label="Subfolders" className="mb-5 lg:mb-7">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold tracking-wide text-[#98989f]">
                  Folders <span className="font-normal tabular-nums text-[#7c7c82]">· {visibleFolders.length}</span>
                </h3>
              </div>
              <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-3 2xl:grid-cols-4">
                {visibleFolders.map((folder) => (
                  <SubfolderTile
                    key={folder.id}
                    folder={folder}
                    presetCount={folderStats.recursivePresets.get(folder.id) ?? 0}
                    subfolderCount={(folderStats.childFolders.get(folder.id) ?? []).length}
                    onOpen={() => openFolder(folder.id, false)}
                    onNewSubfolder={() => setFolderDialog({ mode: "new", parentId: folder.id })}
                    onRename={() => setFolderDialog({ mode: "edit", folder })}
                    onExport={() => exportPresets(folder)}
                    onConvertToLibrary={() => handleConvertFolderToLibrary(folder)}
                    onDelete={() => requestDeleteFolder(folder)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Presets Section */}
          {visiblePresets.length > 0 ? (
            <section aria-label="Preset cards">
              <div className="mb-2.5 hidden items-center justify-between gap-2 lg:flex">
                <h3 className="text-xs font-semibold tracking-wide text-[#98989f]">
                  Presets{" "}
                  <span className="font-normal tabular-nums text-[#7c7c82]">
                    · {visiblePresets.length}
                    {hasActiveFilters && scopedPresets.length !== visiblePresets.length
                      ? ` of ${scopedPresets.length}`
                      : ""}
                  </span>
                </h3>
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      if (starredOnly) toggleStarredOnly();
                    }}
                    className="text-xs font-medium text-[#0a84ff] hover:text-[#409cff]"
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>

              {!isListLayout ? (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4 2xl:grid-cols-4">
                  {visiblePresets.map((preset) => (
                    <PresetGridCard
                      key={preset.id}
                      preset={preset}
                      folderName={browseAll && preset.folderId ? folderMap.get(preset.folderId)?.name : undefined}
                      selectMode={selectMode}
                      isSelected={selected.includes(preset.id)}
                      isCopied={copiedId === preset.id}
                      onOpen={() =>
                        selectMode ? toggleSelected(preset.id) : setScreen({ name: "preset", id: preset.id })
                      }
                      onCopy={(e) => handleCopyPreset(preset, e)}
                      onToggleStar={(e) => {
                        e.stopPropagation();
                        void updatePreset(preset.id, { starred: !preset.starred });
                      }}
                      onEdit={() => setEditorState({ mode: "edit", preset })}
                      onConvert={() => {
                        void convertPreset(preset.id).catch((reason: unknown) =>
                          toast(reason instanceof Error ? reason.message : "Could not convert preset.", true),
                        );
                      }}
                      onDuplicate={() => handleDuplicatePreset(preset)}
                      onMove={() => setMoveDialog({ ids: [preset.id], label: `"${preset.title}"` })}
                      onDelete={() => requestDeletePreset(preset)}
                    />
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.07] overflow-hidden rounded-2xl border border-white/[0.09] bg-[#202022]">
                  {visiblePresets.map((preset) => (
                    <PresetListRow
                      key={preset.id}
                      preset={preset}
                      folderName={browseAll && preset.folderId ? folderMap.get(preset.folderId)?.name : undefined}
                      selectMode={selectMode}
                      isSelected={selected.includes(preset.id)}
                      isCopied={copiedId === preset.id}
                      onOpen={() =>
                        selectMode ? toggleSelected(preset.id) : setScreen({ name: "preset", id: preset.id })
                      }
                      onCopy={(e) => handleCopyPreset(preset, e)}
                      onToggleStar={(e) => {
                        e.stopPropagation();
                        void updatePreset(preset.id, { starred: !preset.starred });
                      }}
                      onEdit={() => setEditorState({ mode: "edit", preset })}
                      onConvert={() => {
                        void convertPreset(preset.id).catch((reason: unknown) =>
                          toast(reason instanceof Error ? reason.message : "Could not convert preset.", true),
                        );
                      }}
                      onDuplicate={() => handleDuplicatePreset(preset)}
                      onMove={() => setMoveDialog({ ids: [preset.id], label: `"${preset.title}"` })}
                      onDelete={() => requestDeletePreset(preset)}
                    />
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* Actionable Empty States — Compact & Frameless on Mobile, Framed on Desktop */}
          {visiblePresets.length === 0 && visibleFolders.length === 0 ? (
            hasActiveFilters ? (
              <div className="mx-auto my-6 flex max-w-md flex-col items-center px-4 py-8 text-center lg:my-12 lg:rounded-2xl lg:border lg:border-white/[0.08] lg:bg-[#1e1e20] lg:px-6 lg:py-10">
                <div className="grid size-11 place-items-center rounded-xl border border-white/[0.08] bg-[#262629] text-[#98989f]">
                  <Search className="size-5" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-[#f5f5f7]">
                  No presets match your filters
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#98989f]">
                  {normalizedQuery
                    ? `No presets or folders matched "${searchQuery.trim()}".`
                    : "There are no starred presets in this location yet."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    if (starredOnly) toggleStarredOnly();
                  }}
                  className="mt-5 inline-flex h-11 items-center justify-center rounded-xl bg-[#2c2c2e] px-5 text-[14px] font-medium text-[#f5f5f7] ring-1 ring-white/[0.12] transition-colors hover:bg-[#363639]"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <div className="mx-auto my-6 flex max-w-lg flex-col items-center rounded-2xl border border-white/[0.08] bg-[#1e1e20]/80 px-5 py-8 text-center lg:my-12 lg:bg-[#1e1e20] lg:px-6 lg:py-12">
                <div className="grid size-12 place-items-center rounded-2xl border border-white/[0.1] bg-[#262629] text-[#0a84ff]">
                  <Layers className="size-5" />
                </div>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-[#f5f5f7]">
                  {currentFolder ? `"${currentFolder.name}" is empty` : "No presets saved yet"}
                </h3>
                <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-[#98989f]">
                  {currentFolder
                    ? "Create a ComfyUI prompt preset here, add a subfolder, or move presets into this folder."
                    : "Save reusable ComfyUI prompts with reference images, MP4 previews, and tags, or import a preset backup."}
                </p>
                <div className="mt-6 flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-center">
                  <button
                    type="button"
                    onClick={() => setEditorState({ mode: "new" })}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#2994ff] sm:h-10 sm:w-auto sm:text-[13px]"
                  >
                    <Plus className="size-4" />
                    <span>New preset</span>
                  </button>
                  <div className="grid grid-cols-2 gap-2.5 sm:flex">
                    <button
                      type="button"
                      onClick={() => setFolderDialog({ mode: "new", parentId: browseAll ? null : folderId })}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#262629] px-3.5 text-[13.5px] font-medium text-[#f5f5f7] transition-colors hover:bg-[#303034] sm:h-10 sm:text-[13px]"
                    >
                      <FolderPlus className="size-4 text-[#f5c542]" />
                      <span>New folder</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => importPresetsRef.current?.click()}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-transparent px-3.5 text-[13.5px] font-medium text-[#c7c7cc] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
                    >
                      <Upload className="size-4" />
                      <span>Import JSON</span>
                    </button>
                  </div>
                </div>
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* ================================================================= */}
      {/* MOBILE EDGE-TO-EDGE BOTTOM FOOTER BAR + SLIDE-UP MENU (< lg)      */}
      {/* ================================================================= */}
      <div
        aria-hidden={!mobileDockOpen}
        onClick={() => setMobileDockOpen(false)}
        className={`fixed inset-0 z-30 bg-black/55 backdrop-blur-[2px] transition-opacity duration-200 lg:hidden ${
          mobileDockOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <footer className="fixed inset-x-0 bottom-0 z-40 flex flex-col lg:hidden">
        {/* Docked Batch Selection Strip when Select Mode is active and menu is closed */}
        {selectMode && !mobileDockOpen ? (
          <div className="border-t border-[#0a84ff]/35 bg-[#1f2026]/95 px-3.5 py-2.5 shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl">
            <div className="mb-2 flex items-center justify-between gap-2 px-0.5 text-xs">
              <span className="font-semibold tabular-nums text-[#f5f5f7]">
                {selectedInViewCount} of {visiblePresets.length} selected
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!visiblePresetIds.length}
                  onClick={() => setSelected(allVisibleSelected ? [] : visiblePresetIds)}
                  className="font-medium text-[#409cff] disabled:opacity-40"
                >
                  {allVisibleSelected ? "Clear" : "Select all"}
                </button>
                <button type="button" onClick={toggleSelect} className="font-medium text-[#98989f]">
                  Done
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={!selected.length}
                onClick={() => void handleBatchStar(true)}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#2c2c30] text-xs font-medium text-[#f5f5f7] disabled:opacity-40"
              >
                <Star className="size-3.5 text-[#f5c542]" />
                <span>Star</span>
              </button>
              <button
                type="button"
                disabled={!selected.length}
                onClick={() =>
                  setMoveDialog({
                    ids: selected,
                    label: `${selected.length} preset${selected.length === 1 ? "" : "s"}`,
                  })
                }
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#2c2c30] text-xs font-medium text-[#f5f5f7] disabled:opacity-40"
              >
                <FolderInput className="size-3.5 text-[#0a84ff]" />
                <span>Move</span>
              </button>
              <button
                type="button"
                disabled={!selected.length}
                onClick={requestDeleteSelected}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#ff453a]/35 bg-[#ff453a]/15 text-xs font-medium text-[#ff6961] disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* Slide-Up Menu Drawer (slides smoothly upward above the bottom footer bar) */}
        <div
          id="mobile-presets-drawer"
          aria-hidden={!mobileDockOpen}
          className={`grid transition-[grid-template-rows,opacity,visibility] duration-250 ease-out ${
            mobileDockOpen
              ? "visible grid-rows-[1fr] opacity-100"
              : "invisible pointer-events-none grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-3 rounded-t-2xl border-t border-white/[0.14] bg-[#1e1e21]/98 px-3.5 pt-3.5 pb-3.5 shadow-[0_-18px_42px_rgba(0,0,0,0.55)] backdrop-blur-xl">
              {/* Tab Switcher (Library | Presets) */}
              <div className="grid grid-cols-2 gap-1.5 border-b border-white/[0.1] pb-3" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  onClick={() => {
                    setMobileDockOpen(false);
                    setScreen({ name: "vault" });
                  }}
                  className="h-9 rounded-[11px] border border-transparent px-3.5 text-sm font-semibold text-[#98989f] active:bg-white/[0.06] active:text-[#f5f5f7]"
                >
                  Library
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  onClick={() => setMobileDockOpen(false)}
                  className="h-9 rounded-[11px] border border-[#0a84ff]/45 bg-[#0a84ff]/16 px-3.5 text-sm font-semibold text-white"
                >
                  Presets
                </button>
              </div>

              {/* Optional Parent Back Bar when inside a subfolder */}
              {currentFolder && !browseAll ? (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      openFolder(currentFolder.parentId ?? null, false);
                      setMobileDockOpen(false);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-1 text-[13px] font-medium text-[#0a84ff] active:opacity-75"
                  >
                    <ArrowLeft className="size-4" />
                    <span className="max-w-[220px] truncate">
                      {parentFolder ? parentFolder.name : "Main presets"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileDockOpen(false);
                      setMobileOptionsOpen(true);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#98989f] active:bg-white/[0.06]"
                  >
                    <span>Folder options</span>
                  </button>
                </div>
              ) : null}

              {/* Row 1: Folder Picker + New Folder + Primary New Preset */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileDockOpen(false);
                    setMobileFoldersOpen(true);
                  }}
                  aria-label="Switch folder or view"
                  className="flex h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-[#262629] px-3 text-left active:bg-[#2f2f33]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {currentFolder && !browseAll ? (
                      <FolderOpen className="size-4 shrink-0 text-[#f5c542]" />
                    ) : starredOnly && browseAll ? (
                      <Star className="size-4 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                    ) : (
                      <Layers className="size-4 shrink-0 text-[#0a84ff]" />
                    )}
                    <span className="truncate text-[15px] font-semibold text-[#f5f5f7]">{workspaceTitle}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-[#8e8e93]">
                    <span>{scopedPresets.length}</span>
                    <ChevronDown className="size-4 text-[#8e8e93]" />
                  </span>
                </button>

                <button
                  type="button"
                  aria-label="New folder"
                  onClick={() => {
                    setMobileDockOpen(false);
                    setFolderDialog({ mode: "new", parentId: browseAll ? null : folderId });
                  }}
                  className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/[0.1] bg-[#262629] text-[#f5c542] active:bg-[#2f2f33]"
                >
                  <FolderPlus className="size-5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileDockOpen(false);
                    setEditorState({ mode: "new" });
                  }}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0a84ff] px-3.5 text-[14px] font-semibold text-white active:bg-[#2994ff]"
                >
                  <Plus className="size-4 stroke-[2.5]" />
                  <span>New</span>
                </button>
              </div>

              {cloudUser ? (
                <button
                  type="button"
                  disabled={savingPresetsToLocal || (!presets.length && !folders.length)}
                  onClick={() => {
                    setMobileDockOpen(false);
                    void transferPresetsToLocal();
                  }}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#0a84ff]/35 bg-[#0a84ff]/12 px-3 text-[13px] font-semibold text-[#e5f0ff] active:bg-[#0a84ff]/20 disabled:opacity-45"
                >
                  <Download className="size-4 text-[#409cff]" />
                  <span>{savingPresetsToLocal ? "Saving to browser…" : "Save all presets to browser"}</span>
                </button>
              ) : null}

              {/* Row 2: Full-width Search */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#8e8e93]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") setMobileDockOpen(false);
                  }}
                  placeholder="Search titles, prompts, or tags…"
                  aria-label="Search presets"
                  className="h-11 w-full rounded-xl border border-white/[0.1] bg-[#262629] pr-9 pl-9 text-base text-[#f5f5f7] placeholder:text-[#7c7c82] focus:border-[#0a84ff]/70 focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-[#98989f] active:bg-white/[0.08]"
                  >
                    <X className="size-4" />
                  </button>
                ) : null}
              </div>

              {/* Row 3: Select + List/Grid + Starred Filter + Sort & Options */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={selectMode}
                  onClick={() => {
                    toggleSelect();
                    setMobileDockOpen(false);
                  }}
                  className={`inline-flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-[13.5px] font-medium transition-colors ${
                    selectMode
                      ? "border-[#0a84ff]/60 bg-[#0a84ff]/18 text-[#f5f5f7]"
                      : "border-white/[0.1] bg-[#262629] text-[#e5e5ea] active:bg-[#2f2f33]"
                  }`}
                >
                  <CheckSquare className={`size-4 ${selectMode ? "text-[#409cff]" : "text-[#98989f]"}`} />
                  <span>{selectMode ? "Done" : "Select"}</span>
                </button>

                <button
                  type="button"
                  aria-label={isListLayout ? "Switch to grid view" : "Switch to list view"}
                  onClick={() => toggleLayout(pageId)}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.1] bg-[#262629] px-3 text-[13.5px] font-medium text-[#e5e5ea] transition-colors active:bg-[#2f2f33]"
                >
                  {isListLayout ? (
                    <Grid2x2 className="size-4 text-[#98989f]" />
                  ) : (
                    <List className="size-4 text-[#98989f]" />
                  )}
                  <span>{isListLayout ? "Grid" : "List"}</span>
                </button>

                <button
                  type="button"
                  aria-label={starredOnly ? "Show all presets" : "Show starred only"}
                  aria-pressed={starredOnly}
                  onClick={toggleStarredOnly}
                  className={`grid size-11 shrink-0 place-items-center rounded-xl border transition-colors ${
                    starredOnly
                      ? "border-[#f5c542]/50 bg-[#f5c542]/15 text-[#f5c542]"
                      : "border-white/[0.1] bg-[#262629] text-[#c7c7cc] active:bg-[#2f2f33]"
                  }`}
                >
                  <Star className={`size-4 ${starredOnly ? "fill-current" : ""}`} />
                </button>

                <button
                  type="button"
                  aria-label="Sort and view options"
                  onClick={() => {
                    setMobileDockOpen(false);
                    setMobileOptionsOpen(true);
                  }}
                  className={`grid size-11 shrink-0 place-items-center rounded-xl border transition-colors ${
                    hasCustomOptions
                      ? "border-[#0a84ff]/55 bg-[#0a84ff]/15 text-[#409cff]"
                      : "border-white/[0.1] bg-[#262629] text-[#c7c7cc] active:bg-[#2f2f33]"
                  }`}
                >
                  <SlidersHorizontal className="size-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Edge-to-Edge Bottom Footer Trigger Bar */}
        <button
          type="button"
          aria-expanded={mobileDockOpen}
          aria-controls="mobile-presets-drawer"
          onClick={() => setMobileDockOpen((prev) => !prev)}
          className="flex w-full flex-col border-t border-white/[0.12] bg-[#1c1c1e]/95 px-4 pt-2 pb-[max(0.7rem,env(safe-area-inset-bottom))] text-left backdrop-blur-xl transition-colors active:bg-[#252528]"
        >
          <span
            aria-hidden="true"
            className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-white/22"
          />
          <span className="flex w-full items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              {currentFolder && !browseAll ? (
                <FolderOpen className="size-4 shrink-0 text-[#f5c542]" />
              ) : starredOnly && browseAll ? (
                <Star className="size-4 shrink-0 fill-[#f5c542] text-[#f5c542]" />
              ) : (
                <Layers className="size-4 shrink-0 text-[#0a84ff]" />
              )}
              <span className="truncate text-[14.5px] font-semibold text-[#f5f5f7]">{workspaceTitle}</span>
              <span className="shrink-0 text-xs tabular-nums text-[#8e8e93]">{scopedPresets.length}</span>
              {hasActiveFilters ? (
                <span className="size-1.5 shrink-0 rounded-full bg-[#0a84ff]" aria-label="Filters active" />
              ) : null}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[#98989f]">
              <span>{mobileDockOpen ? "Close" : "Menu"}</span>
              <ChevronUp
                className={`size-4 text-[#c7c7cc] transition-transform duration-200 ${
                  mobileDockOpen ? "rotate-180" : ""
                }`}
              />
            </span>
          </span>
        </button>
      </footer>

      {/* ================================================================= */}
      {/* MOBILE FOLDERS & VIEWS BOTTOM SHEET (< lg)                        */}
      {/* ================================================================= */}
      {mobileFoldersOpen ? (
        <MobileBottomSheet title="Folders & Views" onClose={() => setMobileFoldersOpen(false)}>
          {sidebarContent(true)}
        </MobileBottomSheet>
      ) : null}

      {/* ================================================================= */}
      {/* MOBILE SORT, SELECT & FOLDER OPTIONS BOTTOM SHEET (< lg)          */}
      {/* ================================================================= */}
      {mobileOptionsOpen ? (
        <MobileBottomSheet title="View & Options" onClose={() => setMobileOptionsOpen(false)}>
          <div className="space-y-5 px-4 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {/* Cloud Sync Section */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#1a1a1c] p-2">
              <CloudAccountMenuSection onActionDone={() => setMobileOptionsOpen(false)} />
            </div>

            {/* Sort Section */}
            <div>
              <p className="mb-2 px-1 text-[11px] font-medium tracking-wide text-[#8e8e93]">Sort by</p>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1a1a1c]">
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setSortMode(opt.value);
                      setMobileOptionsOpen(false);
                    }}
                    className="flex min-h-[46px] w-full items-center justify-between px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                  >
                    <span>{opt.label}</span>
                    {sortMode === opt.value ? <Check className="size-4 text-[#0a84ff]" /> : null}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Actions */}
            <div>
              <p className="mb-2 px-1 text-[11px] font-medium tracking-wide text-[#8e8e93]">Actions</p>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1a1a1c]">
                <button
                  type="button"
                  onClick={() => {
                    toggleSelect();
                    setMobileOptionsOpen(false);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-between px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                >
                  <span className="flex items-center gap-3">
                    <CheckSquare className="size-4 text-[#0a84ff]" />
                    <span>{selectMode ? "Exit select mode" : "Select multiple presets"}</span>
                  </span>
                  {selectMode ? <span className="text-xs text-[#0a84ff]">Active</span> : null}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggleLayout(pageId);
                    setMobileOptionsOpen(false);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-between px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                >
                  <span className="flex items-center gap-3">
                    {isListLayout ? <Grid2x2 className="size-4 text-[#98989f]" /> : <List className="size-4 text-[#98989f]" />}
                    <span>Switch to {isListLayout ? "Grid view" : "List view"}</span>
                  </span>
                </button>
              </div>
            </div>

            {/* Active Folder Actions */}
            {currentFolder && !browseAll ? (
              <div>
                <p className="mb-2 px-1 text-[11px] font-medium tracking-wide text-[#8e8e93]">
                  Folder: {currentFolder.name}
                </p>
                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1a1a1c]">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      setFolderDialog({ mode: "edit", folder: currentFolder });
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                  >
                    <Pencil className="size-4 text-[#98989f]" />
                    <span>Rename folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      exportPresets(currentFolder);
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                  >
                    <Download className="size-4 text-[#98989f]" />
                    <span>Export folder JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConvertFolderToLibrary(currentFolder)}
                    className="flex min-h-[46px] w-full items-center gap-3 px-3.5 text-left text-[15px] font-medium text-[#f5f5f7] active:bg-white/[0.05]"
                  >
                    <Layers className="size-4 text-[#98989f]" />
                    <span>Convert to Library Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      requestDeleteFolder(currentFolder);
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 px-3.5 text-left text-[15px] font-medium text-[#ff6961] active:bg-[#ff453a]/10"
                  >
                    <Trash2 className="size-4" />
                    <span>Delete folder</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </MobileBottomSheet>
      ) : null}

      {/* Hidden File Inputs for Presets & Folder Import */}
      <input
        ref={importPresetsRef}
        hidden
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          void importPresets(file, false).catch((reason: unknown) =>
            toast(reason instanceof Error ? reason.message : "Import failed.", true),
          );
        }}
      />
      <input
        ref={importFolderRef}
        hidden
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          void importPresets(file, true).catch((reason: unknown) =>
            toast(reason instanceof Error ? reason.message : "Import failed.", true),
          );
        }}
      />

      {/* Modals */}
      {editorState ? (
        <PresetEditorModal
          preset={editorState.mode === "edit" ? editorState.preset : null}
          defaultFolderId={browseAll ? null : folderId}
          onClose={() => setEditorState(null)}
        />
      ) : null}

      {folderDialog ? (
        <FolderDialogModal
          folder={folderDialog.mode === "edit" ? folderDialog.folder : null}
          parentId={folderDialog.mode === "new" ? folderDialog.parentId : (folderDialog.folder.parentId ?? null)}
          onClose={() => setFolderDialog(null)}
          onRequestDelete={(folder) => {
            setFolderDialog(null);
            requestDeleteFolder(folder);
          }}
        />
      ) : null}

      {moveDialog ? (
        <MovePresetsModal
          label={moveDialog.label}
          currentFolderId={browseAll ? null : folderId}
          onClose={() => setMoveDialog(null)}
          onMove={(destinationId) => {
            const ids = moveDialog.ids;
            setMoveDialog(null);
            void handleMovePresets(ids, destinationId);
          }}
        />
      ) : null}

      {confirmState ? (
        <StudioConfirmModal
          title={confirmState.title}
          body={confirmState.body}
          confirmLabel={confirmState.confirmLabel}
          onCancel={() => setConfirmState(null)}
          onConfirm={confirmState.onConfirm}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Mobile Native-Feel Bottom Sheet                                            */
/* -------------------------------------------------------------------------- */

function MobileBottomSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs lg:hidden"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-white/[0.12] bg-[#222225] text-[#f5f5f7] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/20" aria-hidden="true" />
        <header className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
          <h2 className="text-[16px] font-semibold tracking-tight text-[#f5f5f7]">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl text-[#98989f] active:bg-white/[0.08] active:text-[#f5f5f7]"
          >
            <X className="size-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Sidebar Recursive Folder Tree                                              */
/* -------------------------------------------------------------------------- */

function FolderTreeList({
  parentId,
  depth,
  touchMode,
  activeFolderId,
  childFoldersMap,
  recursiveCounts,
  expanded,
  onToggleExpand,
  onSelect,
  onNewSubfolder,
  onRename,
  onExport,
  onConvertToLibrary,
  onDelete,
}: {
  parentId: string | null;
  depth: number;
  touchMode: boolean;
  activeFolderId: string | null;
  childFoldersMap: Map<string | null, Folder[]>;
  recursiveCounts: Map<string, number>;
  expanded: Record<string, boolean>;
  onToggleExpand: (id: string) => void;
  onSelect: (id: string) => void;
  onNewSubfolder: (id: string) => void;
  onRename: (folder: Folder) => void;
  onExport: (folder: Folder) => void;
  onConvertToLibrary: (folder: Folder) => void;
  onDelete: (folder: Folder) => void;
}) {
  const items = (childFoldersMap.get(parentId) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!items.length) return null;

  return (
    <ul className="space-y-0.5" role={depth === 0 ? "tree" : "group"}>
      {items.map((folder) => {
        const children = childFoldersMap.get(folder.id) ?? [];
        const hasChildren = children.length > 0;
        const isExpanded = !!expanded[folder.id];
        const isActive = activeFolderId === folder.id;
        const count = recursiveCounts.get(folder.id) ?? 0;

        return (
          <li key={folder.id} role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined}>
            <FolderTreeRow
              folder={folder}
              depth={depth}
              touchMode={touchMode}
              hasChildren={hasChildren}
              isExpanded={isExpanded}
              isActive={isActive}
              count={count}
              onToggleExpand={() => onToggleExpand(folder.id)}
              onSelect={() => onSelect(folder.id)}
              onNewSubfolder={() => onNewSubfolder(folder.id)}
              onRename={() => onRename(folder)}
              onExport={() => onExport(folder)}
              onConvertToLibrary={() => onConvertToLibrary(folder)}
              onDelete={() => onDelete(folder)}
            />
            {hasChildren && isExpanded ? (
              <FolderTreeList
                parentId={folder.id}
                depth={depth + 1}
                touchMode={touchMode}
                activeFolderId={activeFolderId}
                childFoldersMap={childFoldersMap}
                recursiveCounts={recursiveCounts}
                expanded={expanded}
                onToggleExpand={onToggleExpand}
                onSelect={onSelect}
                onNewSubfolder={onNewSubfolder}
                onRename={onRename}
                onExport={onExport}
                onConvertToLibrary={onConvertToLibrary}
                onDelete={onDelete}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function FolderTreeRow({
  folder,
  depth,
  touchMode,
  hasChildren,
  isExpanded,
  isActive,
  count,
  onToggleExpand,
  onSelect,
  onNewSubfolder,
  onRename,
  onExport,
  onConvertToLibrary,
  onDelete,
}: {
  folder: Folder;
  depth: number;
  touchMode: boolean;
  hasChildren: boolean;
  isExpanded: boolean;
  isActive: boolean;
  count: number;
  onToggleExpand: () => void;
  onSelect: () => void;
  onNewSubfolder: () => void;
  onRename: () => void;
  onExport: () => void;
  onConvertToLibrary: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      className={`group relative flex items-center rounded-xl pr-1 transition-colors ${
        touchMode ? "min-h-[44px]" : "h-9 rounded-lg"
      } ${
        isActive
          ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/40"
          : "text-[#c7c7cc] hover:bg-white/[0.05] hover:text-[#f5f5f7]"
      }`}
      style={{ paddingLeft: `${8 + Math.min(depth, 4) * 14}px` }}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      {hasChildren ? (
        <button
          type="button"
          aria-label={isExpanded ? "Collapse folder" : "Expand folder"}
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpand();
          }}
          className={`grid shrink-0 place-items-center rounded text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#f5f5f7] ${
            touchMode ? "size-8" : "size-5"
          }`}
        >
          {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
      ) : (
        <span className={touchMode ? "size-3 shrink-0" : "size-5 shrink-0"} aria-hidden="true" />
      )}

      <button
        type="button"
        onClick={onSelect}
        className={`flex min-w-0 flex-1 items-center gap-2 py-1 text-left font-medium ${
          touchMode ? "text-[14.5px]" : "text-[13px]"
        }`}
      >
        {isActive ? (
          <FolderOpen className="size-4 shrink-0 text-[#f5c542]" />
        ) : (
          <FolderIcon className="size-4 shrink-0 text-[#f5c542]/80" />
        )}
        <span className="truncate">{folder.name}</span>
      </button>

      <span className={`mr-1 text-xs tabular-nums text-[#8e8e93] ${touchMode ? "" : "group-hover:hidden"}`}>
        {count}
      </span>

      <ActionMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
        triggerClassName={
          touchMode
            ? "grid size-9 place-items-center rounded-lg text-[#98989f] active:bg-white/[0.09] active:text-[#f5f5f7]"
            : "hidden size-7 place-items-center rounded-md text-[#98989f] hover:bg-white/[0.09] hover:text-[#f5f5f7] group-hover:grid focus-visible:grid"
        }
        items={[
          { label: "New subfolder", icon: <FolderPlus className="size-3.5" />, onSelect: onNewSubfolder },
          { label: "Rename", icon: <Pencil className="size-3.5" />, onSelect: onRename },
          { label: "Export folder", icon: <Download className="size-3.5" />, onSelect: onExport },
          { label: "Convert to Library Folder", icon: <Layers className="size-3.5" />, onSelect: onConvertToLibrary },
          { label: "Delete folder", icon: <Trash2 className="size-3.5" />, onSelect: onDelete, danger: true },
        ]}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Main Canvas Subfolder Tile                                                 */
/* -------------------------------------------------------------------------- */

function SubfolderTile({
  folder,
  presetCount,
  subfolderCount,
  onOpen,
  onNewSubfolder,
  onRename,
  onExport,
  onConvertToLibrary,
  onDelete,
}: {
  folder: Folder;
  presetCount: number;
  subfolderCount: number;
  onOpen: () => void;
  onNewSubfolder: () => void;
  onRename: () => void;
  onExport: () => void;
  onConvertToLibrary: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      className="group relative flex min-h-[58px] items-center gap-2 rounded-xl border border-white/[0.09] bg-[#222224] px-3 py-2.5 transition-colors hover:border-white/[0.2] hover:bg-[#28282b] sm:gap-3 sm:px-3.5 sm:py-3"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-[#2b2b2e] text-[#f5c542] sm:size-10">
          <FolderIcon className="size-4 sm:size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-[#f5f5f7] sm:text-[14px]">
            {folder.name}
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-[11.5px] tabular-nums text-[#8e8e93] sm:text-xs">
            <span>
              {presetCount} preset{presetCount === 1 ? "" : "s"}
            </span>
            {subfolderCount > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{subfolderCount} dir</span>
              </>
            ) : null}
          </span>
        </span>
      </button>

      <ActionMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
        triggerClassName="grid size-9 shrink-0 -mr-1 place-items-center rounded-lg text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#f5f5f7] sm:size-8"
        items={[
          { label: "Open folder", icon: <FolderOpen className="size-3.5" />, onSelect: onOpen },
          { label: "New subfolder", icon: <FolderPlus className="size-3.5" />, onSelect: onNewSubfolder },
          { label: "Rename", icon: <Pencil className="size-3.5" />, onSelect: onRename },
          { label: "Export folder", icon: <Download className="size-3.5" />, onSelect: onExport },
          { label: "Convert to Library Folder", icon: <Layers className="size-3.5" />, onSelect: onConvertToLibrary },
          { label: "Delete folder", icon: <Trash2 className="size-3.5" />, onSelect: onDelete, danger: true },
        ]}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Preset Grid Card (Touch-First Mobile + Rich Desktop Hover)                 */
/* -------------------------------------------------------------------------- */

function PresetGridCard({
  preset,
  folderName,
  selectMode,
  isSelected,
  isCopied,
  onOpen,
  onCopy,
  onToggleStar,
  onEdit,
  onConvert,
  onDuplicate,
  onMove,
  onDelete,
}: {
  preset: Preset;
  folderName?: string;
  selectMode: boolean;
  isSelected: boolean;
  isCopied: boolean;
  onOpen: () => void;
  onCopy: (e: MouseEvent) => void;
  onToggleStar: (e: MouseEvent) => void;
  onEdit: () => void;
  onConvert: () => void;
  onDuplicate: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const depthHandlers = cardDepthHandlers({ maxTilt: 5.5, parallax: 5 });
  const menuOpen = desktopMenuOpen || mobileMenuOpen;
  const shot =
    preset.thumbnail?.posterDataUrl ||
    (preset.thumbnail?.type?.startsWith("image/") ? preset.thumbnail.dataUrl : "");
  const isVideo = preset.thumbnail?.type === "video/mp4";
  const tagSummary = preset.tags?.slice(0, 2).map((t) => t.name).join(" / ");
  const extraTagCount = (preset.tags?.length ?? 0) > 2 ? (preset.tags?.length ?? 0) - 2 : 0;

  return (
    <article
      {...(menuOpen ? {} : depthHandlers)}
      className={`card-depth preset-depth-card group relative flex flex-col overflow-hidden rounded-2xl border bg-[#222224] ${
        isSelected
          ? "border-[#0a84ff] ring-2 ring-[#0a84ff]/35"
          : "border-white/[0.09] lg:hover:border-white/[0.2]"
      }`}
    >
      {/* Media / Prompt Preview Area */}
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        }}
        className="relative aspect-square w-full cursor-pointer overflow-hidden bg-[#151517] text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff] sm:aspect-[4/3]"
      >
        {shot ? (
          <CulledImage
            src={shot}
            alt={preset.title}
            wrapperClassName="block h-full w-full"
            className="card-depth-media h-full w-full scale-[1.04] object-cover"
            fallback={<span className="block h-full w-full bg-[#151517]" aria-hidden="true" />}
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-[#171719] p-3 sm:p-4">
            <p className="line-clamp-4 font-mono text-[11.5px] leading-relaxed text-[#a1a1aa] sm:line-clamp-5 sm:text-[12px]">
              {preset.prompt || "Empty prompt"}
            </p>
            <div className="flex items-center gap-1.5 text-[11px] text-[#6e6e73]">
              <FileText className="size-3.5" />
              <span>Text preset</span>
            </div>
          </div>
        )}

        {/* Measured subtle scrim for desktop hover controls */}
        {shot ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-16 bg-gradient-to-t from-black/75 via-black/30 to-transparent opacity-0 transition-opacity duration-150 lg:block lg:group-hover:opacity-100 lg:group-focus-within:opacity-100" />
        ) : null}

        {/* Top-left: Selection indicator or Video indicator */}
        {selectMode ? (
          <span
            aria-hidden="true"
            className={`absolute top-2 left-2 grid size-6 place-items-center rounded-md border transition-colors sm:top-2.5 sm:left-2.5 ${
              isSelected
                ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                : "border-white/40 bg-black/55 text-transparent"
            }`}
          >
            <Check className="size-3.5 stroke-[2.5]" />
          </span>
        ) : isVideo ? (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10.5px] font-medium text-[#f5f5f7] backdrop-blur-xs sm:top-2.5 sm:left-2.5">
            <Film className="size-3" />
            <span>MP4</span>
          </span>
        ) : null}

        {/* Top-right: Star badge on mobile if starred; interactive toggle on desktop */}
        {!selectMode ? (
          <button
            type="button"
            aria-label={preset.starred ? "Remove star" : "Star preset"}
            aria-pressed={!!preset.starred}
            onClick={onToggleStar}
            className={`absolute top-2 right-2 grid size-8 place-items-center rounded-full border backdrop-blur-xs transition-all sm:top-2.5 sm:right-2.5 ${
              preset.starred
                ? "border-[#f5c542]/50 bg-[#1c1c1e]/85 text-[#f5c542] opacity-100"
                : "hidden border-white/15 bg-[#1c1c1e]/75 text-[#d1d1d6] opacity-0 hover:text-[#f5c542] lg:grid lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
            }`}
          >
            <Star className={`size-3.5 sm:size-4 ${preset.starred ? "fill-current" : ""}`} />
          </button>
        ) : null}

        {/* Desktop-only Hover Actions (Copy + Edit) */}
        {!selectMode ? (
          <div className="absolute right-2.5 bottom-2.5 hidden items-center gap-1.5 opacity-0 transition-opacity duration-150 lg:flex lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
            <button
              type="button"
              onClick={onCopy}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium backdrop-blur-sm transition-colors ${
                isCopied
                  ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                  : "border-white/15 bg-[#1c1c1e]/90 text-[#f5f5f7] hover:bg-[#2c2c2e]"
              }`}
            >
              {isCopied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{isCopied ? "Copied" : "Copy"}</span>
            </button>
            <button
              type="button"
              aria-label="Edit preset"
              onClick={(event) => {
                event.stopPropagation();
                onEdit();
              }}
              className="grid size-8 place-items-center rounded-lg border border-white/15 bg-[#1c1c1e]/90 text-[#f5f5f7] backdrop-blur-sm transition-colors hover:bg-[#2c2c2e]"
              title="Edit preset"
            >
              <Pencil className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col justify-between gap-2 border-t border-white/[0.08] p-2.5 sm:p-3.5">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-1.5">
            <button
              type="button"
              onClick={onOpen}
              className="min-w-0 flex-1 text-left text-[13.5px] leading-snug font-semibold text-[#f5f5f7] hover:text-[#409cff] sm:text-[15px]"
            >
              <span className="line-clamp-2 sm:line-clamp-1">{preset.title}</span>
            </button>

            {/* Desktop Action Menu */}
            {!selectMode ? (
              <div className="hidden lg:block">
                <ActionMenu
                  open={desktopMenuOpen}
                  onOpenChange={setDesktopMenuOpen}
                  triggerClassName="grid size-7 shrink-0 -mr-1 -mt-0.5 place-items-center rounded-md text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#f5f5f7]"
                  items={[
                    {
                      label: "Copy prompt",
                      icon: <Copy className="size-3.5" />,
                      onSelect: () => onCopy({ stopPropagation() {} } as MouseEvent),
                    },
                    { label: "Edit preset", icon: <Pencil className="size-3.5" />, onSelect: onEdit },
                    { label: "Make card", icon: <Layers className="size-3.5" />, onSelect: onConvert },
                    { label: "Duplicate", icon: <Layers className="size-3.5" />, onSelect: onDuplicate },
                    { label: "Move to folder…", icon: <FolderInput className="size-3.5" />, onSelect: onMove },
                    { label: "Delete preset", icon: <Trash2 className="size-3.5" />, onSelect: onDelete, danger: true },
                  ]}
                />
              </div>
            ) : null}
          </div>

          {shot ? (
            <p className="mt-1 hidden line-clamp-2 text-[12.5px] leading-relaxed text-[#98989f] sm:block">
              {preset.prompt}
            </p>
          ) : null}
        </div>

        {/* Mobile Touch Action Row (< lg) — Always visible, no hover needed */}
        {!selectMode ? (
          <div className="flex items-center justify-between gap-1 border-t border-white/[0.06] pt-2 lg:hidden">
            <button
              type="button"
              onClick={onCopy}
              className={`inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border text-xs font-medium transition-colors ${
                isCopied
                  ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                  : "border-white/[0.1] bg-[#2a2a2e] text-[#e5e5ea] active:bg-[#343438]"
              }`}
            >
              {isCopied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{isCopied ? "Copied" : "Copy"}</span>
            </button>
            <button
              type="button"
              aria-label={preset.starred ? "Remove star" : "Star preset"}
              onClick={onToggleStar}
              className={`grid size-8 shrink-0 place-items-center rounded-lg active:bg-white/[0.08] ${
                preset.starred ? "text-[#f5c542]" : "text-[#8e8e93]"
              }`}
            >
              <Star className={`size-4 ${preset.starred ? "fill-current" : ""}`} />
            </button>
            <ActionMenu
              open={mobileMenuOpen}
              onOpenChange={setMobileMenuOpen}
              triggerClassName="grid size-8 shrink-0 place-items-center rounded-lg text-[#8e8e93] active:bg-white/[0.08] active:text-[#f5f5f7]"
              items={[
                { label: "Edit preset", icon: <Pencil className="size-3.5" />, onSelect: onEdit },
                { label: "Make card", icon: <Layers className="size-3.5" />, onSelect: onConvert },
                { label: "Duplicate", icon: <Layers className="size-3.5" />, onSelect: onDuplicate },
                { label: "Move to folder…", icon: <FolderInput className="size-3.5" />, onSelect: onMove },
                { label: "Delete preset", icon: <Trash2 className="size-3.5" />, onSelect: onDelete, danger: true },
              ]}
            />
          </div>
        ) : null}

        {/* Desktop Clean Unboxed Metadata Footer */}
        <div className="hidden flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] tabular-nums text-[#7c7c82] lg:flex">
          {folderName ? (
            <>
              <span className="max-w-[110px] truncate text-[#a1a1aa]">{folderName}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          {tagSummary ? (
            <>
              <span className="max-w-[140px] truncate text-[#a1a1aa]">
                {tagSummary}
                {extraTagCount > 0 ? ` +${extraTagCount}` : ""}
              </span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>{preset.prompt.length} chars</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortDate(preset.createdAt)}</span>
        </div>
      </div>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Preset List Row (High-Density View, Touch-Friendly)                        */
/* -------------------------------------------------------------------------- */

function PresetListRow({
  preset,
  folderName,
  selectMode,
  isSelected,
  isCopied,
  onOpen,
  onCopy,
  onToggleStar,
  onEdit,
  onConvert,
  onDuplicate,
  onMove,
  onDelete,
}: {
  preset: Preset;
  folderName?: string;
  selectMode: boolean;
  isSelected: boolean;
  isCopied: boolean;
  onOpen: () => void;
  onCopy: (e: MouseEvent) => void;
  onToggleStar: (e: MouseEvent) => void;
  onEdit: () => void;
  onConvert: () => void;
  onDuplicate: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const shot =
    preset.thumbnail?.posterDataUrl ||
    (preset.thumbnail?.type?.startsWith("image/") ? preset.thumbnail.dataUrl : "");
  const tagSummary = preset.tags?.slice(0, 2).map((t) => t.name).join(" / ");

  return (
    <div
      className={`group flex min-h-[68px] items-center gap-3 px-3 py-2.5 transition-colors sm:gap-3.5 sm:px-4 sm:py-3 ${
        isSelected ? "bg-[#0a84ff]/12" : "hover:bg-white/[0.03]"
      }`}
    >
      {selectMode ? (
        <button
          type="button"
          aria-label={isSelected ? "Deselect preset" : "Select preset"}
          onClick={onOpen}
          className={`grid size-6 shrink-0 place-items-center rounded-md border transition-colors ${
            isSelected ? "border-[#0a84ff] bg-[#0a84ff] text-white" : "border-white/30 bg-transparent text-transparent"
          }`}
        >
          <Check className="size-3.5 stroke-[2.5]" />
        </button>
      ) : null}

      {/* Compact Thumbnail */}
      <button
        type="button"
        onClick={onOpen}
        className="relative size-12 shrink-0 overflow-hidden rounded-lg border border-white/[0.08] bg-[#151517]"
      >
        {shot ? (
          <CulledImage
            src={shot}
            alt=""
            wrapperClassName="block h-full w-full"
            className="h-full w-full object-cover"
            fallback={<span className="block h-full w-full bg-[#151517]" aria-hidden="true" />}
          />
        ) : (
          <span className="grid h-full w-full place-items-center text-[#7c7c82]">
            <FileText className="size-4" />
          </span>
        )}
      </button>

      {/* Main Content */}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[14px] font-semibold text-[#f5f5f7] group-hover:text-[#409cff]">
            {preset.title}
          </span>
          {preset.starred ? (
            <Star className="size-3.5 shrink-0 fill-[#f5c542] text-[#f5c542]" aria-label="Starred" />
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-xs text-[#98989f]">{preset.prompt}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-[#7c7c82]">
          {folderName ? (
            <>
              <span className="text-[#a1a1aa]">{folderName}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          {tagSummary ? (
            <>
              <span className="text-[#a1a1aa]">{tagSummary}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>{preset.prompt.length} chars</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortDate(preset.createdAt)}</span>
        </div>
      </button>

      {/* Inline Row Actions (40px+ comfortable touch targets) */}
      {!selectMode ? (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Copy prompt"
            onClick={onCopy}
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors sm:h-8 sm:rounded-lg ${
              isCopied
                ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                : "border-white/[0.1] bg-[#262629] text-[#e5e5ea] hover:bg-[#323236]"
            }`}
          >
            {isCopied ? <Check className="size-4 sm:size-3.5" /> : <Copy className="size-4 sm:size-3.5" />}
            <span className="hidden sm:inline">{isCopied ? "Copied" : "Copy"}</span>
          </button>
          <button
            type="button"
            aria-label={preset.starred ? "Unstar" : "Star"}
            onClick={onToggleStar}
            className={`hidden size-8 place-items-center rounded-lg transition-colors hover:bg-white/[0.08] sm:grid ${
              preset.starred ? "text-[#f5c542]" : "text-[#8e8e93] hover:text-[#f5c542]"
            }`}
          >
            <Star className={`size-4 ${preset.starred ? "fill-current" : ""}`} />
          </button>
          <button
            type="button"
            aria-label="Edit preset"
            onClick={onEdit}
            className="hidden size-8 place-items-center rounded-lg text-[#8e8e93] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7] sm:grid"
          >
            <Pencil className="size-3.5" />
          </button>
          <ActionMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            triggerClassName="grid size-10 place-items-center rounded-xl text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#f5f5f7] sm:size-8 sm:rounded-lg"
            items={[
              {
                label: preset.starred ? "Remove star" : "Star preset",
                icon: <Star className="size-3.5" />,
                onSelect: () => onToggleStar({ stopPropagation() {} } as MouseEvent),
              },
              { label: "Edit preset", icon: <Pencil className="size-3.5" />, onSelect: onEdit },
              { label: "Make card", icon: <Layers className="size-3.5" />, onSelect: onConvert },
              { label: "Duplicate", icon: <Layers className="size-3.5" />, onSelect: onDuplicate },
              { label: "Move to folder…", icon: <FolderInput className="size-3.5" />, onSelect: onMove },
              { label: "Delete preset", icon: <Trash2 className="size-3.5" />, onSelect: onDelete, danger: true },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Reusable Popover Action Menu                                               */
/* -------------------------------------------------------------------------- */

function ActionMenu({
  open,
  onOpenChange,
  triggerClassName,
  items,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerClassName: string;
  items: Array<{ label: string; icon: ReactNode; onSelect: () => void; danger?: boolean }>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; openUp: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setCoords(null);
        return;
      }
      const menuWidth = 192;
      const estimatedHeight = items.length * 40 + 14;
      const bottomMargin = window.innerWidth < 1024 ? 72 : 8;
      const spaceBelow = window.innerHeight - bottomMargin - rect.bottom;
      const openUp = spaceBelow < estimatedHeight + 12 && rect.top > estimatedHeight + 12;
      const left = Math.min(
        Math.max(8, rect.right - menuWidth),
        window.innerWidth - menuWidth - 8,
      );
      const top = openUp
        ? Math.max(8, rect.top - estimatedHeight - 6)
        : Math.min(window.innerHeight - bottomMargin - estimatedHeight, rect.bottom + 6);
      setCoords({ top, left, openUp });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, onOpenChange]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="More actions"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(event) => {
          event.stopPropagation();
          onOpenChange(!open);
        }}
        className={triggerClassName}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && coords && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[60] w-48 rounded-xl border border-white/[0.14] bg-[#2a2a2d] p-1 shadow-2xl"
            >
              {items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onOpenChange(false);
                    item.onSelect();
                  }}
                  className={`flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors sm:min-h-[34px] sm:text-xs ${
                    item.danger
                      ? "text-[#ff6961] hover:bg-[#ff453a]/15"
                      : "text-[#e5e5ea] hover:bg-white/[0.08]"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Upgraded Preset Editor Modal (iOS-safe 16px inputs + Bottom Sheet)         */
/* -------------------------------------------------------------------------- */

function PresetEditorModal({
  preset,
  defaultFolderId,
  onClose,
}: {
  preset: Preset | null;
  defaultFolderId: string | null;
  onClose: () => void;
}) {
  const folders = useVault((s) => s.folders);
  const savePresetDraft = useVault((s) => s.savePresetDraft);
  const toast = useVault((s) => s.toast);

  const [title, setTitle] = useState(preset?.title ?? "");
  const [prompt, setPrompt] = useState(preset?.prompt ?? "");
  const [dest, setDest] = useState(preset?.folderId ?? defaultFolderId ?? "");
  const [starred, setStarred] = useState(!!preset?.starred);
  const [thumb, setThumb] = useState<Thumbnail | null>(preset?.thumbnail ?? null);
  const [tags, setTags] = useState<PresetTag[]>(preset?.tags ?? []);
  const [newTagName, setNewTagName] = useState("");
  const [newTagInfo, setNewTagInfo] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const flattenedFolders = useMemo(() => buildFlattenedFolders(folders), [folders]);
  const wordCount = useMemo(() => (prompt.trim() ? prompt.trim().split(/\s+/).length : 0), [prompt]);

  async function processMediaFile(file: File) {
    try {
      const { fileToThumbnail } = await import("@/lib/vault/db");
      const next = await fileToThumbnail(file);
      setThumb(next);
    } catch (reason: unknown) {
      toast(reason instanceof Error ? reason.message : "Could not read that media file.", true);
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void processMediaFile(file);
  }

  function addTag() {
    const cleanName = newTagName.trim();
    if (!cleanName) return;
    setTags((prev) => [
      ...prev,
      {
        id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        info: newTagInfo.trim(),
      },
    ]);
    setNewTagName("");
    setNewTagInfo("");
  }

  function handleSave() {
    setBusy(true);
    void savePresetDraft({
      id: preset?.id,
      title,
      prompt,
      folderId: dest || null,
      thumbnail: thumb,
      starred,
      tags,
    })
      .then(onClose)
      .catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not save preset.", true))
      .finally(() => setBusy(false));
  }

  return (
    <StudioModal title={preset ? "Edit preset" : "New preset"} maxWidth="max-w-2xl" onClose={onClose}>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)]">
        {/* Left Column: Title, Folder, Prompt, Tags */}
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="preset-title-input" className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
                Title
              </label>
              <input
                id="preset-title-input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Cinematic 35mm Portrait"
                className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#18181a] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-10 sm:text-sm"
              />
            </div>
            <button
              type="button"
              aria-pressed={starred}
              onClick={() => setStarred((v) => !v)}
              className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 ${
                starred
                  ? "border-[#f5c542]/50 bg-[#f5c542]/15 text-[#f5c542]"
                  : "border-white/[0.12] bg-[#18181a] text-[#98989f] hover:text-[#f5f5f7]"
              }`}
            >
              <Star className={`size-4 ${starred ? "fill-current" : ""}`} />
              <span>{starred ? "Starred" : "Star"}</span>
            </button>
          </div>

          <div>
            <label htmlFor="preset-folder-select" className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
              Folder
            </label>
            <select
              id="preset-folder-select"
              value={dest}
              onChange={(event) => setDest(event.target.value)}
              className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#18181a] px-3 text-base text-[#f5f5f7] focus:border-[#0a84ff] focus:outline-none sm:h-10 sm:text-sm"
            >
              <option value="">Main presets</option>
              {flattenedFolders.map(({ folder, pathLabel }) => (
                <option key={folder.id} value={folder.id}>
                  {pathLabel}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="preset-prompt-input" className="text-xs font-medium text-[#a1a1aa]">
                Prompt
              </label>
              <span className="text-[11px] tabular-nums text-[#7c7c82]">
                {wordCount} words · {prompt.length} chars
              </span>
            </div>
            <textarea
              id="preset-prompt-input"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              rows={6}
              placeholder="Write or paste your ComfyUI prompt…"
              className="w-full resize-y rounded-xl border border-white/[0.12] bg-[#18181a] p-3 text-base leading-relaxed text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:text-sm"
            />
          </div>

          {/* Tags & Workflow Notes */}
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#a1a1aa]">
              <Tag className="size-3.5" />
              <span>Tags & parameters</span>
              <span className="font-normal text-[#6e6e73]">(optional)</span>
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex min-w-0 flex-1 gap-2">
                <input
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="Tag (Flux, LoRA)"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#18181a] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-9 sm:rounded-lg sm:px-2.5 sm:text-xs"
                />
                <input
                  value={newTagInfo}
                  onChange={(e) => setNewTagInfo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="Note (CFG 3.5)"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#18181a] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-9 sm:rounded-lg sm:px-2.5 sm:text-xs"
                />
              </div>
              <button
                type="button"
                onClick={addTag}
                disabled={!newTagName.trim()}
                className="h-10 shrink-0 rounded-xl border border-white/[0.12] bg-[#2a2a2d] px-4 text-xs font-medium text-[#f5f5f7] hover:bg-[#343438] disabled:opacity-40 sm:h-9 sm:rounded-lg sm:px-3"
              >
                Add tag
              </button>
            </div>
            {tags.length > 0 ? (
              <ul className="mt-2 divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#18181a]">
                {tags.map((tag) => (
                  <li key={tag.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="min-w-0 truncate text-[#e5e5ea]">
                      <strong className="font-medium">{tag.name}</strong>
                      {tag.info ? <span className="text-[#8e8e93]"> · {tag.info}</span> : null}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${tag.name}`}
                      onClick={() => setTags((prev) => prev.filter((item) => item.id !== tag.id))}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-[#8e8e93] hover:bg-white/[0.08] hover:text-[#ff6961]"
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        {/* Right Column: Reference Media Dropzone */}
        <div className="flex flex-col">
          <span className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">Reference media</span>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`relative flex min-h-[150px] flex-1 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed p-3 text-center transition-colors md:min-h-[220px] ${
              dragging
                ? "border-[#0a84ff] bg-[#0a84ff]/10"
                : "border-white/[0.14] bg-[#18181a] hover:border-white/[0.28]"
            }`}
          >
            {thumb ? (
              <CulledImage
                src={thumb.posterDataUrl || thumb.dataUrl}
                alt="Reference preview"
                allowOverFullscreen
                wrapperClassName="flex max-h-56 w-full items-center justify-center md:max-h-64"
                className="max-h-56 w-auto rounded-lg object-contain md:max-h-64"
              />
            ) : (
              <div className="flex flex-col items-center gap-1.5 px-3">
                <div className="grid size-10 place-items-center rounded-xl bg-[#242426] text-[#98989f]">
                  <ImagePlus className="size-5" />
                </div>
                <p className="text-xs font-medium text-[#e5e5ea]">Tap or drop image / MP4</p>
                <p className="text-[11px] text-[#7c7c82]">Up to 16 MB</p>
              </div>
            )}
            <input
              hidden
              type="file"
              accept="image/*,video/mp4"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void processMediaFile(file);
              }}
            />
          </label>

          {thumb ? (
            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#8e8e93]">
              <span className="truncate tabular-nums">
                {thumb.width && thumb.height ? `${thumb.width}×${thumb.height}` : thumb.type.split("/")[1]?.toUpperCase()}
                {thumb.size ? ` · ${formatBytes(thumb.size)}` : ""}
              </span>
              <button
                type="button"
                onClick={() => setThumb(null)}
                className="shrink-0 font-medium text-[#ff6961] hover:underline"
              >
                Remove media
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Footer Actions */}
      <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-white/[0.08] pt-4">
        <button
          type="button"
          onClick={onClose}
          className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !title.trim() || !prompt.trim()}
          onClick={handleSave}
          className="h-11 rounded-xl bg-[#0a84ff] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40 sm:h-10 sm:text-[13px]"
        >
          {busy ? "Saving…" : preset ? "Save changes" : "Create preset"}
        </button>
      </div>
    </StudioModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Folder Create / Rename Modal                                               */
/* -------------------------------------------------------------------------- */

function FolderDialogModal({
  folder,
  parentId,
  onClose,
  onRequestDelete,
}: {
  folder: Folder | null;
  parentId: string | null;
  onClose: () => void;
  onRequestDelete: (folder: Folder) => void;
}) {
  const folders = useVault((s) => s.folders);
  const createOrRenameFolder = useVault((s) => s.createOrRenameFolder);
  const toast = useVault((s) => s.toast);
  const [name, setName] = useState(folder?.name ?? "");
  const [busy, setBusy] = useState(false);

  const parentFolder = parentId ? folders.find((f) => f.id === parentId) : null;

  function submit() {
    setBusy(true);
    void createOrRenameFolder(name, folder ? { id: folder.id } : { parentId })
      .then(onClose)
      .catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not save folder.", true))
      .finally(() => setBusy(false));
  }

  return (
    <StudioModal title={folder ? "Rename folder" : "New folder"} maxWidth="max-w-md" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {parentFolder && !folder ? (
          <p className="mb-3 text-xs text-[#98989f]">
            Creating inside <span className="font-medium text-[#f5f5f7]">{parentFolder.name}</span>
          </p>
        ) : null}
        <label htmlFor="folder-name-input" className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
          Folder name
        </label>
        <input
          id="folder-name-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Portraits, Flux Styles, Lighting"
          className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#18181a] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-10 sm:text-sm"
        />

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-white/[0.08] pt-4">
          {folder ? (
            <button
              type="button"
              onClick={() => onRequestDelete(folder)}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl px-3 text-[14px] font-medium text-[#ff6961] hover:bg-[#ff453a]/12 sm:h-10 sm:text-[13px]"
            >
              <Trash2 className="size-4" />
              <span>Delete</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="h-11 rounded-xl bg-[#0a84ff] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40 sm:h-10 sm:text-[13px]"
            >
              {busy ? "Saving…" : folder ? "Save" : "Create"}
            </button>
          </div>
        </div>
      </form>
    </StudioModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Move Presets Modal                                                         */
/* -------------------------------------------------------------------------- */

function MovePresetsModal({
  label,
  currentFolderId,
  onClose,
  onMove,
}: {
  label: string;
  currentFolderId: string | null;
  onClose: () => void;
  onMove: (destinationId: string | null) => void;
}) {
  const folders = useVault((s) => s.folders);
  const [destination, setDestination] = useState<string>(currentFolderId ?? "");
  const flattened = useMemo(() => buildFlattenedFolders(folders), [folders]);

  return (
    <StudioModal title={`Move ${label}`} maxWidth="max-w-md" onClose={onClose}>
      <p className="mb-3 text-xs text-[#98989f]">Choose a destination folder:</p>
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#18181a] p-1.5">
        <button
          type="button"
          onClick={() => setDestination("")}
          className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-[14px] font-medium transition-colors sm:min-h-[36px] sm:text-[13px] ${
            destination === ""
              ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/45"
              : "text-[#c7c7cc] hover:bg-white/[0.05]"
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Layers className="size-4 text-[#0a84ff]" />
            <span>Main presets (root)</span>
          </span>
          {destination === "" ? <Check className="size-4 text-[#0a84ff]" /> : null}
        </button>

        {flattened.map(({ folder, depth }) => (
          <button
            key={folder.id}
            type="button"
            onClick={() => setDestination(folder.id)}
            style={{ paddingLeft: `${12 + Math.min(depth, 4) * 16}px` }}
            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg pr-3 text-left text-[14px] font-medium transition-colors sm:min-h-[36px] sm:text-[13px] ${
              destination === folder.id
                ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/45"
                : "text-[#c7c7cc] hover:bg-white/[0.05]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <FolderIcon className="size-4 shrink-0 text-[#f5c542]" />
              <span className="truncate">{folder.name}</span>
            </span>
            {destination === folder.id ? <Check className="size-4 shrink-0 text-[#0a84ff]" /> : null}
          </button>
        ))}

        {flattened.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-[#7c7c82]">No folders created yet.</p>
        ) : null}
      </div>

      <div className="mt-5 flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
        <button
          type="button"
          onClick={onClose}
          className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onMove(destination || null)}
          className="h-11 rounded-xl bg-[#0a84ff] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#2994ff] sm:h-10 sm:text-[13px]"
        >
          Move here
        </button>
      </div>
    </StudioModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Studio Modal (iOS Bottom Sheet on Mobile, Centered Dialog on Desktop)      */
/* -------------------------------------------------------------------------- */

function StudioModal({
  title,
  maxWidth = "max-w-lg",
  onClose,
  children,
}: {
  title: string;
  maxWidth?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`max-h-[92dvh] w-full ${maxWidth} overflow-y-auto rounded-t-3xl border-t border-white/[0.12] bg-[#242426] px-4 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#f5f5f7] shadow-2xl sm:rounded-2xl sm:border sm:p-6`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden="true" />
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight text-[#f5f5f7]">{title}</h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7] sm:size-8 sm:rounded-lg"
          >
            <X className="size-5 sm:size-4" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

function StudioConfirmModal({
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
    <StudioModal title={title} maxWidth="max-w-md" onClose={onCancel}>
      <p className="text-sm leading-relaxed text-[#a1a1aa]">{body}</p>
      <div className="mt-5 flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="h-11 rounded-xl bg-[#ff453a] px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#ff5c52] sm:h-10 sm:text-[13px]"
        >
          {confirmLabel}
        </button>
      </div>
    </StudioModal>
  );
}
