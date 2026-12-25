import { useEffect, useState } from "react";
import { LIBRARY_FOLDERS_KEY, type LibraryFolder, type SystemFolderKind } from "./types";

export const LIBRARY_FOLDERS_UPDATED_EVENT = "library-folders-updated";
export const TRANSFER_HIGHLIGHTS_UPDATED_EVENT = "library-transfer-highlights-updated";
export const TRANSFER_HIGHLIGHT_IDS_KEY = "prompt-vault-transfer-highlights-v1";

export const SYSTEM_TRANSFER_FOLDER_ID = "sys-drive-transfer";
export const SYSTEM_TRANSFERRED_FOLDER_ID = "sys-transferred-to-drive";
export const SYSTEM_RESTORED_FOLDER_ID = "sys-restored";

export const SYSTEM_TRANSFER_FOLDER_NAME = "Transfer to Drive";
export const SYSTEM_TRANSFERRED_FOLDER_NAME = "Transferred to Drive";
export const SYSTEM_RESTORED_FOLDER_NAME = "Restored";

export function readTransferHighlightIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(TRANSFER_HIGHLIGHT_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === "string" && Boolean(id))));
  } catch {
    return [];
  }
}

export function setTransferHighlightIds(cardIds: string[]): void {
  if (typeof window === "undefined") return;
  try {
    const next = Array.from(
      new Set(cardIds.filter((id): id is string => typeof id === "string" && Boolean(id))),
    );
    localStorage.setItem(TRANSFER_HIGHLIGHT_IDS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(TRANSFER_HIGHLIGHTS_UPDATED_EVENT));
  } catch {
    // Ignore storage quota errors safely.
  }
}

export function pruneTransferHighlightIds(cardIdsToRemove: Set<string>): void {
  if (typeof window === "undefined" || cardIdsToRemove.size === 0) return;
  try {
    const current = readTransferHighlightIds();
    const filtered = current.filter((id) => !cardIdsToRemove.has(id));
    if (filtered.length !== current.length) {
      localStorage.setItem(TRANSFER_HIGHLIGHT_IDS_KEY, JSON.stringify(filtered));
      window.dispatchEvent(new CustomEvent(TRANSFER_HIGHLIGHTS_UPDATED_EVENT));
    }
  } catch {
    // Ignore storage quota errors safely.
  }
}

export function useTransferHighlightIds(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => new Set(readTransferHighlightIds()));

  useEffect(() => {
    const refresh = () => setIds(new Set(readTransferHighlightIds()));
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === TRANSFER_HIGHLIGHT_IDS_KEY) {
        refresh();
      }
    };
    window.addEventListener(TRANSFER_HIGHLIGHTS_UPDATED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TRANSFER_HIGHLIGHTS_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return ids;
}

export function getSystemFolderKind(
  folder: Pick<LibraryFolder, "id" | "system"> | null | undefined,
): SystemFolderKind | null {
  if (!folder) return null;
  if (folder.system === "drive-transfer" || folder.id === SYSTEM_TRANSFER_FOLDER_ID) {
    return "drive-transfer";
  }
  if (folder.system === "transferred-to-drive" || folder.id === SYSTEM_TRANSFERRED_FOLDER_ID) {
    return "transferred-to-drive";
  }
  if (folder.system === "restored" || folder.id === SYSTEM_RESTORED_FOLDER_ID) {
    return "restored";
  }
  return null;
}

export function isSystemLibraryFolder(
  folder: Pick<LibraryFolder, "id" | "system"> | null | undefined,
): boolean {
  return getSystemFolderKind(folder) !== null;
}

