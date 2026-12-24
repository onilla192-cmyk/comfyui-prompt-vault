import { normalizeLoras } from "./lora-models";
import {
  type Dataset,
  type Folder,
  type LibraryFolder,
  type Preset,
  type VaultItem,
} from "./types";

export type VaultExportBlobEntry = {
  mimeType: string;
  size: number;
  dataUrl: string;
};

export type VaultExportPayload = {
  schema: "prompt-vault-export-v1";
  exportedAt?: string;
  database?: {
    name?: string;
    version?: number;
    stores?: string[];
  };
  scope?: {
    type?: "main-page" | "favorites" | "folder-category" | "library-folder" | "custom" | "full-backup";
    label?: string;
    folderId?: string;
    folderPath?: string[];
  };
  summary?: {
    cards?: number;
    libraryFolders?: number;
    presets?: number;
    presetFolders?: number;
    blobs?: number;
    totalBlobBytes?: number;
    missingBlobs?: number;
  };
  datasets: Dataset[];
  libraryFolders: LibraryFolder[];
  presets: Preset[];
  presetFolders: Folder[];
  blobs: Record<string, VaultExportBlobEntry>;
};

export function isVaultExportPayload(value: unknown): value is VaultExportPayload {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.schema !== "prompt-vault-export-v1") return false;
  return Array.isArray(record.datasets) || Array.isArray(record.libraryFolders) || Array.isArray(record.presets);
}

