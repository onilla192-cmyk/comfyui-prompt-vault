import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { OperationType, db, ensureAuthTokenReady, handleFirestoreError, safeAvatarUrl } from "../firebase";
import { decodeDataUrl, getBlob, isVideoMime, putBlob } from "./db";
import type { Dataset, Folder, MediaRef, Preset, PresetTag, Thumbnail, VaultItem } from "./types";

const MAX_STRING_PROMPT = 200_000;
const MAX_MEDIA_DATA_URL = 750_000;
const MAX_TAGS = 25;
const MAX_MEDIA_REFS = 10;
const QUERY_LIMIT = 500;

export type CloudUser = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
};

export type CloudSnapshot = {
  datasets: Dataset[];
  presets: Preset[];
  folders: Folder[];
};

export type ArchivedIds = {
  datasets: Set<string>;
  cards: Set<string>;
  presets: Set<string>;
  folders: Set<string>;
};

export type LoadedCloudState = {
  hasSyncedData: boolean;
  recoveredFromCollections?: boolean;
  fromOfflineMirror?: boolean;
  offlineReason?: "quota" | "offline";
  lastSyncedAt: number | null;
  datasets: Dataset[];
  presets: Preset[];
  folders: Folder[];
};

export type SyncProgress = {
  phase: "loading" | "syncing" | "deleting";
  completed: number;
  total: number;
  label: string;
};

export type CloudSyncCache = {
  ready: boolean;
  uid: string | null;
  datasets: Map<string, string>;
  cards: Map<string, string>;
  presets: Map<string, string>;
  folders: Map<string, string>;
  existingDatasets: Set<string>;
  existingCards: Set<string>;
  existingPresets: Set<string>;
  existingFolders: Set<string>;
  existingMedia: Set<string>;
  mediaByRefKey: Map<string, string>;
  presetMediaById: Map<string, { mediaId?: string; posterMediaId?: string }>;
};

export function createCloudSyncCache(uid: string | null = null): CloudSyncCache {
  return {
    ready: false,
    uid,
    datasets: new Map(),
    cards: new Map(),
    presets: new Map(),
    folders: new Map(),
    existingDatasets: new Set(),
    existingCards: new Set(),
    existingPresets: new Set(),
    existingFolders: new Set(),
    existingMedia: new Set(),
    mediaByRefKey: new Map(),
    presetMediaById: new Map(),
  };
}

export type SyncOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: SyncProgress) => void;
  cache?: CloudSyncCache;
  lastSyncedAt?: number | null;
};

export class SyncCancelledError extends Error {
  constructor() {
    super("Sync cancelled.");
    this.name = "SyncCancelledError";
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new SyncCancelledError();
}

function shortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function toSafeDocId(raw: string, prefix = "id"): string {
  const trimmed = (raw || "").trim();
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return trimmed;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const suffix = shortHash(trimmed || prefix);
  const head = (cleaned || prefix).slice(0, 110);
  return `${head}-${suffix}`.slice(0, 128);
}

function clampString(value: unknown, maxLen: number): string {
  const text = typeof value === "string" ? value : "";
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read media."));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read media."));
    reader.readAsDataURL(blob);
  });
}

