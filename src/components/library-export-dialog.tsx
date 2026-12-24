import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Database, Download, Folder as FolderIcon, Image as ImageIcon, Layers, Star, X } from "lucide-react";
import { downloadJson, getBlob, loadFolders, loadPresets } from "@/lib/vault/db";
import { allCards, useVault } from "@/lib/vault/store";
import {
  BLOB_STORE,
  DB_NAME,
  FOLDER_STORE,
  LIBRARY_FOLDERS_KEY,
  PRESET_STORE,
  type Dataset,
  type Folder,
  type LibraryFolder,
  type Preset,
  type VaultItem,
} from "@/lib/vault/types";

export type ExportActiveMode = "vault" | "favorites" | "blank";

type ExportScopeType =
  | "main-page"
  | "favorites"
  | "folder-category"
  | "library-folder"
  | "full-backup";

type ExportModeChoice = "current" | "full";

type ExportPlan = {
  scopeType: ExportScopeType;
  label: string;
  subtitle: string;
  folderPath?: string[];
  folderId?: string;
  datasets: Dataset[];
  cards: VaultItem[];
  libraryFolders: LibraryFolder[];
  presets: Preset[];
  presetFolders: Folder[];
  blobKeys: string[];
  includeAllIndexedDbBlobs: boolean;
  filename: string;
};

type EncodedBlobEntry = {
  mimeType: string;
  size: number;
  dataUrl: string;
};

function readLibraryFoldersSafe(): LibraryFolder[] {
  try {
    const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        id: typeof entry.id === "string" && entry.id ? entry.id : "",
        name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Untitled folder",
        parentId: typeof entry.parentId === "string" && entry.parentId ? entry.parentId : null,
        cardIds: Array.isArray(entry.cardIds)
          ? Array.from(new Set(entry.cardIds.filter((id): id is string => typeof id === "string")))
          : [],
        ...(typeof entry.thumbnailKey === "string" && entry.thumbnailKey
          ? { thumbnailKey: entry.thumbnailKey }
          : {}),
        createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
      }))
      .filter((folder) => Boolean(folder.id));
  } catch {
    return [];
  }
}

function collectSubtreeFolders(allFolders: LibraryFolder[], rootId: string): LibraryFolder[] {
  const byParent = new Map<string, LibraryFolder[]>();
  for (const folder of allFolders) {
    if (!folder.parentId) continue;
    const list = byParent.get(folder.parentId) ?? [];
    list.push(folder);
    byParent.set(folder.parentId, list);
  }
  const root = allFolders.find((folder) => folder.id === rootId);
  if (!root) return [];

  const result: LibraryFolder[] = [];
  const visited = new Set<string>();
  const queue: LibraryFolder[] = [root];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    result.push(current);
    const children = (byParent.get(current.id) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (!visited.has(child.id)) queue.push(child);
    }
  }
  return result;
}

function buildFolderPath(allFolders: LibraryFolder[], folderId: string): string[] {
  const byId = new Map(allFolders.map((folder) => [folder.id, folder]));
  const chain: string[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(folderId) ?? null;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.unshift(cursor.name);
    cursor = cursor.parentId ? (byId.get(cursor.parentId) ?? null) : null;
  }
  return chain;
}

function collectBlobKeysForContent(cards: VaultItem[], folders: LibraryFolder[]): string[] {
  const keys = new Set<string>();
  for (const card of cards) {
    for (const image of card.images) {
      if (image.cacheKey) keys.add(image.cacheKey);
      if (image.posterKey) keys.add(image.posterKey);
    }
  }
  for (const folder of folders) {
    if (folder.thumbnailKey) keys.add(folder.thumbnailKey);
  }
  return Array.from(keys);
}

function filterDatasetsByCardIds(datasets: Dataset[], cardIdSet: Set<string>): Dataset[] {
  const next: Dataset[] = [];
  for (const page of datasets) {
    const items = page.items.filter((item) => cardIdSet.has(item.id));
    if (items.length > 0) {
      next.push({
        id: page.id,
        name: page.name,
        importedAt: page.importedAt,
        items,
      });
    }
  }
  return next;
}