function buildSystemFolder(kind: SystemFolderKind, cardIds: string[] = [], createdAt = 0): LibraryFolder {
  if (kind === "drive-transfer") {
    return {
      id: SYSTEM_TRANSFER_FOLDER_ID,
      name: SYSTEM_TRANSFER_FOLDER_NAME,
      parentId: null,
      cardIds,
      system: "drive-transfer",
      createdAt,
    };
  }
  if (kind === "transferred-to-drive") {
    return {
      id: SYSTEM_TRANSFERRED_FOLDER_ID,
      name: SYSTEM_TRANSFERRED_FOLDER_NAME,
      parentId: null,
      cardIds,
      system: "transferred-to-drive",
      createdAt: createdAt || 1,
    };
  }
  return {
    id: SYSTEM_RESTORED_FOLDER_ID,
    name: SYSTEM_RESTORED_FOLDER_NAME,
    parentId: null,
    cardIds,
    system: "restored",
    createdAt: createdAt || 2,
  };
}

export function normalizeLibraryFoldersList(
  parsed: unknown,
  options?: { ensureSystem?: boolean; generateId?: () => string },
): LibraryFolder[] {
  const generateId = options?.generateId ?? (() => "");
  const items = Array.isArray(parsed) ? parsed : [];
  const userFolders: LibraryFolder[] = [];
  const transferCardIds = new Set<string>();
  const transferredCardIds = new Set<string>();
  const restoredCardIds = new Set<string>();
  let transferCreatedAt = 0;
  let transferredCreatedAt = 1;
  let restoredCreatedAt = 2;

  for (const entry of items) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const rawId = typeof record.id === "string" && record.id ? record.id : generateId();
    if (!rawId) continue;
    const cardIds = Array.isArray(record.cardIds)
      ? Array.from(new Set(record.cardIds.filter((id): id is string => typeof id === "string" && Boolean(id))))
      : [];
    const createdAt = typeof record.createdAt === "number" ? record.createdAt : Date.now();
    const systemKind = getSystemFolderKind({
      id: rawId,
      system:
        record.system === "drive-transfer" ||
        record.system === "transferred-to-drive" ||
        record.system === "restored"
          ? record.system
          : undefined,
    });

    if (systemKind === "drive-transfer") {
      for (const id of cardIds) transferCardIds.add(id);
      if (createdAt < transferCreatedAt || transferCreatedAt === 0) transferCreatedAt = createdAt;
      continue;
    }
    if (systemKind === "transferred-to-drive") {
      for (const id of cardIds) transferredCardIds.add(id);
      if (createdAt < transferredCreatedAt || transferredCreatedAt === 1) transferredCreatedAt = createdAt;
      continue;
    }
    if (systemKind === "restored") {
      for (const id of cardIds) restoredCardIds.add(id);
      if (createdAt < restoredCreatedAt || restoredCreatedAt === 2) restoredCreatedAt = createdAt;
      continue;
    }

    userFolders.push({
      id: rawId,
      name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : "Untitled folder",
      parentId: typeof record.parentId === "string" && record.parentId ? record.parentId : null,
      cardIds,
      ...(typeof record.thumbnailKey === "string" && record.thumbnailKey
        ? { thumbnailKey: record.thumbnailKey }
        : {}),
      createdAt,
    });
  }

  if (options?.ensureSystem === false) {
    const out: LibraryFolder[] = [];
    if (items.some((e) => e && typeof e === "object" && getSystemFolderKind(e as { id: string; system?: SystemFolderKind }) === "drive-transfer")) {
      out.push(buildSystemFolder("drive-transfer", Array.from(transferCardIds), transferCreatedAt));
    }
    if (items.some((e) => e && typeof e === "object" && getSystemFolderKind(e as { id: string; system?: SystemFolderKind }) === "transferred-to-drive")) {
      out.push(buildSystemFolder("transferred-to-drive", Array.from(transferredCardIds), transferredCreatedAt));
    }
    if (items.some((e) => e && typeof e === "object" && getSystemFolderKind(e as { id: string; system?: SystemFolderKind }) === "restored")) {
      out.push(buildSystemFolder("restored", Array.from(restoredCardIds), restoredCreatedAt));
    }
    return [...out, ...userFolders];
  }

  return [
    buildSystemFolder("drive-transfer", Array.from(transferCardIds), transferCreatedAt),
    buildSystemFolder("transferred-to-drive", Array.from(transferredCardIds), transferredCreatedAt),
    buildSystemFolder("restored", Array.from(restoredCardIds), restoredCreatedAt),
    ...userFolders,
  ];
}