async function compressImageDataUrl(input: Blob | string, maxBytes = 700_000): Promise<{
  dataUrl: string;
  mimeType: string;
  width?: number;
  height?: number;
} | null> {
  try {
    const blob = typeof input === "string" ? decodeDataUrl(input) : input;
    if (!blob.type.startsWith("image/")) return null;
    const rawDataUrl = typeof input === "string" ? input : await blobToDataUrl(blob);
    if (rawDataUrl.length <= maxBytes) {
      return { dataUrl: rawDataUrl, mimeType: blob.type || "image/png" };
    }
    const bitmap = await createImageBitmap(blob);
    try {
      const steps: Array<{ maxDim: number; quality: number }> = [
        { maxDim: 1200, quality: 0.78 },
        { maxDim: 960, quality: 0.7 },
        { maxDim: 720, quality: 0.6 },
        { maxDim: 512, quality: 0.5 },
      ];
      for (const step of steps) {
        const scale = Math.min(1, step.maxDim / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0, width, height);
        const compressed = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((val) => resolve(val), "image/webp", step.quality),
        );
        if (!compressed) continue;
        const dataUrl = await blobToDataUrl(compressed);
        if (dataUrl.length <= maxBytes) {
          return { dataUrl, mimeType: compressed.type || "image/webp", width, height };
        }
      }
      return null;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

function toTimestampMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  if (value && typeof value === "object" && "toMillis" in value && typeof (value as { toMillis: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

function sanitizeTags(tags: PresetTag[] | undefined): PresetTag[] {
  if (!Array.isArray(tags)) return [];
  return tags.slice(0, MAX_TAGS).map((tag) => ({
    id: clampString(tag.id, 128) || toSafeDocId(tag.name || "tag", "tag"),
    name: clampString(tag.name, 120),
    info: clampString(tag.info, 2000),
  }));
}

function quickStringSig(value: string): string {
  const len = value.length;
  if (len <= 160) return `${len}:${value}`;
  let hash = 2166136261 ^ len;
  const step = Math.max(1, Math.floor(len / 32));
  for (let i = 0; i < len; i += step) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${len}:${(hash >>> 0).toString(36)}:${value.slice(0, 32)}:${value.slice(-24)}`;
}

function datasetFingerprint(page: Dataset): string {
  return JSON.stringify([
    clampString(page.name, 200) || "Dataset",
    clampString(page.importedAt, 64) || "",
  ]);
}

function cardFingerprint(datasetId: string, item: VaultItem): string {
  return JSON.stringify([
    datasetId,
    clampString(item.name, 300) || "Untitled card",
    clampString(item.prompt, MAX_STRING_PROMPT),
    clampString(item.hookedPrompts ?? "", MAX_STRING_PROMPT),
    !!item.favorited,
    !!item.fromPreset,
    item.images.slice(0, MAX_MEDIA_REFS).map((media) => [
      clampString(media.id, 128),
      clampString(media.cacheKey, 200),
      clampString(media.posterKey ?? "", 200),
      clampString(media.filename, 260) || "image",
      clampString(media.mimeType, 100) || "image/png",
    ]),
  ]);
}

function folderFingerprint(folder: Folder): string {
  return JSON.stringify([
    clampString(folder.name, 200) || "Folder",
    typeof folder.createdAt === "number" ? folder.createdAt : 0,
    folder.parentId ? toSafeDocId(folder.parentId, "folder") : "",
  ]);
}

function presetFingerprint(preset: Preset): string {
  const thumb = preset.thumbnail;
  return JSON.stringify([
    clampString(preset.title, 300) || "Untitled preset",
    clampString(preset.prompt, MAX_STRING_PROMPT),
    typeof preset.createdAt === "number" ? preset.createdAt : 0,
    preset.folderId ? toSafeDocId(preset.folderId, "folder") : "",
    !!preset.starred,
    sanitizeTags(preset.tags).map((tag) => [tag.id, tag.name, tag.info]),
    thumb
      ? [
          clampString(thumb.type, 100) || "image/webp",
          typeof thumb.size === "number" ? thumb.size : 0,
          typeof thumb.width === "number" ? thumb.width : 0,
          typeof thumb.height === "number" ? thumb.height : 0,
          quickStringSig(thumb.dataUrl || ""),
          thumb.posterDataUrl ? quickStringSig(thumb.posterDataUrl) : "",
        ]
      : null,
  ]);
}

export function isQuotaExceededError(error: unknown): boolean {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const lower = raw.toLowerCase();
  return (
    lower.includes("resource-exhausted") ||
    lower.includes("quota exceeded") ||
    lower.includes("quota-exceeded") ||
    lower.includes("too many requests")
  );
}

function isOfflineLikeError(error: unknown): boolean {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const lower = raw.toLowerCase();
  return (
    lower.includes("offline") ||
    lower.includes("unavailable") ||
    lower.includes("failed to get document because the client is offline") ||
    lower.includes("network")
  );
}

type CloudMirrorRecord = {
  active: boolean;
  savedAt: number;
  lastSyncedAt: number | null;
  datasets: Dataset[];
  presets: Preset[];
  folders: Folder[];
};

function mirrorBlobKey(safeUid: string): string {
  return `cloud-mirror-${safeUid}`;
}

export async function saveCloudMirror(
  uid: string,
  snapshot: CloudSnapshot,
  lastSyncedAt: number | null,
  active = true,
): Promise<void> {
  const safeUid = toSafeDocId(uid, "user");
  const record: CloudMirrorRecord = {
    active,
    savedAt: Date.now(),
    lastSyncedAt,
    datasets: snapshot.datasets,
    presets: snapshot.presets,
    folders: snapshot.folders,
  };
  try {
    const blob = new Blob([JSON.stringify(record)], { type: "application/json" });
    await putBlob(mirrorBlobKey(safeUid), blob);
  } catch {
    // Non-fatal: mirror caching should never break active app flow
  }
}

export async function loadCloudMirror(uid: string): Promise<{
  lastSyncedAt: number | null;
  datasets: Dataset[];
  presets: Preset[];
  folders: Folder[];
} | null> {
  const safeUid = toSafeDocId(uid, "user");
  try {
    const blob = await getBlob(mirrorBlobKey(safeUid));
    if (!blob) return null;
    const text = await blob.text();
    const parsed = JSON.parse(text) as Partial<CloudMirrorRecord>;
    if (!parsed || parsed.active === false) return null;
    if (!Array.isArray(parsed.datasets) || !Array.isArray(parsed.presets) || !Array.isArray(parsed.folders)) {
      return null;
    }
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === "number" ? parsed.lastSyncedAt : null,
      datasets: parsed.datasets,
      presets: parsed.presets,
      folders: parsed.folders,
    };
  } catch {
    return null;
  }
}

async function getDocServerFirst(path: string, ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch (error) {
    if (isQuotaExceededError(error)) {
      throw error;
    }
    if (isOfflineLikeError(error)) {
      return await getDoc(ref);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function listUserCollectionDocs(
  uid: string,
  subcollection: "datasets" | "cards" | "presets" | "folders" | "media",
  preferServer = false,
): Promise<Map<string, Record<string, unknown>>> {
  const path = `users/${uid}/${subcollection}`;
  const q = query(collection(db, "users", uid, subcollection), where("ownerId", "==", uid), limit(QUERY_LIMIT));
  try {
    const snap = preferServer
      ? await getDocsFromServer(q).catch(async (error) => {
          if (isQuotaExceededError(error)) throw error;
          if (isOfflineLikeError(error)) return await getDocs(q);
          throw error;
        })
      : await getDocs(q);
    const map = new Map<string, Record<string, unknown>>();
    for (const d of snap.docs) {
      map.set(d.id, d.data() as Record<string, unknown>);
    }
    return map;
  } catch (error) {
    if (isQuotaExceededError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertAccountProfile(user: CloudUser, hasSyncedData: boolean): Promise<void> {
  const uid = toSafeDocId(user.uid, "user");
  const profilePath = `users/${uid}/profile/account`;
  const profileRef = doc(db, "users", uid, "profile", "account");
  let profileExists = false;
  try {
    profileExists = (await getDoc(profileRef)).exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
  const profilePayload = {
    email: clampString(user.email, 320),
    displayName: clampString(user.displayName, 200),
    photoURL: safeAvatarUrl(user.photoURL).slice(0, 1024),
    hasSyncedData,
    updatedAt: serverTimestamp(),
    lastSyncedAt: serverTimestamp(),
  };
  try {
    if (profileExists) {
      await updateDoc(profileRef, profilePayload);
    } else {
      await setDoc(profileRef, {
        uid,
        ...profilePayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, profileExists ? OperationType.UPDATE : OperationType.CREATE, profilePath);
  }
}

/**
 * Loads all private cloud data belonging strictly to `uid`.
 * Never touches or deletes default localStorage or default IndexedDB records.
 */
export async function loadUserCloudState(
  uid: string,
  options?: SyncOptions,
): Promise<LoadedCloudState> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  throwIfAborted(signal);

  const safeUid = toSafeDocId(uid, "user");
  const profilePath = `users/${safeUid}/profile/account`;
  onProgress?.({ phase: "loading", completed: 0, total: 1, label: "Checking cloud account…" });

  await ensureAuthTokenReady();
  throwIfAborted(signal);

  const cache = options?.cache && options.cache.uid === safeUid ? options.cache : null;
  const resetCache = () => {
    if (!cache) return;
    cache.ready = false;
    cache.datasets.clear();
    cache.cards.clear();
    cache.presets.clear();
    cache.folders.clear();
    cache.existingDatasets.clear();
    cache.existingCards.clear();
    cache.existingPresets.clear();
    cache.existingFolders.clear();
    cache.existingMedia.clear();
    cache.mediaByRefKey.clear();
    cache.presetMediaById.clear();
  };

  const tryFirestoreCacheFallback = async (reason: "quota" | "offline"): Promise<LoadedCloudState | null> => {
    try {
      const readCached = async (subcollection: "datasets" | "cards" | "presets" | "folders") => {
        const q = query(collection(db, "users", safeUid, subcollection), where("ownerId", "==", safeUid), limit(QUERY_LIMIT));
        const snap = await getDocsFromCache(q);
        const map = new Map<string, Record<string, unknown>>();
        for (const d of snap.docs) map.set(d.id, d.data() as Record<string, unknown>);
        return map;
      };
      const [cDatasetMap, cCardMap, cPresetMap, cFolderMap] = await Promise.all([
        readCached("datasets"),
        readCached("cards"),
        readCached("presets"),
        readCached("folders"),
      ]);
      const hasAny =
        Array.from(cCardMap.values()).some((d) => d.deleted !== true) ||
        Array.from(cPresetMap.values()).some((d) => d.deleted !== true) ||
        Array.from(cFolderMap.values()).some((d) => d.deleted !== true);
      if (!hasAny) return null;

      const cDatasetsById = new Map<string, Dataset>();
      for (const [id, raw] of cDatasetMap.entries()) {
        if (raw.deleted === true) continue;
        cDatasetsById.set(id, {
          id,
          name: clampString(raw.name, 200) || "Dataset",
          importedAt: clampString(raw.importedAt, 64) || new Date().toISOString(),
          items: [],
        });
      }
      for (const [cardId, raw] of cCardMap.entries()) {
        if (raw.deleted === true) continue;
        const datasetId = clampString(raw.datasetId, 128) || "handmade";
        let page = cDatasetsById.get(datasetId);
        if (!page) {
          page = {
            id: datasetId,
            name: datasetId === "handmade" ? "Handmade cards" : "Synced cards",
            importedAt: new Date().toISOString(),
            items: [],
          };
          cDatasetsById.set(datasetId, page);
        }
        const rawRefs = Array.isArray(raw.mediaRefs) ? (raw.mediaRefs as Array<Record<string, unknown>>) : [];
        const images: MediaRef[] = [];
        for (const ref of rawRefs.slice(0, MAX_MEDIA_REFS)) {
          if (!ref || typeof ref !== "object") continue;
          const mediaId = typeof ref.mediaId === "string" ? ref.mediaId : "";
          const posterMediaId = typeof ref.posterMediaId === "string" ? ref.posterMediaId : "";
          const origCacheKey = clampString(ref.cacheKey, 200);
          const origPosterKey = typeof ref.posterKey === "string" ? clampString(ref.posterKey, 200) : "";
          const candidateKey = mediaId ? `cloud-${safeUid}-${mediaId}` : origCacheKey;
          const hasBlob = candidateKey ? !!(await getBlob(candidateKey).catch(() => null)) : false;
          const resolvedCacheKey = hasBlob ? candidateKey : origCacheKey || `missing-${cardId}`;
          const candidatePosterKey = posterMediaId ? `cloud-${safeUid}-${posterMediaId}` : origPosterKey;
          const hasPosterBlob = candidatePosterKey ? !!(await getBlob(candidatePosterKey).catch(() => null)) : false;
          const resolvedPosterKey = hasPosterBlob ? candidatePosterKey : origPosterKey;
          images.push({
            id: clampString(ref.id, 128) || toSafeDocId(`ref-${cardId}`, "ref"),
            cacheKey: resolvedCacheKey,
            filename: clampString(ref.filename, 260) || "image",
            mimeType: clampString(ref.mimeType, 100) || "image/png",
            ...(resolvedPosterKey ? { posterKey: resolvedPosterKey } : {}),
          });
        }
        page.items.push({
          id: cardId,
          name: clampString(raw.name, 300) || "Untitled card",
          prompt: clampString(raw.prompt, MAX_STRING_PROMPT),
          ...(typeof raw.hookedPrompts === "string" && raw.hookedPrompts
            ? { hookedPrompts: clampString(raw.hookedPrompts, MAX_STRING_PROMPT) }
            : {}),
          ...(raw.favorited === true ? { favorited: true } : {}),
          ...(raw.fromPreset === true ? { fromPreset: true } : {}),
          images,
        });
      }
      const cDatasets = Array.from(cDatasetsById.values()).filter((page) => page.items.length > 0);
      const cPresets: Preset[] = [];
      for (const [presetId, raw] of cPresetMap.entries()) {
        if (raw.deleted === true) continue;
        cPresets.push({
          id: presetId,
          title: clampString(raw.title, 300) || "Untitled preset",
          prompt: clampString(raw.prompt, MAX_STRING_PROMPT),
          createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
          ...(typeof raw.folderId === "string" && raw.folderId ? { folderId: raw.folderId } : {}),
          ...(raw.starred === true ? { starred: true } : {}),
          tags: sanitizeTags(Array.isArray(raw.tags) ? (raw.tags as PresetTag[]) : []),
        });
      }
      const cFolders: Folder[] = [];
      for (const [folderId, raw] of cFolderMap.entries()) {
        if (raw.deleted === true) continue;
        cFolders.push({
          id: folderId,
          name: clampString(raw.name, 200) || "Folder",
          createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
          ...(typeof raw.parentId === "string" && raw.parentId ? { parentId: raw.parentId } : {}),
        });
      }
      resetCache();
      await saveCloudMirror(safeUid, { datasets: cDatasets, presets: cPresets, folders: cFolders }, null, true);
      return {
        hasSyncedData: true,
        fromOfflineMirror: true,
        offlineReason: reason,
        lastSyncedAt: null,
        datasets: cDatasets,
        presets: cPresets,
        folders: cFolders,
      };
    } catch {
      return null;
    }
  };

  const tryMirrorFallback = async (reason: "quota" | "offline"): Promise<LoadedCloudState | null> => {
    const mirror = await loadCloudMirror(safeUid);
    if (mirror) {
      resetCache();
      return {
        hasSyncedData: true,
        fromOfflineMirror: true,
        offlineReason: reason,
        lastSyncedAt: mirror.lastSyncedAt,
        datasets: mirror.datasets,
        presets: mirror.presets,
        folders: mirror.folders,
      };
    }
    return await tryFirestoreCacheFallback(reason);
  };

  let profileData: Record<string, unknown> | null = null;
  try {
    const snap = await getDocServerFirst(profilePath, doc(db, "users", safeUid, "profile", "account"));
    profileData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      const fallback = await tryMirrorFallback("quota");
      if (fallback) return fallback;
      throw error;
    }
    if (isOfflineLikeError(error)) {
      const fallback = await tryMirrorFallback("offline");
      if (fallback) return fallback;
    }
    if (error instanceof Error && error.message.startsWith("{")) throw error;
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
  throwIfAborted(signal);

  resetCache();

  // Always check lightweight text collections first; fetch only missing media docs
  // so refreshes don't burn thousands of read units re-downloading cached images.
  onProgress?.({ phase: "loading", completed: 0, total: 1, label: "Reading synced collections…" });
  let datasetMap: Map<string, Record<string, unknown>>;
  let cardMap: Map<string, Record<string, unknown>>;
  let presetMap: Map<string, Record<string, unknown>>;
  let folderMap: Map<string, Record<string, unknown>>;
  try {
    [datasetMap, cardMap, presetMap, folderMap] = await Promise.all([
      listUserCollectionDocs(safeUid, "datasets", true),
      listUserCollectionDocs(safeUid, "cards", true),
      listUserCollectionDocs(safeUid, "presets", true),
      listUserCollectionDocs(safeUid, "folders", true),
    ]);
  } catch (error) {
    if (isQuotaExceededError(error)) {
      const fallback = await tryMirrorFallback("quota");
      if (fallback) return fallback;
      throw error;
    }
    if (isOfflineLikeError(error)) {
      const fallback = await tryMirrorFallback("offline");
      if (fallback) return fallback;
    }
    throw error;
  }
  throwIfAborted(signal);

  if (cache) {
    for (const id of datasetMap.keys()) cache.existingDatasets.add(id);
    for (const id of cardMap.keys()) cache.existingCards.add(id);
    for (const id of presetMap.keys()) cache.existingPresets.add(id);
    for (const id of folderMap.keys()) cache.existingFolders.add(id);
  }

  const hasLiveDocs =
    Array.from(cardMap.values()).some((d) => d.deleted !== true) ||
    Array.from(presetMap.values()).some((d) => d.deleted !== true) ||
    Array.from(folderMap.values()).some((d) => d.deleted !== true) ||
    Array.from(datasetMap.values()).some((d) => d.deleted !== true);

  const profileFlag = !!profileData?.hasSyncedData;
  if (!profileFlag && !hasLiveDocs) {
    if (cache) cache.ready = true;
    return {
      hasSyncedData: false,
      lastSyncedAt: null,
      datasets: [],
      presets: [],
      folders: [],
    };
  }

  // Load account-scoped mirror so already-cached preset thumbnails skip Firestore media downloads
  const existingMirror = await loadCloudMirror(safeUid);
  const mirroredPresetThumb = new Map<string, Thumbnail>();
  if (existingMirror) {
    for (const preset of existingMirror.presets) {
      if (preset.thumbnail?.dataUrl || preset.thumbnail?.posterDataUrl) {
        mirroredPresetThumb.set(preset.id, preset.thumbnail);
      }
    }
  }

  // Identify only the media IDs we don't already have cached locally
  const referencedMediaIds = new Set<string>();
  const missingMediaIds = new Set<string>();
  for (const raw of cardMap.values()) {
    if (raw.deleted === true) continue;
    const rawRefs = Array.isArray(raw.mediaRefs) ? (raw.mediaRefs as Array<Record<string, unknown>>) : [];
    for (const ref of rawRefs.slice(0, MAX_MEDIA_REFS)) {
      if (!ref || typeof ref !== "object") continue;
      for (const field of ["mediaId", "posterMediaId"] as const) {
        const mediaId = typeof ref[field] === "string" ? ref[field] : "";
        if (!mediaId) continue;
        referencedMediaIds.add(mediaId);
      }
    }
  }
  for (const [presetId, raw] of presetMap.entries()) {
    if (raw.deleted === true) continue;
    const meta = raw.thumbnailMeta && typeof raw.thumbnailMeta === "object"
      ? (raw.thumbnailMeta as Record<string, unknown>)
      : null;
    if (!meta) continue;
    const hasMirroredThumb = mirroredPresetThumb.has(presetId);
    for (const field of ["mediaId", "posterMediaId"] as const) {
      const mediaId = typeof meta[field] === "string" ? meta[field] : "";
      if (!mediaId) continue;
      referencedMediaIds.add(mediaId);
      if (!hasMirroredThumb) missingMediaIds.add(mediaId);
    }
  }

  const localMediaKeyMap = new Map<string, string>();
  const mediaMap = new Map<string, Record<string, unknown>>();
  for (const mediaId of referencedMediaIds) {
    const scopedKey = `cloud-${safeUid}-${mediaId}`;
    const existingBlob = await getBlob(scopedKey).catch(() => null);
    if (existingBlob) {
      localMediaKeyMap.set(mediaId, scopedKey);
      if (cache) cache.existingMedia.add(mediaId);
    } else {
      missingMediaIds.add(mediaId);
    }
  }

  if (missingMediaIds.size > 0) {
    onProgress?.({
      phase: "loading",
      completed: 0,
      total: missingMediaIds.size,
      label: `Downloading ${missingMediaIds.size} new image${missingMediaIds.size === 1 ? "" : "s"}…`,
    });
    let downloaded = 0;
    for (const mediaId of missingMediaIds) {
      throwIfAborted(signal);
      const mediaPath = `users/${safeUid}/media/${mediaId}`;
      try {
        const snap = await getDocServerFirst(mediaPath, doc(db, "users", safeUid, "media", mediaId));
        if (snap.exists()) {
          const data = snap.data() as Record<string, unknown>;
          mediaMap.set(mediaId, data);
          if (cache) cache.existingMedia.add(mediaId);
          const dataUrl = typeof data.dataUrl === "string" ? data.dataUrl : "";
          if (dataUrl && dataUrl.startsWith("data:")) {
            const scopedKey = `cloud-${safeUid}-${mediaId}`;
            localMediaKeyMap.set(mediaId, scopedKey);
            try {
              const blob = decodeDataUrl(dataUrl);
              await putBlob(scopedKey, blob);
            } catch {
              // Skip unreadable media without breaking text sync
            }
          }
        }
      } catch (error) {
        if (isQuotaExceededError(error)) {
          // Stop fetching remaining images — keep everything already restored & cached
          break;
        }
        // Skip single missing media doc without breaking the rest of the library
      }
      downloaded += 1;
      onProgress?.({
        phase: "loading",
        completed: downloaded,
        total: missingMediaIds.size,
        label: "Downloading images…",
      });
    }
  }

  const totalSteps = Math.max(1, cardMap.size + presetMap.size + folderMap.size);
  let completed = 0;
  const report = (label: string) => {
    completed = Math.min(totalSteps, completed + 1);
    onProgress?.({ phase: "loading", completed, total: totalSteps, label });
  };
  onProgress?.({ phase: "loading", completed: 0, total: totalSteps, label: "Restoring synced data…" });

  const datasetsById = new Map<string, Dataset>();
  for (const [id, raw] of datasetMap.entries()) {
    if (raw.deleted === true) continue;
    datasetsById.set(id, {
      id,
      name: clampString(raw.name, 200) || "Dataset",
      importedAt: clampString(raw.importedAt, 64) || new Date().toISOString(),
      items: [],
    });
  }

  for (const [cardId, raw] of cardMap.entries()) {
    throwIfAborted(signal);
    if (raw.deleted === true) {
      report("Loading cards…");
      continue;
    }
    const datasetId = clampString(raw.datasetId, 128) || "handmade";
    let page = datasetsById.get(datasetId);
    if (!page) {
      page = {
        id: datasetId,
        name: datasetId === "handmade" ? "Handmade cards" : "Synced cards",
        importedAt: new Date().toISOString(),
        items: [],
      };
      datasetsById.set(datasetId, page);
    }

    const rawRefs = Array.isArray(raw.mediaRefs) ? (raw.mediaRefs as Array<Record<string, unknown>>) : [];
    const images: MediaRef[] = [];
    for (const ref of rawRefs.slice(0, MAX_MEDIA_REFS)) {
      if (!ref || typeof ref !== "object") continue;
      const mimeType = clampString(ref.mimeType, 100) || "image/png";
      const mediaId = typeof ref.mediaId === "string" ? ref.mediaId : "";
      const posterMediaId = typeof ref.posterMediaId === "string" ? ref.posterMediaId : "";
      const origCacheKey = clampString(ref.cacheKey, 200);
      const origPosterKey = typeof ref.posterKey === "string" ? clampString(ref.posterKey, 200) : "";

      const resolvedCacheKey = (() => {
        if (mediaId && localMediaKeyMap.has(mediaId)) return localMediaKeyMap.get(mediaId)!;
        return origCacheKey || `missing-${cardId}`;
      })();

      const resolvedPosterKey =
        posterMediaId && localMediaKeyMap.has(posterMediaId) ? localMediaKeyMap.get(posterMediaId)! : origPosterKey;

      if (cache) {
        if (mediaId && resolvedCacheKey) cache.mediaByRefKey.set(`${cardId}:${resolvedCacheKey}`, mediaId);
        if (posterMediaId && resolvedPosterKey) cache.mediaByRefKey.set(`${cardId}:${resolvedPosterKey}`, posterMediaId);
      }

      images.push({
        id: clampString(ref.id, 128) || toSafeDocId(`ref-${cardId}`, "ref"),
        cacheKey: resolvedCacheKey,
        filename: clampString(ref.filename, 260) || "image",
        mimeType,
        ...(resolvedPosterKey ? { posterKey: resolvedPosterKey } : {}),
      });
    }

    const item: VaultItem = {
      id: cardId,
      name: clampString(raw.name, 300) || "Untitled card",
      prompt: clampString(raw.prompt, MAX_STRING_PROMPT),
      ...(typeof raw.hookedPrompts === "string" && raw.hookedPrompts
        ? { hookedPrompts: clampString(raw.hookedPrompts, MAX_STRING_PROMPT) }
        : {}),
      ...(raw.favorited === true ? { favorited: true } : {}),
      ...(raw.fromPreset === true ? { fromPreset: true } : {}),
      images,
    };
    page.items.push(item);
    if (cache) {
      cache.cards.set(cardId, cardFingerprint(datasetId, item));
    }
    report("Loading cards…");
  }

  const datasets = Array.from(datasetsById.values()).filter((page) => page.items.length > 0);
  if (cache) {
    for (const page of datasets) {
      cache.datasets.set(toSafeDocId(page.id, "dataset"), datasetFingerprint(page));
    }
  }

  const presets: Preset[] = [];
  for (const [presetId, raw] of presetMap.entries()) {
    throwIfAborted(signal);
    if (raw.deleted === true) {
      report("Loading presets…");
      continue;
    }
    let thumbnail: Thumbnail | undefined;
    const meta = raw.thumbnailMeta && typeof raw.thumbnailMeta === "object"
      ? (raw.thumbnailMeta as Record<string, unknown>)
      : null;
    if (meta) {
      const mediaId = typeof meta.mediaId === "string" ? meta.mediaId : "";
      const posterMediaId = typeof meta.posterMediaId === "string" ? meta.posterMediaId : "";
      if (cache && (mediaId || posterMediaId)) {
        cache.presetMediaById.set(presetId, {
          ...(mediaId ? { mediaId } : {}),
          ...(posterMediaId ? { posterMediaId } : {}),
        });
      }
      const mediaDoc = mediaId ? mediaMap.get(mediaId) : undefined;
      const posterDoc = posterMediaId ? mediaMap.get(posterMediaId) : undefined;
      const dataUrl = mediaDoc && typeof mediaDoc.dataUrl === "string" ? mediaDoc.dataUrl : "";
      const posterDataUrl = posterDoc && typeof posterDoc.dataUrl === "string" ? posterDoc.dataUrl : "";
      if (dataUrl || posterDataUrl) {
        thumbnail = {
          dataUrl: dataUrl || posterDataUrl,
          ...(posterDataUrl ? { posterDataUrl } : {}),
          width: typeof meta.width === "number" ? meta.width : 0,
          height: typeof meta.height === "number" ? meta.height : 0,
          type: dataUrl
            ? clampString(meta.type, 100) || "image/png"
            : posterDoc && typeof posterDoc.mimeType === "string"
              ? clampString(posterDoc.mimeType, 100)
              : "image/jpeg",
          size: typeof meta.size === "number" ? meta.size : 0,
        };
      } else if (mirroredPresetThumb.has(presetId)) {
        thumbnail = mirroredPresetThumb.get(presetId);
      } else if (mediaId && localMediaKeyMap.has(mediaId)) {
        const cachedBlob = await getBlob(localMediaKeyMap.get(mediaId)!).catch(() => null);
        if (cachedBlob) {
          const cachedDataUrl = await blobToDataUrl(cachedBlob).catch(() => "");
          if (cachedDataUrl) {
            thumbnail = {
              dataUrl: cachedDataUrl,
              width: typeof meta.width === "number" ? meta.width : 0,
              height: typeof meta.height === "number" ? meta.height : 0,
              type: clampString(meta.type, 100) || cachedBlob.type || "image/webp",
              size: typeof meta.size === "number" ? meta.size : cachedBlob.size,
            };
          }
        }
      }
    }
    const loadedPreset: Preset = {
      id: presetId,
      title: clampString(raw.title, 300) || "Untitled preset",
      prompt: clampString(raw.prompt, MAX_STRING_PROMPT),
      createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
      ...(typeof raw.folderId === "string" && raw.folderId ? { folderId: raw.folderId } : {}),
      ...(raw.starred === true ? { starred: true } : {}),
      tags: sanitizeTags(Array.isArray(raw.tags) ? (raw.tags as PresetTag[]) : []),
      ...(thumbnail ? { thumbnail } : {}),
    };
    presets.push(loadedPreset);
    if (cache) {
      cache.presets.set(presetId, presetFingerprint(loadedPreset));
    }
    report("Loading presets…");
  }

  const folders: Folder[] = [];
  for (const [folderId, raw] of folderMap.entries()) {
    throwIfAborted(signal);
    if (raw.deleted === true) {
      report("Loading folders…");
      continue;
    }
    const loadedFolder: Folder = {
      id: folderId,
      name: clampString(raw.name, 200) || "Folder",
      createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
      ...(typeof raw.parentId === "string" && raw.parentId ? { parentId: raw.parentId } : {}),
    };
    folders.push(loadedFolder);
    if (cache) {
      cache.folders.set(folderId, folderFingerprint(loadedFolder));
    }
    report("Loading folders…");
  }

  if (cache) cache.ready = true;

  const finalLastSyncedAt = profileData ? toTimestampMillis(profileData.lastSyncedAt) : null;
  await saveCloudMirror(safeUid, { datasets, presets, folders }, finalLastSyncedAt, true);

  return {
    hasSyncedData: true,
    recoveredFromCollections: !profileFlag && hasLiveDocs,
    lastSyncedAt: finalLastSyncedAt,
    datasets,
    presets,
    folders,
  };
}

async function upsertMediaDoc(
  uid: string,
  mediaId: string,
  payload: {
    mimeType: string;
    filename: string;
    dataUrl: string;
    width?: number;
    height?: number;
    size?: number;
    isPoster?: boolean;
  },
  existingMedia: Set<string>,
): Promise<boolean> {
  if (!payload.dataUrl || payload.dataUrl.length > MAX_MEDIA_DATA_URL) return false;
  if (existingMedia.has(mediaId)) return true; // Skip redundant upload for quota efficiency

  const path = `users/${uid}/media/${mediaId}`;
  try {
    const ref = doc(db, "users", uid, "media", mediaId);
    await setDoc(ref, {
      ownerId: uid,
      id: mediaId,
      mimeType: clampString(payload.mimeType, 100) || "image/webp",
      filename: clampString(payload.filename, 260) || "media",
      dataUrl: payload.dataUrl,
      ...(typeof payload.width === "number" ? { width: payload.width } : {}),
      ...(typeof payload.height === "number" ? { height: payload.height } : {}),
      ...(typeof payload.size === "number" ? { size: payload.size } : {}),
      ...(payload.isPoster ? { isPoster: true } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    existingMedia.add(mediaId);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Incrementally syncs only new, changed, or newly archived records into `users/{uid}/...` in Firestore.
 * Uses only create/update with soft `deleted: true` flags — NEVER deletes browser or cloud records.
 */
export async function syncAllToCloud(
  user: CloudUser,
  snapshot: CloudSnapshot,
  archived: ArchivedIds,
  options?: SyncOptions,
): Promise<{ syncedAt: number; changedCount: number }> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  throwIfAborted(signal);

  const uid = toSafeDocId(user.uid, "user");
  const cache = options?.cache && options.cache.uid === uid ? options.cache : createCloudSyncCache(uid);

  // Hydrate existing doc IDs once per session if cache isn't ready yet
  if (!cache.ready) {
    onProgress?.({ phase: "syncing", completed: 0, total: 1, label: "Checking synced library…" });
    const [existingDatasets, existingCards, existingPresets, existingFolders, existingMedia] = await Promise.all([
      listUserCollectionDocs(uid, "datasets"),
      listUserCollectionDocs(uid, "cards"),
      listUserCollectionDocs(uid, "presets"),
      listUserCollectionDocs(uid, "folders"),
      listUserCollectionDocs(uid, "media"),
    ]);
    throwIfAborted(signal);
    for (const id of existingDatasets.keys()) cache.existingDatasets.add(id);
    for (const id of existingCards.keys()) cache.existingCards.add(id);
    for (const id of existingPresets.keys()) cache.existingPresets.add(id);
    for (const id of existingFolders.keys()) cache.existingFolders.add(id);
    for (const id of existingMedia.keys()) cache.existingMedia.add(id);
    cache.ready = true;
  }

  // Compute exact delta against cached fingerprints
  const dirtyDatasets: Array<{ page: Dataset; datasetId: string; fp: string }> = [];
  const dirtyCards: Array<{ datasetId: string; item: VaultItem; cardId: string; fp: string }> = [];
  for (const page of snapshot.datasets) {
    const datasetId = toSafeDocId(page.id, "dataset");
    const dFp = datasetFingerprint(page);
    if (cache.datasets.get(datasetId) !== dFp) {
      dirtyDatasets.push({ page, datasetId, fp: dFp });
    }
    for (const item of page.items) {
      const cardId = toSafeDocId(item.id, "card");
      const cFp = cardFingerprint(datasetId, item);
      if (cache.cards.get(cardId) !== cFp) {
        dirtyCards.push({ datasetId, item, cardId, fp: cFp });
      }
    }
  }

  const dirtyFolders: Array<{ folder: Folder; folderId: string; fp: string }> = [];
  for (const folder of snapshot.folders) {
    const folderId = toSafeDocId(folder.id, "folder");
    const fFp = folderFingerprint(folder);
    if (cache.folders.get(folderId) !== fFp) {
      dirtyFolders.push({ folder, folderId, fp: fFp });
    }
  }

  const dirtyPresets: Array<{ preset: Preset; presetId: string; fp: string }> = [];
  for (const preset of snapshot.presets) {
    const presetId = toSafeDocId(preset.id, "preset");
    const pFp = presetFingerprint(preset);
    if (cache.presets.get(presetId) !== pFp) {
      dirtyPresets.push({ preset, presetId, fp: pFp });
    }
  }

  const dirtyArchivedDatasets = Array.from(archived.datasets)
    .map((id) => toSafeDocId(id, "dataset"))
    .filter((safeId) => cache.existingDatasets.has(safeId));
  const dirtyArchivedCards = Array.from(archived.cards)
    .map((id) => toSafeDocId(id, "card"))
    .filter((safeId) => cache.existingCards.has(safeId));
  const dirtyArchivedFolders = Array.from(archived.folders)
    .map((id) => toSafeDocId(id, "folder"))
    .filter((safeId) => cache.existingFolders.has(safeId));
  const dirtyArchivedPresets = Array.from(archived.presets)
    .map((id) => toSafeDocId(id, "preset"))
    .filter((safeId) => cache.existingPresets.has(safeId));

  const changedCount =
    dirtyDatasets.length +
    dirtyCards.length +
    dirtyFolders.length +
    dirtyPresets.length +
    dirtyArchivedDatasets.length +
    dirtyArchivedCards.length +
    dirtyArchivedFolders.length +
    dirtyArchivedPresets.length;

  // Nothing changed — skip all Firestore writes completely
  if (changedCount === 0) {
    return {
      syncedAt: options?.lastSyncedAt ?? Date.now(),
      changedCount: 0,
    };
  }

  const totalSteps = changedCount + 1;
  let completed = 0;
  const report = (label: string) => {
    completed = Math.min(totalSteps, completed + 1);
    onProgress?.({ phase: "syncing", completed, total: totalSteps, label });
  };

  onProgress?.({
    phase: "syncing",
    completed: 0,
    total: totalSteps,
    label: changedCount === 1 ? "Syncing 1 change…" : `Syncing ${changedCount} changes…`,
  });

  // Mark profile active early so even an interrupted/refreshed first sync restores cleanly.
  if (cache.existingCards.size === 0 && cache.existingPresets.size === 0 && cache.existingFolders.size === 0) {
    throwIfAborted(signal);
    await upsertAccountProfile(user, true);
  }

  // 1. Sync only new or changed datasets
  for (const { page, datasetId, fp } of dirtyDatasets) {
    throwIfAborted(signal);
    const path = `users/${uid}/datasets/${datasetId}`;
    const ref = doc(db, "users", uid, "datasets", datasetId);
    const exists = cache.existingDatasets.has(datasetId);
    try {
      if (exists) {
        await updateDoc(ref, {
          name: clampString(page.name, 200) || "Dataset",
          importedAt: clampString(page.importedAt, 64) || new Date().toISOString(),
          deleted: false,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          id: datasetId,
          name: clampString(page.name, 200) || "Dataset",
          importedAt: clampString(page.importedAt, 64) || new Date().toISOString(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        cache.existingDatasets.add(datasetId);
      }
      cache.datasets.set(datasetId, fp);
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
    }
    report("Syncing library…");
  }

  // 2. Sync only new or changed cards
  for (const { datasetId, item, cardId, fp } of dirtyCards) {
    throwIfAborted(signal);
    const mediaRefs: Array<Record<string, unknown>> = [];

    for (const media of item.images.slice(0, MAX_MEDIA_REFS)) {
      const refId = toSafeDocId(media.id, "ref");
      const isVideo = isVideoMime(media.mimeType);
      const refKey = `${cardId}:${media.cacheKey}`;
      const posterRefKey = media.posterKey ? `${cardId}:${media.posterKey}` : "";
      let mediaId = cache.mediaByRefKey.get(refKey);
      let posterMediaId = posterRefKey ? cache.mediaByRefKey.get(posterRefKey) : undefined;

      if (isVideo && media.posterKey && !posterMediaId) {
        const posterBlob = await getBlob(media.posterKey).catch(() => null);
        if (posterBlob) {
          const compressed = await compressImageDataUrl(posterBlob);
          if (compressed) {
            const candidateId = toSafeDocId(`p-${cardId}-${media.posterKey}`, "poster");
            const ok = await upsertMediaDoc(
              uid,
              candidateId,
              {
                mimeType: compressed.mimeType,
                filename: `${media.filename || "video"}-poster.webp`,
                dataUrl: compressed.dataUrl,
                width: compressed.width,
                height: compressed.height,
                isPoster: true,
              },
              cache.existingMedia,
            );
            if (ok) {
              posterMediaId = candidateId;
              cache.mediaByRefKey.set(posterRefKey, candidateId);
            }
          }
        }
      } else if (!isVideo && media.cacheKey && !mediaId) {
        const blob = await getBlob(media.cacheKey).catch(() => null);
        if (blob) {
          const compressed = await compressImageDataUrl(blob);
          if (compressed) {
            const candidateId = toSafeDocId(`c-${cardId}-${media.cacheKey}`, "img");
            const ok = await upsertMediaDoc(
              uid,
              candidateId,
              {
                mimeType: compressed.mimeType,
                filename: media.filename || "image",
                dataUrl: compressed.dataUrl,
                width: compressed.width,
                height: compressed.height,
                size: blob.size,
              },
              cache.existingMedia,
            );
            if (ok) {
              mediaId = candidateId;
              cache.mediaByRefKey.set(refKey, candidateId);
            }
          }
        }
      }

      mediaRefs.push({
        id: refId,
        cacheKey: clampString(media.cacheKey, 200),
        filename: clampString(media.filename, 260) || "image",
        mimeType: clampString(media.mimeType, 100) || "image/png",
        ...(media.posterKey ? { posterKey: clampString(media.posterKey, 200) } : {}),
        ...(mediaId ? { mediaId } : {}),
        ...(posterMediaId ? { posterMediaId } : {}),
      });
    }

    const cardPath = `users/${uid}/cards/${cardId}`;
    const cardRef = doc(db, "users", uid, "cards", cardId);
    const cardExists = cache.existingCards.has(cardId);
    const updatePayload: Record<string, unknown> = {
      datasetId,
      name: clampString(item.name, 300) || "Untitled card",
      prompt: clampString(item.prompt, MAX_STRING_PROMPT),
      hookedPrompts: clampString(item.hookedPrompts ?? "", MAX_STRING_PROMPT),
      favorited: !!item.favorited,
      fromPreset: !!item.fromPreset,
      deleted: false,
      mediaRefs,
      updatedAt: serverTimestamp(),
    };
    try {
      if (cardExists) {
        await updateDoc(cardRef, updatePayload);
      } else {
        await setDoc(cardRef, {
          ownerId: uid,
          id: cardId,
          ...updatePayload,
          createdAt: serverTimestamp(),
        });
        cache.existingCards.add(cardId);
      }
      cache.cards.set(cardId, fp);
    } catch (error) {
      handleFirestoreError(error, cardExists ? OperationType.UPDATE : OperationType.CREATE, cardPath);
    }
    report("Syncing cards…");
  }

  // Soft-archive removed datasets/cards (never hard-delete during regular sync)
  for (const safeId of dirtyArchivedDatasets) {
    throwIfAborted(signal);
    try {
      await updateDoc(doc(db, "users", uid, "datasets", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
      cache.datasets.delete(safeId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/datasets/${safeId}`);
    }
    report("Updating library…");
  }
  for (const safeId of dirtyArchivedCards) {
    throwIfAborted(signal);
    try {
      await updateDoc(doc(db, "users", uid, "cards", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
      cache.cards.delete(safeId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/cards/${safeId}`);
    }
    report("Updating cards…");
  }

  // 3. Sync only new or changed folders
  for (const { folder, folderId, fp } of dirtyFolders) {
    throwIfAborted(signal);
    const folderPath = `users/${uid}/folders/${folderId}`;
    const folderRef = doc(db, "users", uid, "folders", folderId);
    const exists = cache.existingFolders.has(folderId);
    const payload: Record<string, unknown> = {
      name: clampString(folder.name, 200) || "Folder",
      createdAtMs: typeof folder.createdAt === "number" ? folder.createdAt : Date.now(),
      ...(folder.parentId ? { parentId: toSafeDocId(folder.parentId, "folder") } : {}),
      deleted: false,
      updatedAt: serverTimestamp(),
    };
    try {
      if (exists) {
        await updateDoc(folderRef, payload);
      } else {
        await setDoc(folderRef, {
          ownerId: uid,
          id: folderId,
          ...payload,
          createdAt: serverTimestamp(),
        });
        cache.existingFolders.add(folderId);
      }
      cache.folders.set(folderId, fp);
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, folderPath);
    }
    report("Syncing folders…");
  }
  for (const safeId of dirtyArchivedFolders) {
    throwIfAborted(signal);
    try {
      await updateDoc(doc(db, "users", uid, "folders", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
      cache.folders.delete(safeId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/folders/${safeId}`);
    }
    report("Updating folders…");
  }

  // 4. Sync only new or changed presets
  for (const { preset, presetId, fp } of dirtyPresets) {
    throwIfAborted(signal);
    let thumbnailMeta: Record<string, unknown> | undefined;

    if (preset.thumbnail) {
      const isVideo = isVideoMime(preset.thumbnail.type);
      const cachedMedia = cache.presetMediaById.get(presetId);
      let mediaId = cachedMedia?.mediaId;
      let posterMediaId = cachedMedia?.posterMediaId;

      if (isVideo && preset.thumbnail.posterDataUrl && !posterMediaId) {
        const compressed = await compressImageDataUrl(preset.thumbnail.posterDataUrl);
        if (compressed) {
          const candidateId = toSafeDocId(`pp-${presetId}`, "poster");
          const ok = await upsertMediaDoc(
            uid,
            candidateId,
            {
              mimeType: compressed.mimeType,
              filename: `${preset.title || "preset"}-poster.webp`,
              dataUrl: compressed.dataUrl,
              width: compressed.width,
              height: compressed.height,
              isPoster: true,
            },
            cache.existingMedia,
          );
          if (ok) posterMediaId = candidateId;
        }
      } else if (!isVideo && preset.thumbnail.dataUrl && !mediaId) {
        const compressed = await compressImageDataUrl(preset.thumbnail.dataUrl);
        if (compressed) {
          const candidateId = toSafeDocId(`pt-${presetId}`, "img");
          const ok = await upsertMediaDoc(
            uid,
            candidateId,
            {
              mimeType: compressed.mimeType,
              filename: `${preset.title || "preset"}.webp`,
              dataUrl: compressed.dataUrl,
              width: compressed.width,
              height: compressed.height,
              size: preset.thumbnail.size || 0,
            },
            cache.existingMedia,
          );
          if (ok) mediaId = candidateId;
        }
      }

      if (mediaId || posterMediaId) {
        cache.presetMediaById.set(presetId, {
          ...(mediaId ? { mediaId } : {}),
          ...(posterMediaId ? { posterMediaId } : {}),
        });
        thumbnailMeta = {
          width: typeof preset.thumbnail.width === "number" ? preset.thumbnail.width : 0,
          height: typeof preset.thumbnail.height === "number" ? preset.thumbnail.height : 0,
          type: clampString(preset.thumbnail.type, 100) || "image/webp",
          size: typeof preset.thumbnail.size === "number" ? preset.thumbnail.size : 0,
          ...(mediaId ? { mediaId } : {}),
          ...(posterMediaId ? { posterMediaId } : {}),
        };
      }
    }

    const presetPath = `users/${uid}/presets/${presetId}`;
    const presetRef = doc(db, "users", uid, "presets", presetId);
    const exists = cache.existingPresets.has(presetId);
    const payload: Record<string, unknown> = {
      title: clampString(preset.title, 300) || "Untitled preset",
      prompt: clampString(preset.prompt, MAX_STRING_PROMPT),
      createdAtMs: typeof preset.createdAt === "number" ? preset.createdAt : Date.now(),
      ...(preset.folderId ? { folderId: toSafeDocId(preset.folderId, "folder") } : {}),
      starred: !!preset.starred,
      deleted: false,
      tags: sanitizeTags(preset.tags),
      ...(thumbnailMeta ? { thumbnailMeta } : {}),
      updatedAt: serverTimestamp(),
    };
    try {
      if (exists) {
        await updateDoc(presetRef, payload);
      } else {
        await setDoc(presetRef, {
          ownerId: uid,
          id: presetId,
          ...payload,
          createdAt: serverTimestamp(),
        });
        cache.existingPresets.add(presetId);
      }
      cache.presets.set(presetId, fp);
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, presetPath);
    }
    report("Syncing presets…");
  }
  for (const safeId of dirtyArchivedPresets) {
    throwIfAborted(signal);
    try {
      await updateDoc(doc(db, "users", uid, "presets", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
      cache.presets.delete(safeId);
      cache.presetMediaById.delete(safeId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/presets/${safeId}`);
    }
    report("Updating presets…");
  }

  // 5. Update private profile doc with final synced timestamp
  throwIfAborted(signal);
  await upsertAccountProfile(user, true);
  const syncedAt = Date.now();
  await saveCloudMirror(uid, snapshot, syncedAt, true);
  report("Sync complete");

  return { syncedAt, changedCount };
}

/**
 * Deletes all synced cloud documents belonging strictly to `user.uid` in Firestore.
 * NEVER touches localStorage or default IndexedDB records on the device.
 */
export async function deleteUserCloudData(
  user: CloudUser,
  options?: SyncOptions,
): Promise<void> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  throwIfAborted(signal);

  const uid = toSafeDocId(user.uid, "user");
  onProgress?.({ phase: "deleting", completed: 0, total: 1, label: "Scanning synced cloud data…" });

  const subcollections: Array<"datasets" | "cards" | "presets" | "folders" | "media"> = [
    "cards",
    "datasets",
    "presets",
    "folders",
    "media",
  ];
  const targets: Array<{ sub: "datasets" | "cards" | "presets" | "folders" | "media"; id: string }> = [];

  for (const sub of subcollections) {
    throwIfAborted(signal);
    const docsMap = await listUserCollectionDocs(uid, sub);
    for (const id of docsMap.keys()) {
      targets.push({ sub, id });
    }
  }

  const totalSteps = Math.max(1, targets.length + 1);
  let completed = 0;
  const report = (label: string) => {
    completed = Math.min(totalSteps, completed + 1);
    onProgress?.({ phase: "deleting", completed, total: totalSteps, label });
  };

  onProgress?.({ phase: "deleting", completed: 0, total: totalSteps, label: "Deleting synced cloud data…" });

  for (const target of targets) {
    throwIfAborted(signal);
    const path = `users/${uid}/${target.sub}/${target.id}`;
    try {
      await deleteDoc(doc(db, "users", uid, target.sub, target.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    report(`Deleting ${target.sub}…`);
  }

  throwIfAborted(signal);
  const profilePath = `users/${uid}/profile/account`;
  const profileRef = doc(db, "users", uid, "profile", "account");
  let profileExists = false;
  try {
    profileExists = (await getDoc(profileRef)).exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
  if (profileExists) {
    try {
      await updateDoc(profileRef, {
        hasSyncedData: false,
        updatedAt: serverTimestamp(),
        lastSyncedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }
  }
  report("Synced data deleted");
}
