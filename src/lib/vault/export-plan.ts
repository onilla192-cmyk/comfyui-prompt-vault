import { getBlob } from "@/lib/vault/db";
import { allCards } from "@/lib/vault/store";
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
import type { VaultExportBlobEntry, VaultExportPayload } from "./backup-format";
import { normalizeLibraryFoldersList } from "./library-folder-refs";

export type ExportActiveMode = "vault" | "favorites" | "blank";

export type ExportScopeType =
  | "main-page"
  | "favorites"
  | "folder-category"
  | "library-folder"
  | "custom"
  | "full-backup";

export type ExportModeChoice = "current" | "custom" | "full";

export type CustomBackupSelection = {
  mainPage: boolean;
  favorites: boolean;
  libraryFolders: boolean;
  presets: boolean;
};

export type ExportPlan = {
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

export function readLibraryFoldersSafe(): LibraryFolder[] {
  try {
    const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return normalizeLibraryFoldersList([], { ensureSystem: true });
    return normalizeLibraryFoldersList(JSON.parse(raw) as unknown, { ensureSystem: true });
  } catch {
    return normalizeLibraryFoldersList([], { ensureSystem: true });
  }
}

export function getActiveScopeLabel(
  activeMode: ExportActiveMode,
  activeFolderId: string | null,
  libraryFolders: LibraryFolder[],
): string {
  if (activeMode === "favorites") return "Favorites";
  if (activeMode === "blank") {
    if (activeFolderId) {
      const folder = libraryFolders.find((entry) => entry.id === activeFolderId);
      if (folder) return folder.name;
    }
    return "Folder Category";
  }
  return "Main Page";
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
      .slice(0, 48) || "backup"
  );
}

