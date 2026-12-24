import { clearCachedDriveAccessToken } from "@/lib/firebase";
import { getBlob, loadFolders, loadPresets } from "@/lib/vault/db";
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
} from "@/lib/vault/types";
import type { VaultExportBlobEntry, VaultExportPayload } from "./backup-format";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const BACKUP_APP_TAG = "prompt-vault";

export type DriveBackupFile = {
  id: string;
  name: string;
  size: number;
  modifiedTime: string;
  createdTime?: string;
  description?: string;
};

export class DriveAuthError extends Error {
  constructor(message = "Google Drive session expired. Please reconnect.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

function parseDriveError(status: number, bodyText: string): Error {
  if (status === 401) {
    clearCachedDriveAccessToken();
    return new DriveAuthError();
  }
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      return new Error(parsed.error.message);
    }
  } catch {
    // Ignore non-JSON error body
  }
  return new Error(`Google Drive request failed (${status}).`);
}

export async function listDriveBackups(accessToken: string): Promise<DriveBackupFile[]> {
  const q = encodeURIComponent(
    `trashed = false and appProperties has { key='app' and value='${BACKUP_APP_TAG}' }`,
  );
  const fields = encodeURIComponent("files(id,name,size,modifiedTime,createdTime,description)");
  const url = `${DRIVE_API_BASE}/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=30`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  const data = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      size?: string | number;
      modifiedTime?: string;
      createdTime?: string;
      description?: string;
    }>;
  };
  return (data.files ?? [])
    .filter((file): file is typeof file & { id: string; name: string } => Boolean(file.id && file.name))
    .map((file) => ({
      id: file.id,
      name: file.name,
      size: typeof file.size === "string" ? Number(file.size) || 0 : Number(file.size) || 0,
      modifiedTime: file.modifiedTime || file.createdTime || new Date().toISOString(),
      ...(file.createdTime ? { createdTime: file.createdTime } : {}),
      ...(file.description ? { description: file.description } : {}),
    }));
}

export async function uploadDriveBackup(
  accessToken: string,
  payload: VaultExportPayload,
  filename: string,
  options?: { existingFileId?: string; description?: string },
): Promise<DriveBackupFile> {
  const boundary = `prompt_vault_${Date.now().toString(36)}`;
  const metadata: Record<string, unknown> = {
    name: filename,
    mimeType: "application/json",
    appProperties: {
      app: BACKUP_APP_TAG,
      schema: "prompt-vault-export-v1",
    },
    ...(options?.description ? { description: options.description } : {}),
  };

  const jsonBody = JSON.stringify(payload);
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonBody}\r\n` +
    `--${boundary}--`;

  const isUpdate = Boolean(options?.existingFileId);
  const fields = encodeURIComponent("id,name,size,modifiedTime,createdTime,description");
  const url = isUpdate
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(options!.existingFileId!)}?uploadType=multipart&fields=${fields}`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${fields}`;

  const res = await fetch(url, {
    method: isUpdate ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  const file = (await res.json()) as {
    id: string;
    name: string;
    size?: string | number;
    modifiedTime?: string;
    createdTime?: string;
    description?: string;
  };
  return {
    id: file.id,
    name: file.name,
    size: typeof file.size === "string" ? Number(file.size) || 0 : Number(file.size) || 0,
    modifiedTime: file.modifiedTime || file.createdTime || new Date().toISOString(),
    ...(file.createdTime ? { createdTime: file.createdTime } : {}),
    ...(file.description ? { description: file.description } : {}),
  };
}

export async function downloadDriveBackup(accessToken: string, fileId: string): Promise<string> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw parseDriveError(res.status, await res.text());
  }
  return res.text();
}

export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 204) {
    throw parseDriveError(res.status, await res.text());
  }
}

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

export function buildDriveBackupFilename(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `prompt-vault-backup-${yyyy}-${mm}-${dd}-${hh}${min}.json`;
}

export async function buildFullIndexedDbExportPayload({
  datasets,
  storePresets,
  storeFolders,
  onProgress,
}: {
  datasets: Dataset[];
  storePresets: Preset[];
  storeFolders: Folder[];
  onProgress?: (text: string) => void;
}): Promise<{ payload: VaultExportPayload; description: string }> {
  onProgress?.("Scanning library & IndexedDB…");
  const libraryFolders = readLibraryFoldersSafe();
  const cards = allCards(datasets);
  const [loadedPresets, loadedFolders, allDbKeys] = await Promise.all([
    loadPresets().catch(() => storePresets),
    loadFolders().catch(() => storeFolders),
    listAllBlobKeysReadOnly(),
  ]);

  const presets = loadedPresets.length > 0 ? loadedPresets : storePresets;
  const presetFolders = loadedFolders.length > 0 ? loadedFolders : storeFolders;

  const keySet = new Set<string>(allDbKeys);
  for (const card of cards) {
    for (const image of card.images) {
      if (image.cacheKey) keySet.add(image.cacheKey);
      if (image.posterKey) keySet.add(image.posterKey);
    }
  }
  for (const folder of libraryFolders) {
    if (folder.thumbnailKey) keySet.add(folder.thumbnailKey);
  }

  const keys = Array.from(keySet).sort();
  const blobs: Record<string, VaultExportBlobEntry> = {};
  let totalBlobBytes = 0;
  let missingBlobs = 0;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    onProgress?.(`Packing media ${i + 1} / ${keys.length}…`);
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

  const payload: VaultExportPayload = {
    schema: "prompt-vault-export-v1",
    exportedAt: new Date().toISOString(),
    database: {
      name: DB_NAME,
      version: 1,
      stores: [BLOB_STORE, PRESET_STORE, FOLDER_STORE],
    },
    scope: {
      type: "full-backup",
      label: "Full IndexedDB Backup",
    },
    summary: {
      cards: cards.length,
      libraryFolders: libraryFolders.length,
      presets: presets.length,
      presetFolders: presetFolders.length,
      blobs: Object.keys(blobs).length,
      totalBlobBytes,
      missingBlobs,
    },
    datasets,
    libraryFolders,
    presets,
    presetFolders,
    blobs,
  };

  const description = `${cards.length} cards, ${libraryFolders.length} folders, ${Object.keys(blobs).length} media, ${presets.length} presets`;
  return { payload, description };
}