function slugifyName(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "export"
  );
}

function dateStamp(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not encode media blob."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read media blob."));
    reader.readAsDataURL(blob);
  });
}

function listAllBlobKeysReadOnly(): Promise<string[]> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve([]);
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => resolve([]);
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction(BLOB_STORE, "readonly");
        const keysReq = tx.objectStore(BLOB_STORE).getAllKeys();
        keysReq.onsuccess = () => {
          const keys = (keysReq.result ?? []).map((key) => String(key)).filter(Boolean);
          db.close();
          resolve(keys);
        };
        keysReq.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    };
  });
}

function buildExportPlan({
  modeChoice,
  activeMode,
  activeFolderId,
  datasets,
  libraryFolders,
  presets,
  presetFolders,
}: {
  modeChoice: ExportModeChoice;
  activeMode: ExportActiveMode;
  activeFolderId: string | null;
  datasets: Dataset[];
  libraryFolders: LibraryFolder[];
  presets: Preset[];
  presetFolders: Folder[];
}): ExportPlan {
  const stamp = dateStamp();
  const cardsAll = allCards(datasets);

  if (modeChoice === "full") {
    return {
      scopeType: "full-backup",
      label: "Full IndexedDB Backup",
      subtitle: "All Library cards, Folder Category, Presets, and every media blob.",
      datasets,
      cards: cardsAll,
      libraryFolders,
      presets,
      presetFolders,
      blobKeys: collectBlobKeysForContent(cardsAll, libraryFolders),
      includeAllIndexedDbBlobs: true,
      filename: `prompt-vault-full-backup-${stamp}.json`,
    };
  }

  if (activeMode === "favorites") {
    const favCards = cardsAll.filter((item) => Boolean(item.favorited));
    const favIds = new Set(favCards.map((item) => item.id));
    return {
      scopeType: "favorites",
      label: "Favorites",
      subtitle: "Every favorited card currently shown on the Favorites page.",
      datasets: filterDatasetsByCardIds(datasets, favIds),
      cards: favCards,
      libraryFolders: [],
      presets: [],
      presetFolders: [],
      blobKeys: collectBlobKeysForContent(favCards, []),
      includeAllIndexedDbBlobs: false,
      filename: `prompt-vault-favorites-${stamp}.json`,
    };
  }

  if (activeMode === "blank" && activeFolderId) {
    const subtree = collectSubtreeFolders(libraryFolders, activeFolderId);
    if (subtree.length > 0) {
      const folderPath = buildFolderPath(libraryFolders, activeFolderId);
      const cardIdSet = new Set<string>();
      for (const folder of subtree) {
        for (const cardId of folder.cardIds) cardIdSet.add(cardId);
      }
      const matchedCards = cardsAll.filter((item) => cardIdSet.has(item.id));
      const rootFolder = subtree[0];
      return {
        scopeType: "library-folder",
        label: rootFolder.name,
        subtitle:
          subtree.length > 1
            ? `Active folder, ${subtree.length - 1} nested subfolder${subtree.length - 1 === 1 ? "" : "s"}, and all cards inside.`
            : "Active folder, thumbnail, and all cards inside.",
        folderId: rootFolder.id,
        folderPath,
        datasets: filterDatasetsByCardIds(datasets, new Set(matchedCards.map((item) => item.id))),
        cards: matchedCards,
        libraryFolders: subtree,
        presets: [],
        presetFolders: [],
        blobKeys: collectBlobKeysForContent(matchedCards, subtree),
        includeAllIndexedDbBlobs: false,
        filename: `prompt-vault-folder-${slugifyName(rootFolder.name)}-${stamp}.json`,
      };
    }
  }

  if (activeMode === "blank") {
    const cardIdSet = new Set<string>();
    for (const folder of libraryFolders) {
      for (const cardId of folder.cardIds) cardIdSet.add(cardId);
    }
    const matchedCards = cardsAll.filter((item) => cardIdSet.has(item.id));
    return {
      scopeType: "folder-category",
      label: "Folder Category",
      subtitle: "All Page 2 folders, subfolders, thumbnails, and cards inside them.",
      datasets: filterDatasetsByCardIds(datasets, new Set(matchedCards.map((item) => item.id))),
      cards: matchedCards,
      libraryFolders,
      presets: [],
      presetFolders: [],
      blobKeys: collectBlobKeysForContent(matchedCards, libraryFolders),
      includeAllIndexedDbBlobs: false,
      filename: `prompt-vault-folder-category-${stamp}.json`,
    };
  }

  const folderedIds = new Set<string>();
  for (const folder of libraryFolders) {
    for (const cardId of folder.cardIds) folderedIds.add(cardId);
  }
  const mainCards = cardsAll.filter((item) => !folderedIds.has(item.id));
  const mainIdSet = new Set(mainCards.map((item) => item.id));
  return {
    scopeType: "main-page",
    label: "Main Page",
    subtitle: "All Library cards currently visible on Page 1.",
    datasets: filterDatasetsByCardIds(datasets, mainIdSet),
    cards: mainCards,
    libraryFolders: [],
    presets: [],
    presetFolders: [],
    blobKeys: collectBlobKeysForContent(mainCards, []),
    includeAllIndexedDbBlobs: false,
    filename: `prompt-vault-main-page-${stamp}.json`,
  };
}