export function exportDateStamp(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function formatExportBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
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

export function listAllBlobKeysReadOnly(): Promise<string[]> {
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

export function buildExportPlan({
  modeChoice,
  activeMode,
  activeFolderId,
  customSelection,
  onlyCardIds,
  datasets,
  libraryFolders,
  presets,
  presetFolders,
}: {
  modeChoice: ExportModeChoice;
  activeMode: ExportActiveMode;
  activeFolderId: string | null;
  customSelection?: CustomBackupSelection;
  onlyCardIds?: string[];
  datasets: Dataset[];
  libraryFolders: LibraryFolder[];
  presets: Preset[];
  presetFolders: Folder[];
}): ExportPlan {
  const stamp = exportDateStamp();
  const cardsAll = allCards(datasets);

  const folderedIds = new Set<string>();
  for (const folder of libraryFolders) {
    for (const cardId of folder.cardIds) folderedIds.add(cardId);
  }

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

  if (modeChoice === "custom") {
    const pick = customSelection ?? {
      mainPage: true,
      favorites: true,
      libraryFolders: true,
      presets: false,
    };
    const includedCardIds = new Set<string>();
    const includedFolders: LibraryFolder[] = [];
    const labelParts: string[] = [];

    if (pick.mainPage) {
      labelParts.push("Main Page");
      for (const card of cardsAll) {
        if (!folderedIds.has(card.id) && !card.favorited) {
          includedCardIds.add(card.id);
        }
      }
    }
    if (pick.favorites) {
      labelParts.push("Favorites");
      for (const card of cardsAll) {
        if (card.favorited) {
          includedCardIds.add(card.id);
        }
      }
    }
    if (pick.libraryFolders) {
      labelParts.push("Folders");
      for (const folder of libraryFolders) {
        includedFolders.push(folder);
        for (const cardId of folder.cardIds) {
          includedCardIds.add(cardId);
        }
      }
    }
    const includedPresets = pick.presets ? presets : [];
    const includedPresetFolders = pick.presets ? presetFolders : [];
    if (pick.presets) {
      labelParts.push("Presets");
    }

    const matchedCards = cardsAll.filter((item) => includedCardIds.has(item.id));
    const hasAll = pick.mainPage && pick.favorites && pick.libraryFolders && pick.presets;

    return {
      scopeType: hasAll ? "full-backup" : "custom",
      label: labelParts.length > 0 ? labelParts.join(" + ") : "No data selected",
      subtitle:
        labelParts.length > 0
          ? `Only the selected sections will be included${pick.presets ? "." : " (Presets excluded)."}`
          : "Select at least one section below to include in the backup.",
      datasets: filterDatasetsByCardIds(datasets, includedCardIds),
      cards: matchedCards,
      libraryFolders: includedFolders,
      presets: includedPresets,
      presetFolders: includedPresetFolders,
      blobKeys: collectBlobKeysForContent(matchedCards, includedFolders),
      includeAllIndexedDbBlobs: hasAll,
      filename:
        labelParts.length > 0
          ? `prompt-vault-${slugifyName(labelParts.join("-"))}-${stamp}.json`
          : `prompt-vault-custom-${stamp}.json`,
    };
  }

  if (activeMode === "favorites") {
    const favCards = cardsAll.filter((item) => Boolean(item.favorited));
    const favIds = new Set(favCards.map((item) => item.id));
    return {
      scopeType: "favorites",
      label: "Favorites",
      subtitle: "Every favorited card currently shown on the Favorites page (Presets excluded).",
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
      const allowedSet = onlyCardIds ? new Set(onlyCardIds) : null;
      const cardIdSet = new Set<string>();
      for (const folder of subtree) {
        for (const cardId of folder.cardIds) {
          if (!allowedSet || allowedSet.has(cardId)) cardIdSet.add(cardId);
        }
      }
      const scopedSubtree = allowedSet
        ? subtree.map((folder) => ({
            ...folder,
            cardIds: folder.cardIds.filter((cardId) => cardIdSet.has(cardId)),
          }))
        : subtree;
      const matchedCards = cardsAll.filter((item) => cardIdSet.has(item.id));
      const rootFolder = scopedSubtree[0];
      const isSubset = Boolean(allowedSet);
      return {
        scopeType: "library-folder",
        label: isSubset ? `${rootFolder.name} (Highlighted)` : rootFolder.name,
        subtitle: isSubset
          ? `Only the ${matchedCards.length} highlighted card${matchedCards.length === 1 ? "" : "s"} in this folder (other cards ignored).`
          : subtree.length > 1
            ? `Active folder, ${subtree.length - 1} nested subfolder${subtree.length - 1 === 1 ? "" : "s"}, and all cards inside (Presets excluded).`
            : "Active folder, thumbnail, and all cards inside (Presets excluded).",
        folderId: rootFolder.id,
        folderPath,
        datasets: filterDatasetsByCardIds(datasets, new Set(matchedCards.map((item) => item.id))),
        cards: matchedCards,
        libraryFolders: scopedSubtree,
        presets: [],
        presetFolders: [],
        blobKeys: collectBlobKeysForContent(matchedCards, scopedSubtree),
        includeAllIndexedDbBlobs: false,
        filename: isSubset
          ? `prompt-vault-folder-${slugifyName(rootFolder.name)}-highlighted-${stamp}.json`
          : `prompt-vault-folder-${slugifyName(rootFolder.name)}-${stamp}.json`,
      };
    }
  }

  if (activeMode === "blank") {
    const matchedCards = cardsAll.filter((item) => folderedIds.has(item.id));
    return {
      scopeType: "folder-category",
      label: "Folder Category",
      subtitle: "All Page 2 folders, subfolders, thumbnails, and cards inside them (Presets excluded).",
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

  const mainCards = cardsAll.filter((item) => !folderedIds.has(item.id) && !item.favorited);
  const mainIdSet = new Set(mainCards.map((item) => item.id));
  return {
    scopeType: "main-page",
    label: "Main Page",
    subtitle: "All Library cards currently visible on Page 1 (Presets excluded).",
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

export async function buildVaultExportPayload(
  plan: ExportPlan,
  options?: {
    allIndexedDbBlobKeys?: string[] | null;
    onProgress?: (text: string) => void;
  },
): Promise<{
  payload: VaultExportPayload;
  description: string;
  totalBlobBytes: number;
  blobCount: number;
}> {
  const onProgress = options?.onProgress;
  const targetKeySet = new Set<string>(plan.blobKeys);
  if (plan.includeAllIndexedDbBlobs) {
    const storedKeys = options?.allIndexedDbBlobKeys ?? (await listAllBlobKeysReadOnly());
    for (const key of storedKeys) targetKeySet.add(key);
  }

  const targetKeys = Array.from(targetKeySet).sort();
  const blobs: Record<string, VaultExportBlobEntry> = {};
  let totalBlobBytes = 0;
  let missingBlobs = 0;

  for (let i = 0; i < targetKeys.length; i++) {
    const key = targetKeys[i];
    onProgress?.(`Packing media ${i + 1} / ${targetKeys.length}…`);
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

  const blobCount = Object.keys(blobs).length;
  onProgress?.("Building JSON file…");

  const payload: VaultExportPayload = {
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
      blobs: blobCount,
      totalBlobBytes,
      missingBlobs,
    },
    datasets: plan.datasets,
    libraryFolders: plan.libraryFolders,
    presets: plan.presets,
    presetFolders: plan.presetFolders,
    blobs,
  };

  const parts: string[] = [];
  if (plan.cards.length > 0) parts.push(`${plan.cards.length} card${plan.cards.length === 1 ? "" : "s"}`);
  if (plan.libraryFolders.length > 0) parts.push(`${plan.libraryFolders.length} folder${plan.libraryFolders.length === 1 ? "" : "s"}`);
  if (blobCount > 0) parts.push(`${blobCount} media`);
  if (plan.presets.length > 0) parts.push(`${plan.presets.length} preset${plan.presets.length === 1 ? "" : "s"}`);
  const description = parts.length > 0 ? `${plan.label} · ${parts.join(", ")}` : plan.label;

  return { payload, description, totalBlobBytes, blobCount };
}
