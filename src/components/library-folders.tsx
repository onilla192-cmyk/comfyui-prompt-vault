import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArchiveRestore,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  HardDrive,
  ImagePlus,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { deleteBlobs, newId, putBlob } from "@/lib/vault/db";
import {
  LIBRARY_FOLDERS_UPDATED_EVENT,
  SYSTEM_RESTORED_FOLDER_ID,
  SYSTEM_TRANSFER_FOLDER_ID,
  SYSTEM_TRANSFERRED_FOLDER_ID,
  getSystemFolderKind,
  isSystemLibraryFolder,
  readLibraryFoldersWithSystem,
  useTransferHighlightIds,
} from "@/lib/vault/library-folder-refs";
import { useCulledBlobUrl, useMediaInView } from "@/lib/vault/media-culling";
import { allCards, useVault } from "@/lib/vault/store";
import { cardDepthHandlers } from "@/lib/vault/use-card-depth";
import { SelectCheckbox } from "./library-command-pill";
import { LIBRARY_FOLDERS_KEY, type LibraryFolder, type VaultItem } from "@/lib/vault/types";

// Keeps the active folder open when navigating into a card detail view and back.
let lastOpenFolderId: string | null = null;

export function getActiveLibraryFolderId(): string | null {
  return lastOpenFolderId;
}

if (typeof window !== "undefined") {
  window.addEventListener("library-folders-updated", (event) => {
    const detail = (event as CustomEvent<{ openFolderId?: string | null }>).detail;
    if (detail && "openFolderId" in detail) {
      lastOpenFolderId = detail.openFolderId ?? null;
    }
  });
}

function readLibraryFolders(): LibraryFolder[] {
  return readLibraryFoldersWithSystem();
}

function writeLibraryFolders(folders: LibraryFolder[], source?: "self"): void {
  try {
    localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(folders));
    window.dispatchEvent(
      new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, { detail: source ? { source } : {} }),
    );
  } catch {
    // Ignore storage quota errors safely without deleting existing data.
  }
}

function appendCardToFolder(folderId: string, cardId: string): LibraryFolder[] {
  const current = readLibraryFolders();
  const next = current.map((folder) => {
    if (folder.id !== folderId) return folder;
    return folder.cardIds.includes(cardId)
      ? folder
      : { ...folder, cardIds: [...folder.cardIds, cardId] };
  });
  writeLibraryFolders(next, "self");
  return next;
}

function collectDescendantIds(folders: LibraryFolder[], rootId: string): Set<string> {
  const remove = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId && remove.has(folder.parentId) && !remove.has(folder.id)) {
        remove.add(folder.id);
        changed = true;
      }
    }
  }
  return remove;
}

function buildBreadcrumb(folders: LibraryFolder[], folderId: string | null): LibraryFolder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: LibraryFolder[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(folderId) ?? null;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) ?? null : null;
  }
  return chain;
}