export function normalizeVaultExportPayload(value: unknown): VaultExportPayload {
  if (!isVaultExportPayload(value)) {
    throw new Error("This file is not a valid Prompt Vault backup JSON.");
  }
  const raw = value as Record<string, unknown>;

  const datasets: Dataset[] = Array.isArray(raw.datasets)
    ? raw.datasets
        .filter((page): page is Record<string, unknown> => Boolean(page && typeof page === "object"))
        .map((page) => ({
          id: typeof page.id === "string" && page.id ? page.id : "handmade",
          name: typeof page.name === "string" && page.name.trim() ? page.name.trim() : "Imported cards",
          importedAt: typeof page.importedAt === "string" && page.importedAt ? page.importedAt : new Date().toISOString(),
          items: Array.isArray(page.items)
            ? page.items
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
                .map((item): VaultItem => {
                  const images = Array.isArray(item.images)
                    ? item.images
                        .filter((img): img is Record<string, unknown> => Boolean(img && typeof img === "object"))
                        .filter((img) => typeof img.cacheKey === "string" && img.cacheKey.length > 0)
                        .map((img) => ({
                          id: typeof img.id === "string" && img.id ? img.id : `ref-${Math.random().toString(36).slice(2, 10)}`,
                          cacheKey: String(img.cacheKey),
                          filename: typeof img.filename === "string" && img.filename ? img.filename : "media",
                          mimeType: typeof img.mimeType === "string" && img.mimeType ? img.mimeType : "image/png",
                          ...(typeof img.posterKey === "string" && img.posterKey ? { posterKey: img.posterKey } : {}),
                          ...(typeof img.sourceVideoKey === "string" && img.sourceVideoKey
                            ? { sourceVideoKey: img.sourceVideoKey }
                            : {}),
                          ...(typeof img.sourceVideoName === "string" && img.sourceVideoName
                            ? { sourceVideoName: img.sourceVideoName }
                            : {}),
                        }))
                    : [];
                  return {
                    id: typeof item.id === "string" && item.id ? item.id : "",
                    name: typeof item.name === "string" ? item.name : "Untitled card",
                    prompt: typeof item.prompt === "string" ? item.prompt : "",
                    ...(typeof item.hookedPrompts === "string" && item.hookedPrompts
                      ? { hookedPrompts: item.hookedPrompts }
                      : {}),
                    ...(Array.isArray(item.videoPrompts) &&
                    item.videoPrompts.some((v) => typeof v === "string" && v.trim().length > 0)
                      ? {
                          videoPrompts: [
                            typeof item.videoPrompts[0] === "string" ? item.videoPrompts[0] : "",
                            typeof item.videoPrompts[1] === "string" ? item.videoPrompts[1] : "",
                            typeof item.videoPrompts[2] === "string" ? item.videoPrompts[2] : "",
                          ],
                        }
                      : {}),
                    ...(Array.isArray(item.loras) && normalizeLoras(item.loras).length > 0
                      ? { loras: normalizeLoras(item.loras) }
                      : {}),
                    ...(item.favorited ? { favorited: true } : {}),
                    ...(item.fromPreset ? { fromPreset: true } : {}),
                    images,
                  };
                })
                .filter((item) => Boolean(item.id))
            : [],
        }))
    : [];

  const libraryFolders: LibraryFolder[] = Array.isArray(raw.libraryFolders)
    ? raw.libraryFolders
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
        .map((entry) => ({
          id: typeof entry.id === "string" && entry.id ? entry.id : "",
          name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Untitled folder",
          parentId: typeof entry.parentId === "string" && entry.parentId ? entry.parentId : null,
          cardIds: Array.isArray(entry.cardIds)
            ? Array.from(new Set(entry.cardIds.filter((id): id is string => typeof id === "string" && Boolean(id))))
            : [],
          ...(typeof entry.thumbnailKey === "string" && entry.thumbnailKey
            ? { thumbnailKey: entry.thumbnailKey }
            : {}),
          createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
        }))
        .filter((folder) => Boolean(folder.id))
    : [];

  const presets: Preset[] = Array.isArray(raw.presets)
    ? raw.presets.filter(
        (entry): entry is Preset =>
          Boolean(
            entry &&
              typeof entry === "object" &&
              typeof (entry as Preset).id === "string" &&
              typeof (entry as Preset).title === "string" &&
              typeof (entry as Preset).prompt === "string",
          ),
      )
    : [];

  const presetFolders: Folder[] = Array.isArray(raw.presetFolders)
    ? raw.presetFolders.filter(
        (entry): entry is Folder =>
          Boolean(
            entry &&
              typeof entry === "object" &&
              typeof (entry as Folder).id === "string" &&
              typeof (entry as Folder).name === "string",
          ),
      )
    : [];

  const blobs: Record<string, VaultExportBlobEntry> = {};
  if (raw.blobs && typeof raw.blobs === "object" && !Array.isArray(raw.blobs)) {
    for (const [key, entry] of Object.entries(raw.blobs as Record<string, unknown>)) {
      if (!key || !entry || typeof entry !== "object") continue;
      const blobRecord = entry as Record<string, unknown>;
      if (typeof blobRecord.dataUrl !== "string" || !blobRecord.dataUrl.startsWith("data:")) continue;
      blobs[key] = {
        mimeType:
          typeof blobRecord.mimeType === "string" && blobRecord.mimeType
            ? blobRecord.mimeType
            : "application/octet-stream",
        size: typeof blobRecord.size === "number" && Number.isFinite(blobRecord.size) ? blobRecord.size : 0,
        dataUrl: blobRecord.dataUrl,
      };
    }
  }

  return {
    schema: "prompt-vault-export-v1",
    ...(typeof raw.exportedAt === "string" ? { exportedAt: raw.exportedAt } : {}),
    ...(raw.database && typeof raw.database === "object" ? { database: raw.database as VaultExportPayload["database"] } : {}),
    ...(raw.scope && typeof raw.scope === "object" ? { scope: raw.scope as VaultExportPayload["scope"] } : {}),
    ...(raw.summary && typeof raw.summary === "object" ? { summary: raw.summary as VaultExportPayload["summary"] } : {}),
    datasets,
    libraryFolders,
    presets,
    presetFolders,
    blobs,
  };
}

export function summarizeVaultExportPayload(payload: VaultExportPayload) {
  const cards = payload.datasets.reduce((sum, page) => sum + page.items.length, 0);
  const totalBlobBytes = Object.values(payload.blobs).reduce((sum, entry) => sum + (entry.size || 0), 0);
  return {
    label: payload.scope?.label || "Prompt Vault Backup",
    scopeType: payload.scope?.type || "full-backup",
    exportedAt: payload.exportedAt || "",
    cards,
    libraryFolders: payload.libraryFolders.length,
    presets: payload.presets.length,
    presetFolders: payload.presetFolders.length,
    blobs: Object.keys(payload.blobs).length,
    totalBlobBytes,
  };
}
