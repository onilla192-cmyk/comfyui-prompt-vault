import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { OperationType, db, handleFirestoreError, safeAvatarUrl } from "../firebase";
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

export type SyncOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: SyncProgress) => void;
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

async function listUserCollectionDocs(
  uid: string,
  subcollection: "datasets" | "cards" | "presets" | "folders" | "media",
): Promise<Map<string, Record<string, unknown>>> {
  const path = `users/${uid}/${subcollection}`;
  try {
    const q = query(collection(db, "users", uid, subcollection), where("ownerId", "==", uid), limit(QUERY_LIMIT));
    const snap = await getDocs(q);
    const map = new Map<string, Record<string, unknown>>();
    for (const d of snap.docs) {
      map.set(d.id, d.data() as Record<string, unknown>);
    }
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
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

  let profileData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(doc(db, "users", safeUid, "profile", "account"));
    profileData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
  throwIfAborted(signal);

  if (!profileData || !profileData.hasSyncedData) {
    return {
      hasSyncedData: false,
      lastSyncedAt: null,
      datasets: [],
      presets: [],
      folders: [],
    };
  }

  onProgress?.({ phase: "loading", completed: 0, total: 1, label: "Reading synced collections…" });
  const [datasetMap, cardMap, presetMap, folderMap, mediaMap] = await Promise.all([
    listUserCollectionDocs(safeUid, "datasets"),
    listUserCollectionDocs(safeUid, "cards"),
    listUserCollectionDocs(safeUid, "presets"),
    listUserCollectionDocs(safeUid, "folders"),
    listUserCollectionDocs(safeUid, "media"),
  ]);
  throwIfAborted(signal);

  const totalSteps = Math.max(1, mediaMap.size + cardMap.size + presetMap.size + folderMap.size);
  let completed = 0;
  const report = (label: string) => {
    completed = Math.min(totalSteps, completed + 1);
    onProgress?.({ phase: "loading", completed, total: totalSteps, label });
  };
  onProgress?.({ phase: "loading", completed: 0, total: totalSteps, label: "Restoring synced data…" });

  // Cache synced media thumbnails additively into IndexedDB using account-scoped keys
  const localMediaKeyMap = new Map<string, string>();
  for (const [mediaId, raw] of mediaMap.entries()) {
    throwIfAborted(signal);
    const dataUrl = typeof raw.dataUrl === "string" ? raw.dataUrl : "";
    if (!dataUrl || !dataUrl.startsWith("data:")) {
      report("Loading media…");
      continue;
    }
    const scopedKey = `cloud-${safeUid}-${mediaId}`;
    localMediaKeyMap.set(mediaId, scopedKey);
    try {
      const existing = await getBlob(scopedKey);
      if (!existing) {
        const blob = decodeDataUrl(dataUrl);
        await putBlob(scopedKey, blob);
      }
    } catch {
      // Skip unreadable media without breaking text sync
    }
    report("Loading media…");
  }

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

      let resolvedCacheKey = origCacheKey;
      if (mediaId && localMediaKeyMap.has(mediaId)) {
        // Prefer local video blob if present; otherwise use account-scoped cached media
        const origBlob = origCacheKey ? await getBlob(origCacheKey).catch(() => null) : null;
        resolvedCacheKey = origBlob ? origCacheKey : localMediaKeyMap.get(mediaId)!;
      }

      const resolvedPosterKey =
        posterMediaId && localMediaKeyMap.has(posterMediaId) ? localMediaKeyMap.get(posterMediaId)! : origPosterKey;

      images.push({
        id: clampString(ref.id, 128) || toSafeDocId(`ref-${cardId}`, "ref"),
        cacheKey: resolvedCacheKey || `missing-${cardId}`,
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
    report("Loading cards…");
  }

  const datasets = Array.from(datasetsById.values()).filter((page) => page.items.length > 0);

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
      }
    }
    presets.push({
      id: presetId,
      title: clampString(raw.title, 300) || "Untitled preset",
      prompt: clampString(raw.prompt, MAX_STRING_PROMPT),
      createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
      ...(typeof raw.folderId === "string" && raw.folderId ? { folderId: raw.folderId } : {}),
      ...(raw.starred === true ? { starred: true } : {}),
      tags: sanitizeTags(Array.isArray(raw.tags) ? (raw.tags as PresetTag[]) : []),
      ...(thumbnail ? { thumbnail } : {}),
    });
    report("Loading presets…");
  }

  const folders: Folder[] = [];
  for (const [folderId, raw] of folderMap.entries()) {
    throwIfAborted(signal);
    if (raw.deleted === true) {
      report("Loading folders…");
      continue;
    }
    folders.push({
      id: folderId,
      name: clampString(raw.name, 200) || "Folder",
      createdAt: typeof raw.createdAtMs === "number" ? raw.createdAtMs : Date.now(),
      ...(typeof raw.parentId === "string" && raw.parentId ? { parentId: raw.parentId } : {}),
    });
    report("Loading folders…");
  }

  return {
    hasSyncedData: true,
    lastSyncedAt: toTimestampMillis(profileData.lastSyncedAt),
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
  existingMedia: Map<string, Record<string, unknown>>,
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
    existingMedia.set(mediaId, { id: mediaId });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Syncs all current in-memory app data strictly into `users/{uid}/...` in Firestore.
 * Uses only create/update with soft `deleted: true` flags — NEVER deletes browser or cloud records.
 */
export async function syncAllToCloud(
  user: CloudUser,
  snapshot: CloudSnapshot,
  archived: ArchivedIds,
  options?: SyncOptions,
): Promise<{ syncedAt: number }> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  throwIfAborted(signal);

  const uid = toSafeDocId(user.uid, "user");
  const totalCards = snapshot.datasets.reduce((sum, page) => sum + page.items.length, 0);
  const totalArchived =
    archived.datasets.size + archived.cards.size + archived.folders.size + archived.presets.size;
  const totalSteps = Math.max(
    1,
    snapshot.datasets.length + totalCards + snapshot.folders.length + snapshot.presets.length + totalArchived + 1,
  );
  let completed = 0;
  const report = (label: string) => {
    completed = Math.min(totalSteps, completed + 1);
    onProgress?.({ phase: "syncing", completed, total: totalSteps, label });
  };

  onProgress?.({ phase: "syncing", completed: 0, total: totalSteps, label: "Preparing sync…" });

  const [existingDatasets, existingCards, existingPresets, existingFolders, existingMedia] = await Promise.all([
    listUserCollectionDocs(uid, "datasets"),
    listUserCollectionDocs(uid, "cards"),
    listUserCollectionDocs(uid, "presets"),
    listUserCollectionDocs(uid, "folders"),
    listUserCollectionDocs(uid, "media"),
  ]);
  throwIfAborted(signal);

  // 1. Sync datasets
  for (const page of snapshot.datasets) {
    throwIfAborted(signal);
    const datasetId = toSafeDocId(page.id, "dataset");
    const path = `users/${uid}/datasets/${datasetId}`;
    const ref = doc(db, "users", uid, "datasets", datasetId);
    const exists = existingDatasets.has(datasetId);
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
      }
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
    }
    report("Syncing library…");

    // 2. Sync cards in this dataset
    for (const item of page.items) {
      throwIfAborted(signal);
      const cardId = toSafeDocId(item.id, "card");
      const mediaRefs: Array<Record<string, unknown>> = [];

      for (const media of item.images.slice(0, MAX_MEDIA_REFS)) {
        const refId = toSafeDocId(media.id, "ref");
        const isVideo = isVideoMime(media.mimeType);
        let mediaId: string | undefined;
        let posterMediaId: string | undefined;

        if (isVideo && media.posterKey) {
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
                existingMedia,
              );
              if (ok) posterMediaId = candidateId;
            }
          }
        } else if (!isVideo && media.cacheKey) {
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
                existingMedia,
              );
              if (ok) mediaId = candidateId;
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
      const cardExists = existingCards.has(cardId);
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
        }
      } catch (error) {
        handleFirestoreError(error, cardExists ? OperationType.UPDATE : OperationType.CREATE, cardPath);
      }
      report("Syncing cards…");
    }
  }

  // Soft-archive removed datasets/cards (never hard-delete during regular sync)
  for (const archivedId of archived.datasets) {
    throwIfAborted(signal);
    const safeId = toSafeDocId(archivedId, "dataset");
    if (!existingDatasets.has(safeId)) {
      report("Updating library…");
      continue;
    }
    try {
      await updateDoc(doc(db, "users", uid, "datasets", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/datasets/${safeId}`);
    }
    report("Updating library…");
  }
  for (const archivedId of archived.cards) {
    throwIfAborted(signal);
    const safeId = toSafeDocId(archivedId, "card");
    if (!existingCards.has(safeId)) {
      report("Updating cards…");
      continue;
    }
    try {
      await updateDoc(doc(db, "users", uid, "cards", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/cards/${safeId}`);
    }
    report("Updating cards…");
  }

  // 3. Sync folders
  for (const folder of snapshot.folders) {
    throwIfAborted(signal);
    const folderId = toSafeDocId(folder.id, "folder");
    const folderPath = `users/${uid}/folders/${folderId}`;
    const folderRef = doc(db, "users", uid, "folders", folderId);
    const exists = existingFolders.has(folderId);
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
      }
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, folderPath);
    }
    report("Syncing folders…");
  }
  for (const archivedId of archived.folders) {
    throwIfAborted(signal);
    const safeId = toSafeDocId(archivedId, "folder");
    if (!existingFolders.has(safeId)) {
      report("Updating folders…");
      continue;
    }
    try {
      await updateDoc(doc(db, "users", uid, "folders", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/folders/${safeId}`);
    }
    report("Updating folders…");
  }

  // 4. Sync presets
  for (const preset of snapshot.presets) {
    throwIfAborted(signal);
    const presetId = toSafeDocId(preset.id, "preset");
    let thumbnailMeta: Record<string, unknown> | undefined;

    if (preset.thumbnail) {
      const isVideo = isVideoMime(preset.thumbnail.type);
      let mediaId: string | undefined;
      let posterMediaId: string | undefined;

      if (isVideo && preset.thumbnail.posterDataUrl) {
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
            existingMedia,
          );
          if (ok) posterMediaId = candidateId;
        }
      } else if (!isVideo && preset.thumbnail.dataUrl) {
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
            existingMedia,
          );
          if (ok) mediaId = candidateId;
        }
      }

      if (mediaId || posterMediaId) {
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
    const exists = existingPresets.has(presetId);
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
      }
    } catch (error) {
      handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, presetPath);
    }
    report("Syncing presets…");
  }
  for (const archivedId of archived.presets) {
    throwIfAborted(signal);
    const safeId = toSafeDocId(archivedId, "preset");
    if (!existingPresets.has(safeId)) {
      report("Updating presets…");
      continue;
    }
    try {
      await updateDoc(doc(db, "users", uid, "presets", safeId), {
        deleted: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/presets/${safeId}`);
    }
    report("Updating presets…");
  }

  // 5. Update private profile doc marking synced state
  throwIfAborted(signal);
  const profilePath = `users/${uid}/profile/account`;
  const profileRef = doc(db, "users", uid, "profile", "account");
  let profileExists = false;
  try {
    profileExists = (await getDoc(profileRef)).exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
  throwIfAborted(signal);
  const profilePayload = {
    email: clampString(user.email, 320),
    displayName: clampString(user.displayName, 200),
    photoURL: safeAvatarUrl(user.photoURL).slice(0, 1024),
    hasSyncedData: true,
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
  report("Sync complete");

  return { syncedAt: Date.now() };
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
