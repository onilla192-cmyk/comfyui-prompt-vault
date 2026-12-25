import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  Folder as FolderIcon,
  FolderInput,
  Home,
  SlidersHorizontal,
  Star,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import {
  LIBRARY_FOLDERS_UPDATED_EVENT,
  SYSTEM_TRANSFER_FOLDER_ID,
  getSystemFolderKind,
  isSystemLibraryFolder,
  pruneTransferHighlightIds,
  readLibraryFoldersWithSystem,
  setTransferHighlightIds,
} from "@/lib/vault/library-folder-refs";
import { allCards, useVault } from "@/lib/vault/store";
import { LIBRARY_FOLDERS_KEY, type LibraryFolder } from "@/lib/vault/types";

function buildIndentedFolders(folders: LibraryFolder[]): Array<{ folder: LibraryFolder; depth: number }> {
  const userFolders = folders.filter((folder) => !isSystemLibraryFolder(folder));
  const byParent = new Map<string | null, LibraryFolder[]>();
  for (const folder of userFolders) {
    const parentKey =
      folder.parentId && userFolders.some((f) => f.id === folder.parentId) ? folder.parentId : null;
    const list = byParent.get(parentKey) ?? [];
    list.push(folder);
    byParent.set(parentKey, list);
  }
  const result: Array<{ folder: LibraryFolder; depth: number }> = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const children = (byParent.get(parentId) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of children) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      result.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return result;
}

function moveCardsToLibraryFolder(
  cardIds: string[],
  targetFolderId: string | null,
  eventDetail: Record<string, unknown> = {},
): string | null {
  const idSet = new Set(cardIds);
  const current = readLibraryFoldersWithSystem();
  let targetName: string | null = null;
  const next = current.map((folder) => {
    const withoutMoved = folder.cardIds.filter((id) => !idSet.has(id));
    if (targetFolderId && folder.id === targetFolderId) {
      targetName = folder.name;
      return { ...folder, cardIds: Array.from(new Set([...withoutMoved, ...cardIds])) };
    }
    return withoutMoved.length === folder.cardIds.length ? folder : { ...folder, cardIds: withoutMoved };
  });
  localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, { detail: eventDetail }));
  return targetName;
}

