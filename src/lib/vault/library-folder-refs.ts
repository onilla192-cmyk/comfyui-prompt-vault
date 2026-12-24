import { useEffect, useState } from "react";
import { LIBRARY_FOLDERS_KEY } from "./types";

export const LIBRARY_FOLDERS_UPDATED_EVENT = "library-folders-updated";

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
  } catch {
    // Ignore storage write errors safely without clearing existing data.
  }
}