export function readLibraryFoldersWithSystem(): LibraryFolder[] {
  if (typeof window === "undefined") {
    return [
      buildSystemFolder("drive-transfer"),
      buildSystemFolder("transferred-to-drive"),
      buildSystemFolder("restored"),
    ];
  }
  try {
    const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) {
      return [
        buildSystemFolder("drive-transfer"),
        buildSystemFolder("transferred-to-drive"),
        buildSystemFolder("restored"),
      ];
    }
    return normalizeLibraryFoldersList(JSON.parse(raw) as unknown, { ensureSystem: true });
  } catch {
    return [
      buildSystemFolder("drive-transfer"),
      buildSystemFolder("transferred-to-drive"),
      buildSystemFolder("restored"),
    ];
  }
}

export function migrateCardsFromTransferToTransferred(cardIds: string[]): number {
  if (typeof window === "undefined" || cardIds.length === 0) return 0;
  try {
    const moveIds = Array.from(new Set(cardIds.filter((id) => typeof id === "string" && Boolean(id))));
    if (moveIds.length === 0) return 0;
    const moveSet = new Set(moveIds);
    const current = readLibraryFoldersWithSystem();
    let movedCount = 0;

    const next = current.map((folder) => {
      const kind = getSystemFolderKind(folder);
      if (kind === "drive-transfer") {
        const remaining = folder.cardIds.filter((id) => {
          if (moveSet.has(id)) {
            movedCount += 1;
            return false;
          }
          return true;
        });
        return { ...folder, cardIds: remaining };
      }
      if (kind === "transferred-to-drive") {
        return {
          ...folder,
          cardIds: Array.from(new Set([...folder.cardIds, ...moveIds])),
        };
      }
      return folder;
    });

    if (movedCount > 0) {
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(next));
      pruneTransferHighlightIds(moveSet);
      window.dispatchEvent(new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, { detail: {} }));
    }
    return movedCount;
  } catch {
    return 0;
  }
}

export function readLibraryFolderCardIds(): Set<string> {
  const ids = new Set<string>();
  if (typeof window === "undefined") return ids;
  try {
    const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return ids;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return ids;
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const cardIds = (entry as { cardIds?: unknown }).cardIds;
      if (!Array.isArray(cardIds)) continue;
      for (const id of cardIds) {
        if (typeof id === "string" && id) ids.add(id);
      }
    }
  } catch {
    // Ignore storage read errors safely without clearing existing data.
  }
  return ids;
}

export function useLibraryFolderCardIds(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => readLibraryFolderCardIds());

  useEffect(() => {
    const refresh = () => setIds(readLibraryFolderCardIds());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === LIBRARY_FOLDERS_KEY) {
        refresh();
      }
    };
    window.addEventListener(LIBRARY_FOLDERS_UPDATED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(LIBRARY_FOLDERS_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return ids;
}

export function pruneCardIdsFromLibraryFolders(cardIds: Set<string>): void {
  if (typeof window === "undefined" || cardIds.size === 0) return;
  try {
    const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    let changed = false;
    const next = parsed.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const record = entry as Record<string, unknown>;
      if (!Array.isArray(record.cardIds)) return entry;
      const filtered = record.cardIds.filter((id) => !(typeof id === "string" && cardIds.has(id)));
      if (filtered.length !== record.cardIds.length) {
        changed = true;
        return { ...record, cardIds: filtered };
      }
      return entry;
    });
    if (changed) {
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, { detail: {} }));
    }
    pruneTransferHighlightIds(cardIds);
  } catch {
    // Ignore storage write errors safely without clearing existing data.
  }
}