export function LibraryFoldersView({
  renderThumb,
  renderCreateCard,
  onOpenDrive,
}: {
  renderThumb: (item: VaultItem) => ReactNode;
  renderCreateCard: (props: { onClose: () => void; onCreated: (cardId: string) => void }) => ReactNode;
  onOpenDrive?: () => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const grid = useVault((s) => !!s.layouts.library);
  const selectMode = useVault((s) => s.selectMode);
  const selected = useVault((s) => s.selected);
  const toggleSelected = useVault((s) => s.toggleSelected);
  const setScreen = useVault((s) => s.setScreen);
  const toast = useVault((s) => s.toast);
  const highlightedIds = useTransferHighlightIds();

  const [folders, setFolders] = useState<LibraryFolder[]>(() => readLibraryFolders());
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(() => {
    const initial = readLibraryFolders();
    return lastOpenFolderId && initial.some((f) => f.id === lastOpenFolderId) ? lastOpenFolderId : null;
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [createCardOpen, setCreateCardOpen] = useState(false);
  const [renaming, setRenaming] = useState<LibraryFolder | null>(null);
  const [deleting, setDeleting] = useState<LibraryFolder | null>(null);
  const [addCardsOpen, setAddCardsOpen] = useState(false);
  const [menuFolderId, setMenuFolderId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const thumbInputRef = useRef<HTMLInputElement>(null);
  const thumbTargetFolderIdRef = useRef<string | null>(null);

  useEffect(() => {
    lastOpenFolderId = currentFolderId;
    window.dispatchEvent(
      new CustomEvent("library-active-folder-changed", {
        detail: { folderId: currentFolderId },
      }),
    );
  }, [currentFolderId]);

  useEffect(() => {
    const onDrawerToggle = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setDrawerOpen(Boolean(detail?.open));
    };
    window.addEventListener("vault-drawer-toggled", onDrawerToggle);
    return () => window.removeEventListener("vault-drawer-toggled", onDrawerToggle);
  }, []);

  useEffect(() => {
    const onFoldersUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ openFolderId?: string | null; source?: string }>).detail;
      if (detail?.source === "self") return;
      const next = readLibraryFolders();
      setFolders(next);
      if (detail && "openFolderId" in detail) {
        setCurrentFolderId(detail.openFolderId ?? null);
      }
    };
    window.addEventListener("library-folders-updated", onFoldersUpdated);
    return () => window.removeEventListener("library-folders-updated", onFoldersUpdated);
  }, []);

  useEffect(() => {
    if (!menuFolderId) return;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenuFolderId(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuFolderId(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuFolderId]);

  const cards = useMemo(() => allCards(datasets), [datasets]);
  const cardsById = useMemo(() => new Map(cards.map((item) => [item.id, item])), [cards]);

  const activeFolder = useMemo(
    () => (currentFolderId ? folders.find((f) => f.id === currentFolderId) ?? null : null),
    [folders, currentFolderId],
  );
  const breadcrumb = useMemo(() => buildBreadcrumb(folders, currentFolderId), [folders, currentFolderId]);

  const activeSystemKind = getSystemFolderKind(activeFolder);

  const systemFolders = useMemo(() => {
    const transfer = folders.find((folder) => folder.id === SYSTEM_TRANSFER_FOLDER_ID);
    const transferred = folders.find((folder) => folder.id === SYSTEM_TRANSFERRED_FOLDER_ID);
    const restored = folders.find((folder) => folder.id === SYSTEM_RESTORED_FOLDER_ID);
    return [transfer, transferred, restored].filter((folder): folder is LibraryFolder =>
      Boolean(folder),
    );
  }, [folders]);

  const childFolders = useMemo(() => {
    return folders
      .filter(
        (folder) =>
          !isSystemLibraryFolder(folder) && folder.parentId === (activeFolder?.id ?? null),
      )
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [folders, activeFolder?.id]);

  const folderCards = useMemo(() => {
    if (!activeFolder) return [];
    const items: VaultItem[] = [];
    for (const cardId of activeFolder.cardIds) {
      const card = cardsById.get(cardId);
      if (card) items.push(card);
    }
    return items;
  }, [activeFolder, cardsById]);

  const subfolderCountByParent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const folder of folders) {
      if (!folder.parentId) continue;
      counts.set(folder.parentId, (counts.get(folder.parentId) ?? 0) + 1);
    }
    return counts;
  }, [folders]);

  const allFolderedCardIds = useMemo(() => {
    const ids = new Set<string>();
    for (const folder of folders) {
      for (const cardId of folder.cardIds) ids.add(cardId);
    }
    return ids;
  }, [folders]);

  function commitFolders(next: LibraryFolder[]) {
    setFolders(next);
    writeLibraryFolders(next, "self");
  }

  function createFolder(name: string) {
    if (activeSystemKind) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const folder: LibraryFolder = {
      id: newId("lfolder"),
      name: trimmed,
      parentId: activeFolder?.id ?? null,
      cardIds: [],
      createdAt: Date.now(),
    };
    commitFolders([...folders, folder]);
    setCreateOpen(false);
    toast(`Created "${trimmed}"`);
  }

  function renameFolder(folderId: string, name: string) {
    const target = folders.find((entry) => entry.id === folderId);
    if (!target || isSystemLibraryFolder(target)) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    commitFolders(folders.map((folder) => (folder.id === folderId ? { ...folder, name: trimmed } : folder)));
    setRenaming(null);
    toast(`Renamed to "${trimmed}"`);
  }

  function deleteFolder(folder: LibraryFolder) {
    if (isSystemLibraryFolder(folder)) return;
    const removeIds = collectDescendantIds(folders, folder.id);
    const thumbKeysToDelete = folders
      .filter((entry) => removeIds.has(entry.id) && entry.thumbnailKey)
      .map((entry) => entry.thumbnailKey!);
    const next = folders.filter((entry) => isSystemLibraryFolder(entry) || !removeIds.has(entry.id));
    commitFolders(next);
    if (thumbKeysToDelete.length > 0) {
      void deleteBlobs(thumbKeysToDelete).catch(() => {});
    }
    if (currentFolderId && removeIds.has(currentFolderId)) {
      setCurrentFolderId(folder.parentId ?? null);
    }
    setDeleting(null);
    toast(`Deleted "${folder.name}"`);
  }

  function triggerThumbnailUpload(folderId: string) {
    const target = folders.find((entry) => entry.id === folderId);
    if (!target || isSystemLibraryFolder(target)) return;
    thumbTargetFolderIdRef.current = folderId;
    const input = thumbInputRef.current;
    if (input) {
      input.value = "";
      input.click();
    }
    setMenuFolderId(null);
  }

  async function handleThumbnailFileSelected(file: File | null) {
    const targetId = thumbTargetFolderIdRef.current;
    thumbTargetFolderIdRef.current = null;
    if (!file || !targetId) return;
    if (!file.type.startsWith("image/")) {
      toast("Please choose an image file.", true);
      return;
    }
    const targetFolder = folders.find((entry) => entry.id === targetId);
    if (!targetFolder || isSystemLibraryFolder(targetFolder)) return;
    const nextKey = `library-folder-thumb-${newId("ft")}`;
    try {
      await putBlob(nextKey, file);
      const oldKey = targetFolder.thumbnailKey;
      commitFolders(
        folders.map((entry) => (entry.id === targetId ? { ...entry, thumbnailKey: nextKey } : entry)),
      );
      if (oldKey) {
        void deleteBlobs([oldKey]).catch(() => {});
      }
      toast("Folder thumbnail updated");
    } catch {
      toast("Could not save folder thumbnail.", true);
    }
  }

  function removeFolderThumbnail(folder: LibraryFolder) {
    if (isSystemLibraryFolder(folder)) return;
    const oldKey = folder.thumbnailKey;
    commitFolders(
      folders.map((entry) => {
        if (entry.id !== folder.id) return entry;
        const { thumbnailKey: _removed, ...rest } = entry;
        return rest;
      }),
    );
    if (oldKey) {
      void deleteBlobs([oldKey]).catch(() => {});
    }
    setMenuFolderId(null);
    toast("Thumbnail removed");
  }

  function addCardsToActiveFolder(cardIds: string[], silent = false) {
    if (!activeFolder || cardIds.length === 0) return;
    const merged = Array.from(new Set([...activeFolder.cardIds, ...cardIds]));
    commitFolders(
      folders.map((folder) => (folder.id === activeFolder.id ? { ...folder, cardIds: merged } : folder)),
    );
    if (!silent) {
      setAddCardsOpen(false);
      toast(`Added ${cardIds.length} card${cardIds.length === 1 ? "" : "s"}`);
    }
  }

  const depthHandlers = cardDepthHandlers({ maxTilt: grid ? 6 : 2.2, parallax: grid ? 5 : 2 });
  const newFolderDepth = cardDepthHandlers({ maxTilt: grid ? 5 : 2, parallax: 0 });

  return (
    <section aria-label="Library folders" className={`w-full${activeFolder ? " pb-16" : ""}`}>
      <input
        ref={thumbInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          void handleThumbnailFileSelected(file);
        }}
      />
      {/* Breadcrumb when inside a folder */}
      {activeFolder ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <nav aria-label="Folder path" className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-[#98989f]">
            <button
              type="button"
              onClick={() => setCurrentFolderId(null)}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 font-medium text-[#409cff] transition-colors hover:bg-white/[0.06]"
            >
              <ChevronLeft className="size-3.5" />
              <span>Folders</span>
            </button>
            {breadcrumb.map((entry, idx) => {
              const isLast = idx === breadcrumb.length - 1;
              return (
                <span key={entry.id} className="inline-flex min-w-0 items-center gap-1">
                  <ChevronRight className="size-3 shrink-0 text-[#5c5c63]" />
                  {isLast ? (
                    <span className="truncate font-semibold text-[#f5f5f7]">{entry.name}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(entry.id)}
                      className="truncate rounded-md px-1.5 py-1 hover:bg-white/[0.06] hover:text-[#e5e5ea]"
                    >
                      {entry.name}
                    </button>
                  )}
                </span>
              );
            })}
          </nav>
        </div>
      ) : null}

      {/* System folder helper banner when viewing Transfer to Drive, Transferred to Drive, or Restored */}
      {activeSystemKind === "drive-transfer" ? (
        (() => {
          const highlightedCount = folderCards.reduce(
            (sum, card) => sum + (highlightedIds.has(card.id) ? 1 : 0),
            0,
          );
          return (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#38bdf8]/35 bg-[#0ea5e9]/12 px-3 py-2 text-xs text-[#bae6fd]">
              <UploadCloud className="size-3.5 shrink-0 text-[#38bdf8]" />
              <span>
                {highlightedCount > 0
                  ? `${highlightedCount} highlighted card${highlightedCount === 1 ? "" : "s"} ready for export. Tap Drive below to export highlighted or all cards.`
                  : "Cards here automatically move to Transferred to Drive after a Google Drive backup."}
              </span>
            </div>
          );
        })()
      ) : activeSystemKind === "transferred-to-drive" ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#30d158]/25 bg-[#30d158]/10 px-3 py-2 text-xs text-[#98e6ad]">
          <CheckCircle2 className="size-3.5 shrink-0 text-[#30d158]" />
          <span>Transferred cards stay here until you move them out to another folder using Select.</span>
        </div>
      ) : activeSystemKind === "restored" ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#c084fc]/30 bg-[#c084fc]/10 px-3 py-2 text-xs text-[#e2c6ff]">
          <ArchiveRestore className="size-3.5 shrink-0 text-[#c084fc]" />
          <span>Cards restored from Google Drive land here to keep your Main Page clean. Use Select to move them anywhere.</span>
        </div>
      ) : null}

      {/* Root System Section: New folder + immutable system folders */}
      {!activeFolder ? (
        <>
          <div className={grid ? "board is-grid mt-0!" : "mt-0"}>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              {...newFolderDepth}
              className={
                grid
                  ? "card-depth flex h-[180px] w-full flex-col items-center justify-center gap-2.5 self-start rounded-2xl border border-line bg-surface p-5 text-center transition-colors hover:border-white/25 hover:bg-[#343438]"
                  : "card-depth mb-2 flex w-full max-w-sm items-center gap-3.5 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left transition-colors hover:border-white/25 hover:bg-[#343438]"
              }
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-muted">
                <FolderPlus className="size-5" />
              </span>
              <span className="min-w-0">
                <strong className="block text-sm font-semibold text-fg">New folder</strong>
                <p className="mt-0.5 text-xs text-muted">Organize cards into folders.</p>
              </span>
            </button>

            {systemFolders.map((folder) => {
              const kind = getSystemFolderKind(folder);
              const isTransferred = kind === "transferred-to-drive";
              const isRestored = kind === "restored";
              const validCardCount = folder.cardIds.reduce(
                (sum, id) => sum + (cardsById.has(id) ? 1 : 0),
                0,
              );
              const isGreyedOut = (isTransferred || isRestored) && validCardCount === 0;
              const metaText =
                validCardCount > 0
                  ? `${validCardCount} card${validCardCount === 1 ? "" : "s"}`
                  : "Empty";

              return (
                <div
                  key={folder.id}
                  className={`folder-tile group relative ${
                    grid
                      ? `folder-tile-is-grid flex h-[180px] flex-col self-start rounded-2xl border transition-colors ${
                          isGreyedOut
                            ? "border-white/[0.06] bg-[#1b1b1d] opacity-45 grayscale hover:border-white/[0.12] hover:opacity-60"
                            : isTransferred
                              ? "border-[#30d158]/30 bg-[#1c241f] hover:border-[#30d158]/50"
                              : isRestored
                                ? "border-[#c084fc]/35 bg-[#231d2b] hover:border-[#c084fc]/55"
                                : "border-[#0a84ff]/30 bg-[#1c222b] hover:border-[#0a84ff]/50"
                        }`
                      : `folder-tile-is-list border-b border-white/[0.1] ${
                          isGreyedOut ? "opacity-45 grayscale hover:opacity-60" : ""
                        }`
                  }`}
                >
                  <span aria-hidden="true" className="folder-tile-tab" />
                  <span
                    aria-hidden="true"
                    title="System folder"
                    className={`pointer-events-none absolute z-10 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wider uppercase ${
                      grid ? "top-2.5 right-2.5" : "top-1/2 right-2 -translate-y-1/2"
                    } ${
                      isGreyedOut
                        ? "border-white/[0.1] bg-white/[0.04] text-[#8e8e93]"
                        : isTransferred
                          ? "border-[#30d158]/30 bg-[#30d158]/12 text-[#7ae594]"
                          : isRestored
                            ? "border-[#c084fc]/35 bg-[#c084fc]/14 text-[#d8b4fe]"
                            : "border-[#0a84ff]/30 bg-[#0a84ff]/12 text-[#70b8ff]"
                    }`}
                  >
                    <Lock className="size-2.5 shrink-0" />
                    <span>System</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(folder.id)}
                    {...depthHandlers}
                    className={
                      grid
                        ? "folder-tile-btn card-depth flex h-full w-full flex-col items-center justify-center gap-2.5 rounded-2xl p-5 text-center"
                        : "folder-tile-btn card-depth flex w-full items-center gap-3.5 py-3 pr-20 text-left transition-colors hover:bg-white/[0.03]"
                    }
                  >
                    <span
                      className={`folder-tile-icon grid shrink-0 place-items-center overflow-hidden rounded-xl ${
                        grid ? "size-12" : "size-10"
                      } ${
                        isGreyedOut
                          ? "bg-white/[0.08] text-[#8e8e93]"
                          : isTransferred
                            ? "bg-[#30d158]/18 text-[#5ce07f]"
                            : isRestored
                              ? "bg-[#c084fc]/20 text-[#d8b4fe]"
                              : "bg-[#0a84ff]/18 text-[#409cff]"
                      }`}
                    >
                      {isTransferred ? (
                        <CheckCircle2 className={grid ? "size-6" : "size-5"} />
                      ) : isRestored ? (
                        <ArchiveRestore className={grid ? "size-6" : "size-5"} />
                      ) : (
                        <UploadCloud className={grid ? "size-6" : "size-5"} />
                      )}
                    </span>
                    <span className={grid ? "folder-tile-body w-full min-w-0" : "folder-tile-body min-w-0"}>
                      <strong className="folder-tile-title block truncate text-sm font-semibold text-[#f5f5f7]">
                        {folder.name}
                      </strong>
                      <span className="folder-tile-meta mt-0.5 block truncate text-xs tabular-nums text-[#8e8e93]">
                        {metaText}
                      </span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          <div role="separator" aria-label="Folders" className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-white/[0.12]" />
            <span className="text-[10.5px] font-semibold tracking-[0.08em] text-[#8e8e93] uppercase">
              Folders
            </span>
            <span className="h-px flex-1 bg-white/[0.12]" />
          </div>
        </>
      ) : null}

      {childFolders.length > 0 ? (
        <div className={grid ? "board is-grid mt-0!" : "mt-0"}>
        {/* Subfolders / user-created folders */}
        {childFolders.map((folder) => {
          const validCardCount = folder.cardIds.reduce((sum, id) => sum + (cardsById.has(id) ? 1 : 0), 0);
          const subCount = subfolderCountByParent.get(folder.id) ?? 0;
          const parts: string[] = [];
          if (validCardCount > 0) parts.push(`${validCardCount} card${validCardCount === 1 ? "" : "s"}`);
          if (subCount > 0) parts.push(`${subCount} folder${subCount === 1 ? "" : "s"}`);
          const metaText = parts.length > 0 ? parts.join(" · ") : "Empty";
          const menuOpen = menuFolderId === folder.id;

          return (
            <div
              key={folder.id}
              ref={menuOpen ? menuRef : undefined}
              className={`folder-tile group relative ${
                grid
                  ? `folder-tile-is-grid flex h-[180px] flex-col self-start rounded-2xl border border-white/[0.09] bg-[#222224] transition-colors hover:border-white/[0.2]${
                      folder.thumbnailKey ? " folder-tile-has-thumb" : ""
                    }`
                  : `folder-tile-is-list border-b border-white/[0.1]${
                      folder.thumbnailKey ? " folder-tile-has-thumb" : ""
                    }`
              }`}
            >
              <span aria-hidden="true" className="folder-tile-tab" />
              <button
                type="button"
                onClick={() => setCurrentFolderId(folder.id)}
                {...(menuOpen ? {} : depthHandlers)}
                className={
                  grid
                    ? folder.thumbnailKey
                      ? "folder-tile-btn card-depth flex h-full w-full flex-col overflow-hidden rounded-2xl text-left"
                      : "folder-tile-btn card-depth flex h-full w-full flex-col items-center justify-center gap-2.5 rounded-2xl p-5 text-center"
                    : "folder-tile-btn card-depth flex w-full items-center gap-3.5 py-3 pr-11 text-left transition-colors hover:bg-white/[0.03]"
                }
              >
                {grid && folder.thumbnailKey ? (
                  <>
                    <span className="folder-tile-media relative block min-h-0 w-full flex-1 overflow-hidden bg-[#151517] [contain:layout_paint]">
                      <FolderThumbnail thumbnailKey={folder.thumbnailKey} />
                    </span>
                    <span className="folder-tile-body w-full shrink-0 px-3.5 py-2.5">
                      <strong className="folder-tile-title block truncate text-sm font-semibold text-[#f5f5f7]">{folder.name}</strong>
                      <span className="folder-tile-meta mt-0.5 block truncate text-xs tabular-nums text-[#8e8e93]">{metaText}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className={
                        grid
                          ? "folder-tile-icon grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#0a84ff]/15 text-[#409cff]"
                          : "folder-tile-icon grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#0a84ff]/15 text-[#409cff]"
                      }
                    >
                      {folder.thumbnailKey ? (
                        <FolderThumbnail thumbnailKey={folder.thumbnailKey} />
                      ) : (
                        <FolderIcon className={grid ? "size-6" : "size-5"} />
                      )}
                    </span>
                    <span className={grid ? "folder-tile-body w-full min-w-0" : "folder-tile-body min-w-0"}>
                      <strong className="folder-tile-title block truncate text-sm font-semibold text-[#f5f5f7]">{folder.name}</strong>
                      <span className="folder-tile-meta mt-0.5 block truncate text-xs tabular-nums text-[#8e8e93]">{metaText}</span>
                    </span>
                  </>
                )}
              </button>

              {/* Folder options button */}
              <button
                type="button"
                aria-label={`Options for ${folder.name}`}
                aria-expanded={menuOpen}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuFolderId(menuOpen ? null : folder.id);
                }}
                className={`folder-tile-menu-btn absolute z-10 grid size-8 place-items-center rounded-lg transition-colors ${
                  grid && folder.thumbnailKey
                    ? "top-2.5 right-2.5 bg-black/60 text-white backdrop-blur-xs hover:bg-black/80"
                    : grid
                      ? "top-2.5 right-2.5 text-[#98989f] hover:bg-white/[0.1] hover:text-[#f5f5f7]"
                      : "top-1/2 right-1 -translate-y-1/2 text-[#98989f] hover:bg-white/[0.1] hover:text-[#f5f5f7]"
                }`}
              >
                <MoreHorizontal className="size-4" />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  onClick={(event) => event.stopPropagation()}
                  className={`absolute z-30 w-44 rounded-xl border border-white/[0.12] bg-[#2a2a2e] p-1 shadow-xl ${
                    grid ? "top-11 right-2.5" : "top-[calc(50%+18px)] right-1"
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => triggerThumbnailUpload(folder.id)}
                    className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#f5f5f7] hover:bg-white/[0.08]"
                  >
                    <ImagePlus className="size-3.5 text-[#a1a1a6]" />
                    <span>{folder.thumbnailKey ? "Change thumbnail" : "Upload thumbnail"}</span>
                  </button>
                  {folder.thumbnailKey ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => removeFolderThumbnail(folder)}
                      className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#e5e5ea] hover:bg-white/[0.08]"
                    >
                      <X className="size-3.5 text-[#a1a1a6]" />
                      <span>Remove thumbnail</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuFolderId(null);
                      setRenaming(folder);
                    }}
                    className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#f5f5f7] hover:bg-white/[0.08]"
                  >
                    <Pencil className="size-3.5 text-[#a1a1a6]" />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuFolderId(null);
                      setDeleting(folder);
                    }}
                    className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#ff857e] hover:bg-[#ff453a]/15"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}

        </div>
      ) : null}

      {childFolders.length > 0 && folderCards.length > 0 ? (
        <div role="separator" aria-label="Cards" className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-white/[0.12]" />
          <span className="text-[10.5px] font-semibold tracking-[0.08em] text-[#8e8e93] uppercase">
            Cards
          </span>
          <span className="h-px flex-1 bg-white/[0.12]" />
        </div>
      ) : null}

      {/* Cards placed inside the open folder */}
      {folderCards.length > 0 ? (
        (() => {
          const isTransferFolder = activeSystemKind === "drive-transfer";
          const hasAnyHighlighted =
            isTransferFolder && folderCards.some((card) => highlightedIds.has(card.id));
          return (
            <div className={grid ? "board is-grid mt-0!" : "mt-0"}>
              {folderCards.map((item) => {
                const isSelected = selected.includes(item.id);
                const isHighlighted = isTransferFolder && highlightedIds.has(item.id);
                const isIgnoredDim = hasAnyHighlighted && !isHighlighted && !isSelected;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-card-id={item.id}
                    onClick={() => (selectMode ? toggleSelected(item.id) : setScreen({ name: "card", id: item.id }))}
                    {...depthHandlers}
                    className={`row card-depth relative w-full transition-all${
                      isSelected
                        ? " bg-surface ring-2 ring-inset ring-[#0a84ff]/80"
                        : isHighlighted
                          ? grid
                            ? " bg-[#142530]! ring-2 ring-[#38bdf8] shadow-[0_0_0_1px_rgba(56,189,248,0.6),0_0_24px_rgba(14,165,233,0.45)] brightness-110"
                            : " bg-[#0ea5e9]/15! ring-2 ring-inset ring-[#38bdf8]/90 brightness-110"
                          : isIgnoredDim
                            ? " opacity-55 hover:opacity-85"
                            : ""
                    }${selectMode && !grid ? " is-select-list" : ""}`}
                  >
                    {renderThumb(item)}
                    {isHighlighted && !selectMode ? (
                      <span
                        title="Highlighted for Google Drive export"
                        className={`pointer-events-none absolute z-10 inline-flex items-center gap-1 rounded-md border border-[#7dd3fc]/80 bg-[#0284c7]/92 px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-white uppercase shadow-[0_2px_10px_rgba(14,165,233,0.6)] backdrop-blur-xs ${
                          grid ? "top-2.5 right-2.5" : "top-1/2 right-2.5 -translate-y-1/2"
                        }`}
                      >
                        <UploadCloud className="size-2.5 shrink-0" />
                        <span>Export</span>
                      </span>
                    ) : null}
                    {selectMode ? <SelectCheckbox checked={isSelected} grid={grid} /> : null}
                  </button>
                );
              })}
            </div>
          );
        })()
      ) : null}

      {/* Empty state inside an opened folder */}
      {activeFolder && childFolders.length === 0 && folderCards.length === 0 ? (
        <div className="py-14 text-center">
          <p className="text-sm font-medium text-[#d1d1d6]">
            {activeSystemKind === "transferred-to-drive"
              ? "No transferred cards yet"
              : activeSystemKind === "restored"
                ? "No restored cards yet"
                : activeSystemKind === "drive-transfer"
                  ? "No cards queued for transfer"
                  : "This folder is empty"}
          </p>
          <p className="mt-1 text-xs text-[#8e8e93]">
            {activeSystemKind === "transferred-to-drive"
              ? "Cards exported to Google Drive from Transfer to Drive will appear here."
              : activeSystemKind === "restored"
                ? "Cards restored from Google Drive backups will appear here automatically."
                : activeSystemKind === "drive-transfer"
                  ? "Use the bar below to add cards, then back up to Google Drive while inside this folder."
                  : "Use the bar below to create a card, add a subfolder, or add existing cards."}
          </p>
        </div>
      ) : null}

      {/* Unified Floating Action Pill above the footer when inside a folder */}
      {activeFolder &&
      activeSystemKind !== "transferred-to-drive" &&
      activeSystemKind !== "restored" &&
      !selectMode &&
      !drawerOpen &&
      typeof document !== "undefined"
        ? createPortal(
            <div
              role="toolbar"
              aria-label="Folder actions"
              className="desktop-folder-pill fixed bottom-[calc(66px+env(safe-area-inset-bottom))] left-1/2 z-10 inline-flex -translate-x-1/2 items-center divide-x divide-white/[0.1] overflow-hidden rounded-full border border-white/[0.14] bg-[#242427]/92 shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-md"
            >
              <button
                type="button"
                onClick={() => setCreateCardOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 px-3 text-[11.5px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] sm:px-3.5 sm:text-xs"
              >
                <ImagePlus className="size-3.5 shrink-0 text-[#409cff]" />
                <span>New card</span>
              </button>
              {!activeSystemKind ? (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 px-3 text-[11.5px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] sm:px-3.5 sm:text-xs"
                >
                  <FolderPlus className="size-3.5 shrink-0 text-[#409cff]" />
                  <span>New folder</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setAddCardsOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 px-3 text-[11.5px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] sm:px-3.5 sm:text-xs"
              >
                <Plus className="size-3.5 shrink-0 text-[#409cff]" />
                <span>Add cards</span>
              </button>
              {activeSystemKind === "drive-transfer" && onOpenDrive ? (
                <button
                  type="button"
                  onClick={onOpenDrive}
                  className="inline-flex h-9 items-center gap-1.5 bg-[#0ea5e9]/18 px-3 text-[11.5px] font-semibold whitespace-nowrap text-[#7dd3fc] transition-colors hover:bg-[#0ea5e9]/28 active:bg-[#0ea5e9]/36 sm:px-3.5 sm:text-xs"
                >
                  <HardDrive className="size-3.5 shrink-0 text-[#38bdf8]" />
                  <span>Drive</span>
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      {/* Create Card Modal (adds new card directly into active folder) */}
      {createCardOpen && activeFolder
        ? renderCreateCard({
            onClose: () => setCreateCardOpen(false),
            onCreated: (cardId) => {
              const next = appendCardToFolder(activeFolder.id, cardId);
              setFolders(next);
            },
          })
        : null}

      {/* Create Folder Modal */}
      {createOpen ? (
        <FolderNameModal
          title={activeFolder ? "New subfolder" : "New folder"}
          confirmLabel="Create folder"
          onCancel={() => setCreateOpen(false)}
          onConfirm={createFolder}
        />
      ) : null}

      {/* Rename Folder Modal */}
      {renaming ? (
        <FolderNameModal
          title="Rename folder"
          initialValue={renaming.name}
          confirmLabel="Save"
          onCancel={() => setRenaming(null)}
          onConfirm={(nextName) => renameFolder(renaming.id, nextName)}
        />
      ) : null}

      {/* Delete Folder Confirmation */}
      {deleting ? (
        <DeleteFolderModal
          folderName={deleting.name}
          hasSubfolders={(subfolderCountByParent.get(deleting.id) ?? 0) > 0}
          onCancel={() => setDeleting(null)}
          onConfirm={() => deleteFolder(deleting)}
        />
      ) : null}

      {/* Add Cards Picker */}
      {addCardsOpen && activeFolder ? (
        <AddCardsModal
          folderName={activeFolder.name}
          cards={cards}
          alreadyInFolder={allFolderedCardIds}
          onCancel={() => setAddCardsOpen(false)}
          onConfirm={addCardsToActiveFolder}
        />
      ) : null}
    </section>
  );
}

function FolderNameModal({
  title,
  initialValue = "",
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  initialValue?: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: (name: string) => void;
}) {
  const [name, setName] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    onConfirm(name.trim());
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-name-modal-title"
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#1e1e21] p-5 shadow-2xl"
      >
        <h2 id="folder-name-modal-title" className="text-[15px] font-semibold text-[#f5f5f7]">
          {title}
        </h2>
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Folder name"
          maxLength={80}
          className="field mt-3"
        />
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[38px] rounded-xl border border-white/[0.12] bg-white/[0.06] px-4 text-[13px] font-semibold text-[#e5e5ea] transition-colors hover:bg-white/[0.12]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim()}
            className="min-h-[38px] rounded-xl border border-[#0a84ff] bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-45"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function DeleteFolderModal({
  folderName,
  hasSubfolders,
  onCancel,
  onConfirm,
}: {
  folderName: string;
  hasSubfolders: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-folder-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#1e1e21] p-5 shadow-2xl"
      >
        <h2 id="delete-folder-modal-title" className="text-[15px] font-semibold text-[#f5f5f7]">
          Delete &ldquo;{folderName}&rdquo;?
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[#a1a1a6]">
          {hasSubfolders
            ? "This removes this folder and any subfolders inside it. Your actual cards in the Library stay untouched."
            : "This removes this folder. Your actual cards in the Library stay untouched."}
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[38px] rounded-xl border border-white/[0.12] bg-white/[0.06] px-4 text-[13px] font-semibold text-[#e5e5ea] transition-colors hover:bg-white/[0.12]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[38px] rounded-xl border border-[#ff453a]/50 bg-[#ff453a] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#ff5e54]"
          >
            Delete folder
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function AddCardsModal({
  folderName,
  cards,
  alreadyInFolder,
  onCancel,
  onConfirm,
}: {
  folderName: string;
  cards: VaultItem[];
  alreadyInFolder: Set<string>;
  onCancel: () => void;
  onConfirm: (cardIds: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (alreadyInFolder.has(card.id)) return false;
      if (!q) return true;
      return (card.name || "").toLowerCase().includes(q) || (card.prompt || "").toLowerCase().includes(q);
    });
  }, [cards, alreadyInFolder, query]);

  function togglePick(id: string) {
    setPicked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-cards-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(80dvh,560px)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#1e1e21] shadow-2xl"
      >
        <div className="shrink-0 border-b border-white/[0.08] p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id="add-cards-modal-title" className="truncate text-[15px] font-semibold text-[#f5f5f7]">
              Add cards to &ldquo;{folderName}&rdquo;
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={onCancel}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7]"
            >
              <X className="size-4" />
            </button>
          </div>
          <label className="relative mt-3 flex items-center">
            <Search className="pointer-events-none absolute left-3 size-4 text-[#8e8e93]" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search cards…"
              className="h-9 w-full rounded-lg border border-white/[0.1] bg-white/[0.04] pr-3 pl-9 text-sm text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none"
            />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [touch-action:pan-y]">
          {available.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[#8e8e93]">
              {cards.length === 0
                ? "No cards in your Library yet."
                : query.trim()
                  ? "No matching cards."
                  : "All Library cards are already in this folder."}
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {available.map((card) => {
                const isPicked = picked.includes(card.id);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => togglePick(card.id)}
                    className={`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      isPicked ? "bg-[#0a84ff]/15" : "hover:bg-white/[0.05]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-5 shrink-0 place-items-center rounded-md border ${
                        isPicked
                          ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                          : "border-white/25 bg-transparent text-transparent"
                      }`}
                    >
                      <Check className="size-3 stroke-[2.5]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[#f5f5f7]">
                        {card.name || "Untitled"}
                      </span>
                      {card.prompt ? (
                        <span className="block truncate text-xs text-[#8e8e93]">{card.prompt}</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] p-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[38px] rounded-xl border border-white/[0.12] bg-white/[0.06] px-4 text-[13px] font-semibold text-[#e5e5ea] hover:bg-white/[0.12]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={picked.length === 0}
            onClick={() => onConfirm(picked)}
            className="min-h-[38px] rounded-xl border border-[#0a84ff] bg-[#0a84ff] px-4 text-[13px] font-semibold text-white hover:bg-[#2994ff] disabled:opacity-45"
          >
            {picked.length > 0 ? `Add ${picked.length}` : "Add"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FolderThumbnail({ thumbnailKey }: { thumbnailKey: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useMediaInView(ref, { enabled: Boolean(thumbnailKey) });
  const url = useCulledBlobUrl(thumbnailKey, inView);

  return (
    <span ref={ref} className="relative block h-full w-full">
      {url ? (
        <img src={url} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 grid place-items-center bg-[#0a84ff]/12 text-[#409cff]">
          <FolderIcon className="size-5" />
        </span>
      )}
    </span>
  );
}