export function LibraryExportDialog({
  activeMode,
  activeFolderId,
  onClose,
}: {
  activeMode: ExportActiveMode;
  activeFolderId: string | null;
  onClose: () => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const storePresets = useVault((s) => s.presets);
  const storeFolders = useVault((s) => s.folders);
  const toast = useVault((s) => s.toast);

  const [modeChoice, setModeChoice] = useState<ExportModeChoice>("current");
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<string>("");
  const [allIndexedDbBlobKeys, setAllIndexedDbBlobKeys] = useState<string[] | null>(null);
  const [dbPresets, setDbPresets] = useState<Preset[] | null>(null);
  const [dbPresetFolders, setDbPresetFolders] = useState<Folder[] | null>(null);

  const libraryFolders = useMemo(() => readLibraryFoldersSafe(), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !exporting) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [exporting, onClose]);

  useEffect(() => {
    if (modeChoice !== "full") return;
    let alive = true;
    void Promise.all([listAllBlobKeysReadOnly(), loadPresets().catch(() => storePresets), loadFolders().catch(() => storeFolders)]).then(
      ([keys, loadedPresets, loadedFolders]) => {
        if (!alive) return;
        setAllIndexedDbBlobKeys(keys);
        setDbPresets(loadedPresets.length > 0 ? loadedPresets : storePresets);
        setDbPresetFolders(loadedFolders.length > 0 ? loadedFolders : storeFolders);
      },
    );
    return () => {
      alive = false;
    };
  }, [modeChoice, storePresets, storeFolders]);

  const plan = useMemo(
    () =>
      buildExportPlan({
        modeChoice,
        activeMode,
        activeFolderId,
        datasets,
        libraryFolders,
        presets: modeChoice === "full" && dbPresets ? dbPresets : storePresets,
        presetFolders: modeChoice === "full" && dbPresetFolders ? dbPresetFolders : storeFolders,
      }),
    [modeChoice, activeMode, activeFolderId, datasets, libraryFolders, dbPresets, dbPresetFolders, storePresets, storeFolders],
  );

  const displayBlobCount =
    plan.includeAllIndexedDbBlobs && allIndexedDbBlobKeys
      ? Math.max(plan.blobKeys.length, allIndexedDbBlobKeys.length)
      : plan.blobKeys.length;

  const isEmpty =
    plan.cards.length === 0 &&
    plan.libraryFolders.length === 0 &&
    plan.presets.length === 0 &&
    plan.presetFolders.length === 0 &&
    displayBlobCount === 0;

  async function handleExport() {
    if (exporting || isEmpty) return;
    setExporting(true);
    setProgress("Preparing export…");

    try {
      const targetKeySet = new Set<string>(plan.blobKeys);
      if (plan.includeAllIndexedDbBlobs) {
        const storedKeys = allIndexedDbBlobKeys ?? (await listAllBlobKeysReadOnly());
        for (const key of storedKeys) targetKeySet.add(key);
      }

      const targetKeys = Array.from(targetKeySet).sort();
      const blobs: Record<string, EncodedBlobEntry> = {};
      let totalBlobBytes = 0;
      let missingBlobs = 0;

      for (let i = 0; i < targetKeys.length; i++) {
        const key = targetKeys[i];
        setProgress(`Reading media ${i + 1} / ${targetKeys.length}…`);
        const blob = await getBlob(key);
        if (!blob) {
          missingBlobs += 1;
          continue;
        }
        const dataUrl = await blobToDataUrl(blob);
        totalBlobBytes += blob.size;
        blobs[key] = {
          mimeType: blob.type || "application/octet-stream",
          size: blob.size,
          dataUrl,
        };
      }

      setProgress("Building JSON file…");

      const payload = {
        schema: "prompt-vault-export-v1",
        exportedAt: new Date().toISOString(),
        database: {
          name: DB_NAME,
          version: 1,
          stores: [BLOB_STORE, PRESET_STORE, FOLDER_STORE],
        },
        scope: {
          type: plan.scopeType,
          label: plan.label,
          ...(plan.folderId ? { folderId: plan.folderId } : {}),
          ...(plan.folderPath ? { folderPath: plan.folderPath } : {}),
        },
        summary: {
          cards: plan.cards.length,
          libraryFolders: plan.libraryFolders.length,
          presets: plan.presets.length,
          presetFolders: plan.presetFolders.length,
          blobs: Object.keys(blobs).length,
          totalBlobBytes,
          missingBlobs,
        },
        datasets: plan.datasets,
        libraryFolders: plan.libraryFolders,
        presets: plan.presets,
        presetFolders: plan.presetFolders,
        blobs,
      };

      downloadJson(payload, plan.filename);
      const sizeText = totalBlobBytes > 0 ? ` (${formatBytes(totalBlobBytes)} media)` : "";
      toast(`Exported "${plan.label}" JSON${sizeText}.`);
      onClose();
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : "Could not export JSON.", true);
      setExporting(false);
      setProgress("");
    }
  }

  const ScopeIcon =
    plan.scopeType === "favorites"
      ? Star
      : plan.scopeType === "library-folder" || plan.scopeType === "folder-category"
        ? FolderIcon
        : plan.scopeType === "full-backup"
          ? Database
          : Layers;

  const previewFolders = plan.libraryFolders.slice(0, 6);
  const extraFolderCount = Math.max(0, plan.libraryFolders.length - previewFolders.length);
  const previewCards = plan.cards.slice(0, 8);
  const extraCardCount = Math.max(0, plan.cards.length - previewCards.length);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-export-title"
      onClick={() => {
        if (!exporting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(86dvh,42rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.14] bg-[#222224] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#0a84ff]/15 text-[#409cff]">
              <Download className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 id="library-export-title" className="truncate text-[15px] font-semibold text-[#f5f5f7]">
                Export JSON
              </h2>
              <p className="text-[11.5px] text-[#8e8e93]">Matches {DB_NAME}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={exporting}
            aria-label="Close"
            onClick={onClose}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7] disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4">
          {/* Scope Selector */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#18181a] p-1">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setModeChoice("current")}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                modeChoice === "current"
                  ? "bg-[#0a84ff] text-white"
                  : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
              }`}
            >
              Current view
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setModeChoice("full")}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                modeChoice === "full"
                  ? "bg-[#0a84ff] text-white"
                  : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
              }`}
            >
              Full backup
            </button>
          </div>

          {/* Highlighted Active Contents Card */}
          <div className="rounded-2xl border border-[#0a84ff]/40 bg-[#0a84ff]/10 p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[#0a84ff]/20 text-[#70b8ff]">
                <ScopeIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
                  Ready to export
                </p>
                <p className="mt-0.5 truncate text-[15px] font-semibold text-[#f5f5f7]">{plan.label}</p>
                {plan.folderPath && plan.folderPath.length > 1 ? (
                  <p className="mt-0.5 truncate text-[11.5px] text-[#9ecbff]">{plan.folderPath.join(" / ")}</p>
                ) : null}
                <p className="mt-1 text-xs leading-relaxed text-[#b9d7f7]">{plan.subtitle}</p>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#0a84ff]/20 pt-3 sm:grid-cols-3">
              <StatChip label="Cards" value={plan.cards.length} />
              {plan.libraryFolders.length > 0 || modeChoice === "full" ? (
                <StatChip label="Folders" value={plan.libraryFolders.length} />
              ) : null}
              <StatChip label="Media blobs" value={displayBlobCount} />
              {modeChoice === "full" ? <StatChip label="Presets" value={plan.presets.length} /> : null}
              {modeChoice === "full" ? <StatChip label="Preset dirs" value={plan.presetFolders.length} /> : null}
            </div>
          </div>

          {/* Highlighted Preview of What's Included */}
          {previewFolders.length > 0 ? (
            <div>
              <p className="mb-1.5 px-0.5 text-[11px] font-medium uppercase tracking-[0.1em] text-[#8e8e93]">
                Included folders
              </p>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#19191b]">
                {previewFolders.map((folder) => (
                  <div key={folder.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-[#f5f5f7]">
                      <FolderIcon className="size-3.5 shrink-0 text-[#409cff]" />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-[#8e8e93]">
                      {folder.cardIds.length} card{folder.cardIds.length === 1 ? "" : "s"}
                    </span>
                  </div>
                ))}
                {extraFolderCount > 0 ? (
                  <p className="px-3 py-2 text-xs text-[#8e8e93]">+ {extraFolderCount} more folder{extraFolderCount === 1 ? "" : "s"}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {previewCards.length > 0 ? (
            <div>
              <p className="mb-1.5 px-0.5 text-[11px] font-medium uppercase tracking-[0.1em] text-[#8e8e93]">
                Included cards
              </p>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#19191b]">
                {previewCards.map((card) => (
                  <div key={card.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-[#f5f5f7]">
                      <Check className="size-3.5 shrink-0 text-[#30d158]" />
                      <span className="truncate">{card.name || "Untitled card"}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 tabular-nums text-[#8e8e93]">
                      {card.images.length > 0 ? (
                        <>
                          <ImageIcon className="size-3" />
                          <span>{card.images.length}</span>
                        </>
                      ) : (
                        <span>Text</span>
                      )}
                    </span>
                  </div>
                ))}
                {extraCardCount > 0 ? (
                  <p className="px-3 py-2 text-xs text-[#8e8e93]">+ {extraCardCount} more card{extraCardCount === 1 ? "" : "s"}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {isEmpty ? (
            <p className="rounded-xl border border-white/[0.08] bg-[#19191b] px-3.5 py-4 text-center text-xs text-[#98989f]">
              Nothing to export in this view yet.
            </p>
          ) : null}

          <p className="px-0.5 text-[11px] leading-relaxed text-[#8e8e93]">
            Output file: <span className="font-mono text-[#c7c7cc]">{plan.filename}</span>. Media blobs are embedded verbatim from IndexedDB with no data altered or deleted.
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] px-4 py-3">
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-white/[0.12] bg-[#2c2c2e] px-4 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#38383a] disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={exporting || isEmpty}
            onClick={() => void handleExport()}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-[#0a84ff] bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-45"
          >
            <Download className="size-4" />
            <span>{exporting ? progress || "Exporting…" : "Export JSON"}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function StatChip({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-black/25 px-2.5 py-1.5">
      <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#8abef5]">{label}</p>
      <p className="text-sm font-semibold tabular-nums text-[#f5f5f7]">{value}</p>
    </div>
  );
}