export function SelectCheckbox({ checked, grid }: { checked: boolean; grid: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute z-10 grid size-5 place-items-center rounded-full border transition-all duration-150 ${
        grid ? "top-2.5 right-2.5" : "top-1/2 right-3 -translate-y-1/2"
      } ${
        checked
          ? "border-[#0a84ff] bg-[#0a84ff] text-white shadow-[0_2px_8px_rgba(10,132,255,0.45)]"
          : "border-white/50 bg-black/55 text-transparent backdrop-blur-xs"
      }`}
    >
      <Check className="size-3.5 stroke-[2.75]" />
    </span>
  );
}

export function LibrarySelectPill() {
  const selectMode = useVault((s) => s.selectMode);
  const selected = useVault((s) => s.selected);
  const clearSelect = useVault((s) => s.clearSelect);
  const [commandOpen, setCommandOpen] = useState(false);

  useEffect(() => {
    if (!selectMode || selected.length === 0) {
      setCommandOpen(false);
    }
  }, [selectMode, selected.length]);

  if (!selectMode) return null;

  return (
    <>
      <div
        role="toolbar"
        aria-label="Selection actions"
        className="absolute bottom-[calc(100%+10px)] left-1/2 z-0 inline-flex -translate-x-1/2 items-center divide-x divide-white/[0.1] overflow-hidden rounded-full border border-white/[0.14] bg-[#242427]/95 shadow-[0_8px_28px_rgba(0,0,0,0.48)] backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => {
            setCommandOpen(false);
            clearSelect();
          }}
          className="inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-white/[0.08] active:bg-white/[0.12]"
        >
          <X className="size-3.5 shrink-0 text-[#98989f]" />
          <span>Cancel</span>
        </button>
        {selected.length > 0 ? (
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold whitespace-nowrap text-[#70b8ff] transition-colors hover:bg-[#0a84ff]/14 active:bg-[#0a84ff]/22"
          >
            <SlidersHorizontal className="size-3.5 shrink-0 text-[#409cff]" />
            <span>Command</span>
            <span className="tabular-nums text-[11px] font-medium text-[#70b8ff]/85">{selected.length}</span>
          </button>
        ) : null}
      </div>

      {commandOpen && selected.length > 0 ? (
        <LibraryCommandModal
          selectedIds={selected}
          onClose={() => setCommandOpen(false)}
          onDone={() => {
            setCommandOpen(false);
            clearSelect();
          }}
        />
      ) : null}
    </>
  );
}

type CommandStep = "actions" | "move" | "confirm-delete";

function LibraryCommandModal({
  selectedIds,
  onClose,
  onDone,
}: {
  selectedIds: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const setCardsFavorite = useVault((s) => s.setCardsFavorite);
  const deleteCards = useVault((s) => s.deleteCards);
  const setScreen = useVault((s) => s.setScreen);
  const toast = useVault((s) => s.toast);

  const [step, setStep] = useState<CommandStep>("actions");
  const [busy, setBusy] = useState(false);

  const cards = useMemo(() => allCards(datasets), [datasets]);
  const selectedCards = useMemo(() => {
    const idSet = new Set(selectedIds);
    return cards.filter((item) => idSet.has(item.id));
  }, [cards, selectedIds]);

  const count = selectedIds.length;
  const allFavorited = selectedCards.length > 0 && selectedCards.every((item) => Boolean(item.favorited));
  const someFavorited = selectedCards.some((item) => Boolean(item.favorited));
  const allFolders = useMemo(() => readLibraryFoldersWithSystem(), []);
  const transferFolder = useMemo(
    () => allFolders.find((folder) => getSystemFolderKind(folder) === "drive-transfer") ?? null,
    [allFolders],
  );
  const folders = useMemo(() => buildIndentedFolders(allFolders), [allFolders]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function handleMove(targetFolderId: string | null) {
    try {
      const targetName = moveCardsToLibraryFolder(selectedIds, targetFolderId);
      if (targetFolderId !== SYSTEM_TRANSFER_FOLDER_ID) {
        pruneTransferHighlightIds(new Set(selectedIds));
      }
      const label = count === 1 ? "1 card" : `${count} cards`;
      if (targetFolderId && targetName) {
        toast(`Moved ${label} to "${targetName}".`);
      } else {
        toast(`Moved ${label} to Main Library.`);
      }
      onDone();
    } catch {
      toast("Could not move the selected cards.", true);
    }
  }

  function handleGoogleDriveExport() {
    try {
      setTransferHighlightIds(selectedIds);
      moveCardsToLibraryFolder(selectedIds, SYSTEM_TRANSFER_FOLDER_ID, {
        openFolderId: SYSTEM_TRANSFER_FOLDER_ID,
      });
      setScreen({ name: "blank" });
      const label = count === 1 ? "1 card" : `${count} cards`;
      toast(`Moved ${label} to Transfer to Drive and highlighted for export.`);
      onDone();
    } catch {
      toast("Could not prepare cards for Google Drive export.", true);
    }
  }

  async function handleDelete() {
    setBusy(true);
    try {
      await deleteCards(selectedIds);
      onClose();
    } catch {
      setBusy(false);
      toast("Could not delete the selected cards.", true);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-xs overflow-hidden rounded-2xl border border-white/[0.14] bg-[#222224] shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {step !== "actions" ? (
              <button
                type="button"
                aria-label="Back"
                onClick={() => setStep("actions")}
                className="-ml-1 grid size-7 shrink-0 place-items-center rounded-lg text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7]"
              >
                <ChevronLeft className="size-4" />
              </button>
            ) : null}
            <div className="min-w-0">
              <h2 className="truncate text-[14px] font-semibold text-[#f5f5f7]">
                {step === "move" ? "Move cards" : step === "confirm-delete" ? "Delete cards" : "Command"}
              </h2>
              <p className="text-[11.5px] tabular-nums text-[#8e8e93]">
                {count} card{count === 1 ? "" : "s"} selected
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-[#8e8e93] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7]"
          >
            <X className="size-4" />
          </button>
        </div>

        {step === "actions" ? (
          <div className="divide-y divide-white/[0.07]">
            {!allFavorited ? (
              <button
                type="button"
                onClick={() => {
                  setCardsFavorite(selectedIds, true);
                  onDone();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-[13.5px] font-medium text-[#f5f5f7] transition-colors hover:bg-white/[0.06] active:bg-white/[0.1]"
              >
                <Star className="size-4 shrink-0 text-[#f5c542]" />
                <span>Favorite cards</span>
              </button>
            ) : null}
            {someFavorited ? (
              <button
                type="button"
                onClick={() => {
                  setCardsFavorite(selectedIds, false);
                  onDone();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-[13.5px] font-medium text-[#f5f5f7] transition-colors hover:bg-white/[0.06] active:bg-white/[0.1]"
              >
                <Star className="size-4 shrink-0 text-[#8e8e93]" />
                <span>Remove from Favorites</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setStep("move")}
              className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-[13.5px] font-medium text-[#f5f5f7] transition-colors hover:bg-white/[0.06] active:bg-white/[0.1]"
            >
              <FolderInput className="size-4 shrink-0 text-[#409cff]" />
              <span>Move cards</span>
            </button>
            <button
              type="button"
              onClick={handleGoogleDriveExport}
              className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-[13.5px] font-semibold text-[#7dd3fc] transition-colors hover:bg-[#0ea5e9]/12 active:bg-[#0ea5e9]/20"
            >
              <UploadCloud className="size-4 shrink-0 text-[#38bdf8]" />
              <span>Google Drive Export</span>
            </button>
            <button
              type="button"
              onClick={() => setStep("confirm-delete")}
              className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-[13.5px] font-medium text-[#ff6961] transition-colors hover:bg-[#ff453a]/12 active:bg-[#ff453a]/18"
            >
              <Trash2 className="size-4 shrink-0" />
              <span>Delete cards</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] w-full items-center justify-center px-4 text-[13px] font-medium text-[#98989f] transition-colors hover:bg-white/[0.05] hover:text-[#f5f5f7]"
            >
              Cancel
            </button>
          </div>
        ) : null}

        {step === "move" ? (
          <div className="max-h-[55dvh] divide-y divide-white/[0.07] overflow-y-auto overscroll-contain">
            <button
              type="button"
              onClick={() => handleMove(null)}
              className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-white/[0.06]"
            >
              <Home className="size-4 shrink-0 text-[#98989f]" />
              <span className="truncate">Main Library (no folder)</span>
            </button>
            {transferFolder ? (
              <button
                type="button"
                onClick={() => handleMove(SYSTEM_TRANSFER_FOLDER_ID)}
                className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-[13px] font-medium text-[#70b8ff] transition-colors hover:bg-[#0a84ff]/10"
              >
                <UploadCloud className="size-4 shrink-0 text-[#409cff]" />
                <span className="min-w-0 flex-1 truncate">{transferFolder.name}</span>
                <span className="shrink-0 text-[10px] font-semibold tracking-wider text-[#70b8ff]/80 uppercase">
                  System
                </span>
              </button>
            ) : null}
            {folders.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-[#8e8e93]">
                No user folders yet. Create one on Page 2.
              </p>
            ) : (
              folders.map(({ folder, depth }) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => handleMove(folder.id)}
                  style={{ paddingLeft: `${16 + Math.min(depth, 4) * 14}px` }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 pr-4 text-left text-[13px] font-medium text-[#f5f5f7] transition-colors hover:bg-white/[0.06]"
                >
                  <FolderIcon className="size-4 shrink-0 text-[#409cff]" />
                  <span className="truncate">{folder.name}</span>
                </button>
              ))
            )}
          </div>
        ) : null}

        {step === "confirm-delete" ? (
          <div className="space-y-4 p-4">
            <p className="text-[13px] leading-relaxed text-[#c7c7cc]">
              Delete {count} selected card{count === 1 ? "" : "s"}? This removes them from your Library.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep("actions")}
                className="flex h-10 items-center justify-center rounded-xl border border-white/[0.12] bg-[#2c2c2e] text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#38383a] disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="flex h-10 items-center justify-center rounded-xl border border-[#ff453a]/40 bg-[#ff453a] text-[13px] font-semibold text-white transition-colors hover:bg-[#ff5a50] disabled:opacity-50"
              >
                {busy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
