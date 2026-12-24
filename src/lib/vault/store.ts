import { onAuthStateChanged } from "firebase/auth";
import { create } from "zustand";
import { auth, friendlyAuthError, getAuthErrorCode, safeAvatarUrl, signInWithGoogle, signOutFromGoogle } from "../firebase";
import {
  SyncCancelledError,
  createCloudSyncCache,
  deleteUserCloudData,
  isQuotaExceededError,
  loadUserCloudState,
  saveCloudMirror,
  syncAllToCloud,
  toSafeDocId,
  upsertAccountProfile,
  type ArchivedIds,
  type CloudSyncCache,
  type CloudUser,
  type SyncProgress,
} from "./cloud-sync";
import {
  clearBlobs,
  cleanPreset,
  createCard,
  decodeDataUrl,
  deleteBlobs,
  downloadJson,
  ensureSeed,
  getBlob,
  importDatasetRecords,
  isImageOrMp4,
  isVideoMime,
  loadFolders,
  loadPresets,
  migrateLegacyBrowserData,
  newId,
  putBlob,
  readDatasets,
  removeFolderRecord,
  removePreset,
  removePresets,
  saveFolder,
  savePreset,
  validateDatasetFile,
  videoPosterBlob,
  writeDatasets,
} from "./db";
import { isVaultExportPayload, normalizeVaultExportPayload } from "./backup-format";
import { pruneCardIdsFromLibraryFolders } from "./library-folder-refs";
import {
  LIBRARY_FOLDERS_KEY,
  UI_KEY,
  type Dataset,
  type Folder,
  type LibraryFolder,
  type Preset,
  type Screen,
  type Thumbnail,
  type VaultItem,
} from "./types";

type Notice = { text: string; error?: boolean } | null;

type SyncStatus = "idle" | "loading" | "syncing" | "deleting" | "synced" | "error";

type UiPrefs = { layouts: Record<string, boolean>; starredOnly: boolean; autoSyncEnabled: boolean };

const AUTO_SYNC_DELAY_MS = 1500;

let bootPromise: Promise<void> | null = null;
let autoSyncTimer: number | null = null;
let syncInFlight = false;
let syncQueued = false;
let syncAbortController: AbortController | null = null;
let cloudArchived: ArchivedIds = emptyArchived();
let cloudCache: CloudSyncCache = createCloudSyncCache(null);
let cloudLoadFailed = false;
let quotaPaused = false;

function abortActiveSync() {
  if (syncAbortController) {
    syncAbortController.abort();
    syncAbortController = null;
  }
}

function emptyArchived(): ArchivedIds {
  return {
    datasets: new Set<string>(),
    cards: new Set<string>(),
    presets: new Set<string>(),
    folders: new Set<string>(),
  };
}

function clearAutoSyncTimer() {
  if (autoSyncTimer !== null) {
    window.clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
}

function friendlySyncError(reason: unknown): string {
  if (isQuotaExceededError(reason)) {
    return "Cloud quota reached (resets at midnight Pacific). Showing your saved account copy.";
  }
  const raw = reason instanceof Error ? reason.message : String(reason);
  if (raw.includes("permission-denied") || raw.includes("Missing or insufficient permissions")) {
    return "Cloud sync was blocked by account permissions. Please sign in again with a verified Google account.";
  }
  if (raw.includes("offline") || raw.includes("network") || raw.includes("unavailable")) {
    return "You appear to be offline. Changes remain saved in this account copy until sync succeeds.";
  }
  if (raw.startsWith("{") && raw.includes("\"error\"")) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) return parsed.error.slice(0, 140);
    } catch {
      // fall through
    }
  }
  return "Could not sync right now. Please try again.";
}

function readPrefs(): UiPrefs {
  try {
    const value = JSON.parse(localStorage.getItem(UI_KEY) || "{}") as Partial<UiPrefs>;
    const layouts = value.layouts && typeof value.layouts === "object" ? value.layouts : {};
    return { layouts, starredOnly: !!value.starredOnly, autoSyncEnabled: value.autoSyncEnabled === true };
  } catch {
    return { layouts: {}, starredOnly: false, autoSyncEnabled: false };
  }
}

function scopedKey(cloudUser: CloudUser | null, prefix: string): string {
  if (!cloudUser) return newId(prefix);
  return `cloud-${toSafeDocId(cloudUser.uid, "user")}-${newId(prefix)}`;
}

type State = {
  ready: boolean;
  authReady: boolean;
  cloudUser: CloudUser | null;
  syncStatus: SyncStatus;
  syncProgress: SyncProgress | null;
  deleteCloudConfirmOpen: boolean;
  savingToLocal: boolean;
  savingPresetsToLocal: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  autoSyncEnabled: boolean;
  notice: Notice;
  screen: Screen;
  folderId: string | null;
  returnTo: { screen: Screen; folderId: string | null } | null;
  datasets: Dataset[];
  presets: Preset[];
  folders: Folder[];
  layouts: Record<string, boolean>;
  starredOnly: boolean;
  selectMode: boolean;
  selected: string[];
  boot: () => Promise<void>;
  initAuth: () => () => void;
  signInGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  syncNow: () => Promise<void>;
  cancelSync: () => void;
  openDeleteCloudConfirm: () => void;
  closeDeleteCloudConfirm: () => void;
  deleteSyncedData: () => Promise<void>;
  transferCardsToLocal: (cardIds: string[]) => Promise<{ added: number; updated: number; total: number; missingMedia: number }>;
  transferPresetsToLocal: () => Promise<{ presetsAdded: number; presetsUpdated: number; foldersAdded: number; foldersUpdated: number }>;
  setScreen: (screen: Screen) => void;
  setFolderId: (folderId: string | null) => void;
  goBack: () => void;
  toast: (text: string, error?: boolean) => void;
  toggleLayout: (pageId: string) => void;
  toggleStarredOnly: () => void;
  toggleAutoSync: () => void;
  toggleSelect: () => void;
  clearSelect: () => void;
  toggleSelected: (id: string) => void;
  setSelected: (ids: string[]) => void;
  importFile: (file: File, options: { useImages: boolean; usePrompts: boolean; skipDuplicates: boolean }) => Promise<string>;
  importBackup: (file: File, options: { skipExisting: boolean }) => Promise<string>;
  addCard: (prompt: string, file: File | null) => Promise<string>;
  updateCardTitle: (id: string, name: string) => void;
  updateCardPrompt: (id: string, prompt: string) => void;
  updateCardHookedPrompts: (id: string, hookedPrompts: string) => void;
  toggleCardFavorite: (id: string) => void;
  setCardsFavorite: (ids: string[], favorited: boolean) => void;
  setCardImage: (id: string, file: File) => Promise<void>;
  clearCardImage: (id: string) => Promise<void>;
  deleteCards: (ids: string[]) => Promise<void>;
  clearLibrary: () => Promise<void>;
  convertCard: (id: string) => Promise<void>;
  convertPreset: (id: string) => Promise<void>;
  convertPresetFolderToLibrary: (folderId: string) => Promise<void>;
  savePresetDraft: (draft: {
    id?: string;
    title: string;
    prompt: string;
    folderId: string | null;
    thumbnail: Thumbnail | null;
    starred?: boolean;
    tags?: Preset["tags"];
  }) => Promise<void>;
  updatePreset: (id: string, patch: Partial<Preset>) => Promise<void>;
  deletePreset: (id: string) => Promise<void>;
  deleteSelectedPresets: () => Promise<void>;
  moveSelected: (folderId: string | null) => Promise<void>;
  createOrRenameFolder: (name: string, options?: { id?: string; parentId?: string | null }) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
  exportPresets: (folder?: Folder) => void;
  importPresets: (file: File, intoFolder: boolean) => Promise<void>;
};

function persistPrefs(prefs: UiPrefs) {
  localStorage.setItem(UI_KEY, JSON.stringify(prefs));
}

export const useVault = create<State>((set, get) => {
  async function runCloudSync(manual: boolean) {
    const user = get().cloudUser;
    if (!user || get().syncStatus === "deleting") return;
    if (syncInFlight) {
      syncQueued = true;
      return;
    }
    syncInFlight = true;
    clearAutoSyncTimer();
    const controller = new AbortController();
    syncAbortController = controller;
    const snapshot = {
      datasets: get().datasets,
      presets: get().presets,
      folders: get().folders,
    };
    const archivedSnapshot: ArchivedIds = {
      datasets: new Set(cloudArchived.datasets),
      cards: new Set(cloudArchived.cards),
      presets: new Set(cloudArchived.presets),
      folders: new Set(cloudArchived.folders),
    };
    const safeUid = toSafeDocId(user.uid, "user");
    if (cloudCache.uid !== safeUid) {
      cloudCache = createCloudSyncCache(safeUid);
    }
    set({
      syncStatus: "syncing",
      syncError: null,
      syncProgress: { phase: "syncing", completed: 0, total: 1, label: "Checking changes…" },
    });
    try {
      const { syncedAt, changedCount } = await syncAllToCloud(user, snapshot, archivedSnapshot, {
        signal: controller.signal,
        cache: cloudCache,
        lastSyncedAt: get().lastSyncedAt,
        onProgress: (progress) => {
          if (get().cloudUser?.uid === user.uid && syncAbortController === controller) {
            set({ syncProgress: progress });
          }
        },
      });
      // Guard against sign-out, cancellation, or account switch while sync was running
      if (get().cloudUser?.uid !== user.uid || controller.signal.aborted) return;
      for (const id of archivedSnapshot.datasets) cloudArchived.datasets.delete(id);
      for (const id of archivedSnapshot.cards) cloudArchived.cards.delete(id);
      for (const id of archivedSnapshot.presets) cloudArchived.presets.delete(id);
      for (const id of archivedSnapshot.folders) cloudArchived.folders.delete(id);
      quotaPaused = false;
      set({
        syncStatus: "synced",
        syncProgress: null,
        lastSyncedAt: syncedAt,
        syncError: null,
      });
      if (manual) {
        get().toast(changedCount === 0 ? "Already up to date." : "Synced to your Google account.");
      }
    } catch (reason) {
      if (reason instanceof SyncCancelledError || controller.signal.aborted) {
        if (get().cloudUser?.uid === user.uid && syncAbortController === controller) {
          set({ syncStatus: "idle", syncProgress: null, syncError: null });
        }
        return;
      }
      if (get().cloudUser?.uid !== user.uid) return;
      const quotaHit = isQuotaExceededError(reason);
      if (quotaHit) {
        quotaPaused = true;
        persistPrefs({ layouts: get().layouts, starredOnly: get().starredOnly, autoSyncEnabled: false });
      }
      const message = friendlySyncError(reason);
      set({
        syncStatus: "error",
        syncProgress: null,
        syncError: message,
        ...(quotaHit ? { autoSyncEnabled: false } : {}),
      });
      if (manual) get().toast(message, true);
    } finally {
      if (syncAbortController === controller) {
        syncAbortController = null;
      }
      syncInFlight = false;
      if (
        syncQueued &&
        !controller.signal.aborted &&
        get().cloudUser?.uid === user.uid &&
        get().syncStatus !== "deleting" &&
        get().autoSyncEnabled
      ) {
        syncQueued = false;
        scheduleAutoSync(true);
      } else {
        syncQueued = false;
      }
    }
  }

  function persistCloudMirrorSnapshot() {
    const user = get().cloudUser;
    if (!user) return;
    void saveCloudMirror(
      user.uid,
      {
        datasets: get().datasets,
        presets: get().presets,
        folders: get().folders,
      },
      get().lastSyncedAt,
      true,
    );
  }

  function scheduleAutoSync(_force = false) {
    const user = get().cloudUser;
    if (!user || get().syncStatus === "deleting") return;
    // Always persist the signed-in account's latest snapshot to its isolated mirror
    // so data and edits stay available across refreshes even if auto-sync is off or quota is reached.
    persistCloudMirrorSnapshot();
    if (quotaPaused || !get().autoSyncEnabled) {
      clearAutoSyncTimer();
      return;
    }
    clearAutoSyncTimer();
    autoSyncTimer = window.setTimeout(() => {
      autoSyncTimer = null;
      void runCloudSync(false);
    }, AUTO_SYNC_DELAY_MS);
  }

  async function loadCloudForUser(nextUser: CloudUser) {
    clearAutoSyncTimer();
    abortActiveSync();
    syncQueued = false;
    cloudLoadFailed = false;
    cloudArchived = emptyArchived();
    cloudCache = createCloudSyncCache(toSafeDocId(nextUser.uid, "user"));
    const controller = new AbortController();
    syncAbortController = controller;
    const savedAutoSync = readPrefs().autoSyncEnabled;
    set({
      cloudUser: nextUser,
      authReady: true,
      syncStatus: "loading",
      syncProgress: { phase: "loading", completed: 0, total: 1, label: "Checking cloud account…" },
      syncError: null,
      autoSyncEnabled: savedAutoSync,
      lastSyncedAt: null,
    });

    try {
      const loaded = await loadUserCloudState(nextUser.uid, {
        signal: controller.signal,
        cache: cloudCache,
        onProgress: (progress) => {
          if (get().cloudUser?.uid === nextUser.uid && syncAbortController === controller) {
            set({ syncProgress: progress });
          }
        },
      });
      if (get().cloudUser?.uid !== nextUser.uid || controller.signal.aborted) return;
      cloudLoadFailed = false;
      if (loaded.hasSyncedData) {
        if (loaded.fromOfflineMirror) {
          quotaPaused = loaded.offlineReason === "quota";
          const message =
            loaded.offlineReason === "quota"
              ? "Cloud quota reached (resets at midnight Pacific). Showing your saved account copy."
              : "You appear to be offline. Showing your saved account copy.";
          set({
            datasets: loaded.datasets,
            presets: loaded.presets,
            folders: loaded.folders,
            syncStatus: "idle",
            syncProgress: null,
            lastSyncedAt: loaded.lastSyncedAt,
            syncError: message,
            screen: { name: "vault" },
            folderId: null,
            returnTo: null,
            selectMode: false,
            selected: [],
          });
          get().toast(message);
          return;
        }
        set({
          datasets: loaded.datasets,
          presets: loaded.presets,
          folders: loaded.folders,
          syncStatus: "synced",
          syncProgress: null,
          lastSyncedAt: loaded.lastSyncedAt ?? Date.now(),
          syncError: null,
          screen: { name: "vault" },
          folderId: null,
          returnTo: null,
          selectMode: false,
          selected: [],
        });
        if (loaded.recoveredFromCollections) {
          void upsertAccountProfile(nextUser, true).catch(() => undefined);
        }
      } else {
        // Keep untouched default local data visible in memory so the user can press Sync
        set({
          syncStatus: "idle",
          syncProgress: null,
          lastSyncedAt: null,
          syncError: null,
        });
      }
    } catch (reason) {
      if (reason instanceof SyncCancelledError || controller.signal.aborted) {
        if (get().cloudUser?.uid === nextUser.uid && syncAbortController === controller) {
          set({
            syncStatus: "idle",
            syncProgress: null,
            syncError: null,
          });
        }
        return;
      }
      if (get().cloudUser?.uid !== nextUser.uid) return;
      cloudLoadFailed = true;
      const message = friendlySyncError(reason);
      set({
        syncStatus: "error",
        syncProgress: null,
        syncError: message,
      });
      get().toast(message, true);
    } finally {
      if (syncAbortController === controller) {
        syncAbortController = null;
      }
    }
  }

  async function restoreLocalDefault() {
    clearAutoSyncTimer();
    abortActiveSync();
    syncQueued = false;
    cloudLoadFailed = false;
    quotaPaused = false;
    cloudArchived = emptyArchived();
    cloudCache = createCloudSyncCache(null);
    const [presets, folders] = await Promise.all([loadPresets(), loadFolders()]);
    set({
      cloudUser: null,
      authReady: true,
      syncStatus: "idle",
      syncProgress: null,
      deleteCloudConfirmOpen: false,
      lastSyncedAt: null,
      syncError: null,
      autoSyncEnabled: readPrefs().autoSyncEnabled,
      datasets: readDatasets(),
      presets,
      folders,
      screen: { name: "vault" },
      folderId: null,
      returnTo: null,
      selectMode: false,
      selected: [],
    });
  }

  return {
    ready: false,
    authReady: false,
    cloudUser: null,
    syncStatus: "idle",
    syncProgress: null,
    deleteCloudConfirmOpen: false,
    savingToLocal: false,
    savingPresetsToLocal: false,
    lastSyncedAt: null,
    syncError: null,
    autoSyncEnabled: false,
    notice: null,
    screen: { name: "vault" },
    folderId: null,
    returnTo: null,
    datasets: [],
    presets: [],
    folders: [],
    layouts: {},
    starredOnly: false,
    selectMode: false,
    selected: [],
    toast: (text, error) => {
      set({ notice: { text, error } });
      window.setTimeout(() => {
        if (get().notice?.text === text) set({ notice: null });
      }, 3200);
    },
    boot: async () => {
      if (bootPromise) return bootPromise;
      bootPromise = (async () => {
        await migrateLegacyBrowserData();
        ensureSeed();
        const prefs = readPrefs();
        const [presets, folders] = await Promise.all([loadPresets(), loadFolders()]);
        // Never overwrite an already-loaded cloud account view if auth resolved first
        if (get().cloudUser) {
          set({
            ready: true,
            layouts: prefs.layouts,
            starredOnly: prefs.starredOnly,
            autoSyncEnabled: prefs.autoSyncEnabled,
          });
          return;
        }
        set({
          ready: true,
          datasets: readDatasets(),
          presets,
          folders,
          layouts: prefs.layouts,
          starredOnly: prefs.starredOnly,
          autoSyncEnabled: prefs.autoSyncEnabled,
        });
      })();
      return bootPromise;
    },
    initAuth: () => {
      const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
        void (async () => {
          await get().boot();
          if (!firebaseUser) {
            if (get().cloudUser) {
              await restoreLocalDefault();
            } else {
              set({ authReady: true });
            }
            return;
          }

          const nextUser: CloudUser = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || "",
            displayName: firebaseUser.displayName || firebaseUser.email || "Google user",
            photoURL: safeAvatarUrl(firebaseUser.photoURL),
          };

          if (
            get().cloudUser?.uid === nextUser.uid &&
            (get().syncStatus === "loading" || get().syncStatus === "synced" || get().syncStatus === "deleting")
          ) {
            set({ cloudUser: nextUser, authReady: true });
            return;
          }

          await loadCloudForUser(nextUser);
        })();
      });
      return unsubscribe;
    },
    signInGoogle: async () => {
      set({ syncError: null });
      try {
        await signInWithGoogle();
      } catch (reason) {
        const code = getAuthErrorCode(reason);
        if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
          return;
        }
        console.error("Google sign-in failed:", reason);
        const message = friendlyAuthError(reason);
        set({ syncError: message });
        get().toast(message, true);
      }
    },
    signOutGoogle: async () => {
      try {
        clearAutoSyncTimer();
        abortActiveSync();
        await signOutFromGoogle();
        await restoreLocalDefault();
        get().toast("Signed out. Local data is untouched.");
      } catch {
        get().toast("Could not sign out right now.", true);
      }
    },
    syncNow: async () => {
      const user = get().cloudUser;
      if (!user || get().syncStatus === "deleting") return;
      quotaPaused = false;
      if (cloudLoadFailed) {
        await loadCloudForUser(user);
        return;
      }
      await runCloudSync(true);
    },
    cancelSync: () => {
      clearAutoSyncTimer();
      syncQueued = false;
      const status = get().syncStatus;
      const wasActive =
        syncAbortController !== null ||
        status === "loading" ||
        status === "syncing" ||
        status === "deleting";
      abortActiveSync();
      if (wasActive) {
        set({ syncStatus: "idle", syncProgress: null, syncError: null });
        get().toast(status === "deleting" ? "Delete cancelled." : "Sync cancelled.");
      }
    },
    openDeleteCloudConfirm: () => {
      if (!get().cloudUser) return;
      set({ deleteCloudConfirmOpen: true });
    },
    closeDeleteCloudConfirm: () => {
      set({ deleteCloudConfirmOpen: false });
    },
    deleteSyncedData: async () => {
      const user = get().cloudUser;
      if (!user) return;
      set({ deleteCloudConfirmOpen: false });
      clearAutoSyncTimer();
      syncQueued = false;
      abortActiveSync();
      const controller = new AbortController();
      syncAbortController = controller;
      set({
        syncStatus: "deleting",
        syncError: null,
        syncProgress: { phase: "deleting", completed: 0, total: 1, label: "Scanning synced cloud data…" },
      });
      try {
        await deleteUserCloudData(user, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (get().cloudUser?.uid === user.uid && syncAbortController === controller) {
              set({ syncProgress: progress });
            }
          },
        });
        if (get().cloudUser?.uid !== user.uid || controller.signal.aborted) return;
        cloudLoadFailed = false;
        cloudArchived = emptyArchived();
        cloudCache = createCloudSyncCache(toSafeDocId(user.uid, "user"));
        cloudCache.ready = true;
        await saveCloudMirror(user.uid, { datasets: [], presets: [], folders: [] }, null, false);
        const [presets, folders] = await Promise.all([loadPresets(), loadFolders()]);
        if (get().cloudUser?.uid !== user.uid || controller.signal.aborted) return;
        persistPrefs({ layouts: get().layouts, starredOnly: get().starredOnly, autoSyncEnabled: false });
        set({
          datasets: readDatasets(),
          presets,
          folders,
          syncStatus: "idle",
          syncProgress: null,
          lastSyncedAt: null,
          syncError: null,
          autoSyncEnabled: false,
          screen: { name: "vault" },
          folderId: null,
          returnTo: null,
          selectMode: false,
          selected: [],
        });
        get().toast("Synced cloud data deleted. Local data is untouched.");
      } catch (reason) {
        if (reason instanceof SyncCancelledError || controller.signal.aborted) {
          if (get().cloudUser?.uid === user.uid && syncAbortController === controller) {
            set({ syncStatus: "idle", syncProgress: null, syncError: null });
          }
          return;
        }
        if (get().cloudUser?.uid !== user.uid) return;
        const message = friendlySyncError(reason);
        set({ syncStatus: "error", syncProgress: null, syncError: message });
        get().toast(message, true);
      } finally {
        if (syncAbortController === controller) {
          syncAbortController = null;
        }
      }
    },
    transferCardsToLocal: async (cardIds) => {
      const idSet = new Set(cardIds);
      if (!idSet.size) {
        get().toast("No cards on this page to save.");
        return { added: 0, updated: 0, total: 0, missingMedia: 0 };
      }
      if (get().savingToLocal) {
        return { added: 0, updated: 0, total: 0, missingMedia: 0 };
      }
      set({ savingToLocal: true });
      try {
        const sourceDatasets = get().datasets;
        const localDatasets: Dataset[] = readDatasets().map((page) => ({
          ...page,
          items: [...page.items],
        }));
        const copiedKeys = new Map<string, string>();
        let added = 0;
        let updated = 0;
        let missingMedia = 0;

        async function copyBlobToLocalKey(sourceKey: string, prefix: string, existingLocalKey?: string): Promise<string> {
          const cached = copiedKeys.get(sourceKey);
          if (cached) return cached;
          const sourceBlob = await getBlob(sourceKey);
          if (existingLocalKey && !existingLocalKey.startsWith("cloud-")) {
            const existingBlob = await getBlob(existingLocalKey);
            if (existingBlob && (!sourceBlob || (existingBlob.size === sourceBlob.size && existingBlob.type === sourceBlob.type))) {
              copiedKeys.set(sourceKey, existingLocalKey);
              return existingLocalKey;
            }
          }
          if (!sourceBlob) {
            missingMedia += 1;
            return sourceKey;
          }
          const localKey = newId(prefix);
          await putBlob(localKey, sourceBlob);
          copiedKeys.set(sourceKey, localKey);
          return localKey;
        }

        function findExistingCard(cardId: string): { dataset: Dataset; index: number; item: VaultItem } | null {
          for (const dataset of localDatasets) {
            const index = dataset.items.findIndex((entry) => entry.id === cardId);
            if (index !== -1) return { dataset, index, item: dataset.items[index] };
          }
          return null;
        }

        for (const sourcePage of sourceDatasets) {
          const matchingItems = sourcePage.items.filter((item) => idSet.has(item.id));
          if (!matchingItems.length) continue;

          let targetDataset = localDatasets.find((page) => page.id === sourcePage.id);
          if (!targetDataset) {
            targetDataset = {
              id: sourcePage.id,
              name: sourcePage.name,
              importedAt: sourcePage.importedAt,
              items: [],
            };
            localDatasets.push(targetDataset);
          }

          for (const sourceItem of matchingItems) {
            const existing = findExistingCard(sourceItem.id);
            const nextImages: VaultItem["images"] = [];
            for (const ref of sourceItem.images) {
              const existingRef = existing?.item.images.find((entry) => entry.id === ref.id);
              const cacheKey = await copyBlobToLocalKey(ref.cacheKey, "media", existingRef?.cacheKey);
              let posterKey: string | undefined;
              if (ref.posterKey) {
                posterKey = await copyBlobToLocalKey(ref.posterKey, "poster", existingRef?.posterKey);
              }
              nextImages.push({
                id: ref.id,
                cacheKey,
                filename: ref.filename,
                mimeType: ref.mimeType,
                ...(posterKey ? { posterKey } : {}),
              });
            }
            const nextItem: VaultItem = {
              id: sourceItem.id,
              name: sourceItem.name,
              prompt: sourceItem.prompt,
              ...(sourceItem.hookedPrompts !== undefined ? { hookedPrompts: sourceItem.hookedPrompts } : {}),
              ...(sourceItem.favorited ? { favorited: true } : {}),
              ...(sourceItem.fromPreset ? { fromPreset: true } : {}),
              images: nextImages,
            };
            if (existing) {
              existing.dataset.items[existing.index] = nextItem;
              updated += 1;
            } else {
              targetDataset.items.push(nextItem);
              added += 1;
            }
          }
        }

        const total = added + updated;
        if (!total) {
          get().toast("No cards on this page to save.");
          return { added: 0, updated: 0, total: 0, missingMedia: 0 };
        }

        writeDatasets(localDatasets);
        const cardLabel = total === 1 ? "card" : "cards";
        if (missingMedia > 0) {
          get().toast(
            `Saved ${total} ${cardLabel} to browser storage (${missingMedia} media file${missingMedia === 1 ? "" : "s"} unavailable offline).`,
          );
        } else if (added > 0 && updated > 0) {
          get().toast(`Saved ${total} ${cardLabel} to browser storage (${added} added, ${updated} updated).`);
        } else if (added > 0) {
          get().toast(`Saved ${added} ${added === 1 ? "card" : "cards"} to browser storage.`);
        } else {
          get().toast(`Updated ${updated} saved ${updated === 1 ? "card" : "cards"} in browser storage.`);
        }
        return { added, updated, total, missingMedia };
      } catch (reason) {
        const message =
          reason instanceof Error && reason.name === "QuotaExceededError"
            ? "Browser storage is full. Could not save cards locally."
            : "Could not save cards to browser storage.";
        get().toast(message, true);
        return { added: 0, updated: 0, total: 0, missingMedia: 0 };
      } finally {
        set({ savingToLocal: false });
      }
    },
    transferPresetsToLocal: async () => {
      const sourceFolders = get().folders;
      const sourcePresets = get().presets;
      if (!sourceFolders.length && !sourcePresets.length) {
        get().toast("No presets or folders to save.");
        return { presetsAdded: 0, presetsUpdated: 0, foldersAdded: 0, foldersUpdated: 0 };
      }
      if (get().savingPresetsToLocal) {
        return { presetsAdded: 0, presetsUpdated: 0, foldersAdded: 0, foldersUpdated: 0 };
      }
      set({ savingPresetsToLocal: true });
      try {
        const [existingFolders, existingPresets] = await Promise.all([loadFolders(), loadPresets()]);
        const existingFolderIds = new Set(existingFolders.map((folder) => folder.id));
        const existingPresetIds = new Set(existingPresets.map((preset) => preset.id));

        let foldersAdded = 0;
        let foldersUpdated = 0;
        for (const folder of sourceFolders) {
          const cleanFolder: Folder = {
            id: folder.id,
            name: folder.name,
            createdAt: folder.createdAt,
            ...(folder.parentId ? { parentId: folder.parentId } : {}),
          };
          await saveFolder(cleanFolder);
          if (existingFolderIds.has(cleanFolder.id)) {
            foldersUpdated += 1;
          } else {
            existingFolderIds.add(cleanFolder.id);
            foldersAdded += 1;
          }
        }

        let presetsAdded = 0;
        let presetsUpdated = 0;
        for (const preset of sourcePresets) {
          const cleanItem: Preset = {
            id: preset.id,
            title: preset.title,
            prompt: preset.prompt,
            createdAt: preset.createdAt,
            ...(preset.folderId ? { folderId: preset.folderId } : {}),
            ...(preset.starred ? { starred: true } : {}),
            ...(preset.tags?.length ? { tags: preset.tags.map((tag) => ({ ...tag })) } : {}),
            ...(preset.thumbnail ? { thumbnail: { ...preset.thumbnail } } : {}),
          };
          await savePreset(cleanItem);
          if (existingPresetIds.has(cleanItem.id)) {
            presetsUpdated += 1;
          } else {
            existingPresetIds.add(cleanItem.id);
            presetsAdded += 1;
          }
        }

        const totalPresets = presetsAdded + presetsUpdated;
        const totalFolders = foldersAdded + foldersUpdated;
        const parts: string[] = [];
        if (totalPresets > 0) parts.push(`${totalPresets} preset${totalPresets === 1 ? "" : "s"}`);
        if (totalFolders > 0) parts.push(`${totalFolders} folder${totalFolders === 1 ? "" : "s"}`);
        get().toast(`Saved ${parts.join(" and ")} to browser storage.`);
        return { presetsAdded, presetsUpdated, foldersAdded, foldersUpdated };
      } catch (reason) {
        const message =
          reason instanceof Error && reason.name === "QuotaExceededError"
            ? "Browser storage is full. Could not save presets locally."
            : "Could not save presets to browser storage.";
        get().toast(message, true);
        return { presetsAdded: 0, presetsUpdated: 0, foldersAdded: 0, foldersUpdated: 0 };
      } finally {
        set({ savingPresetsToLocal: false });
      }
    },
    setScreen: (screen) => {
      const current = get().screen;
      const openingDetail = screen.name === "card" || screen.name === "preset";
      const fromList =
        current.name === "vault" ||
        current.name === "favorites" ||
        current.name === "blank" ||
        current.name === "presets";
      const isLibraryView = (name: Screen["name"]) =>
        name === "vault" || name === "favorites" || name === "blank";
      const keepSelect = isLibraryView(current.name) && isLibraryView(screen.name);
      set({
        screen,
        ...(keepSelect ? {} : { selectMode: false, selected: [] }),
        returnTo: openingDetail && fromList ? { screen: current, folderId: get().folderId } : get().returnTo,
      });
    },
    setFolderId: (folderId) => set({ folderId }),
    goBack: () => {
      const back = get().returnTo;
      if (!back) {
        const name = get().screen.name === "card" ? "vault" : "presets";
        set({ screen: { name }, selectMode: false, selected: [] });
        return;
      }
      set({ screen: back.screen, folderId: back.folderId, returnTo: null, selectMode: false, selected: [] });
    },
    toggleLayout: (pageId) => {
      const layouts = { ...get().layouts, [pageId]: !get().layouts[pageId] };
      persistPrefs({ layouts, starredOnly: get().starredOnly, autoSyncEnabled: get().autoSyncEnabled });
      set({ layouts });
    },
    toggleStarredOnly: () => {
      const starredOnly = !get().starredOnly;
      persistPrefs({ layouts: get().layouts, starredOnly, autoSyncEnabled: get().autoSyncEnabled });
      set({ starredOnly });
    },
    toggleAutoSync: () => {
      const next = !get().autoSyncEnabled;
      persistPrefs({ layouts: get().layouts, starredOnly: get().starredOnly, autoSyncEnabled: next });
      if (!next) {
        clearAutoSyncTimer();
        syncQueued = false;
        const wasSyncing = get().syncStatus === "syncing";
        if (wasSyncing) {
          abortActiveSync();
        }
        set({
          autoSyncEnabled: false,
          ...(wasSyncing ? { syncStatus: "idle", syncProgress: null } : {}),
        });
        get().toast("Auto-sync turned off.");
        return;
      }
      set({ autoSyncEnabled: true });
      get().toast("Auto-sync turned on.");
    },
    toggleSelect: () => set({ selectMode: !get().selectMode, selected: [] }),
    clearSelect: () => set({ selectMode: false, selected: [] }),
    toggleSelected: (id) =>
      set({
        selected: get().selected.includes(id) ? get().selected.filter((item) => item !== id) : [...get().selected, id],
      }),
    setSelected: (ids) => set({ selectMode: true, selected: ids }),
    importFile: async (file, options) => {
      const raw = JSON.parse(await file.text()) as unknown;
      if (isVaultExportPayload(raw)) {
        return get().importBackup(file, { skipExisting: options.skipDuplicates });
      }
      const parsed = validateDatasetFile(raw);
      const user = get().cloudUser;
      if (user) {
        const known = new Set(
          get()
            .datasets.flatMap((page) => page.items.map((item) => item.prompt).filter(Boolean)),
        );
        const items: VaultItem[] = [];
        let images = 0;
        let duplicates = 0;
        let invalid = 0;
        for (const source of parsed) {
          if (options.skipDuplicates && source.prompt && known.has(source.prompt)) {
            duplicates += 1;
            continue;
          }
          const refs: VaultItem["images"] = [];
          if (options.useImages) {
            for (const image of source.images) {
              try {
                const blob = decodeDataUrl(image.data);
                const cacheKey = scopedKey(user, "media");
                await putBlob(cacheKey, blob);
                refs.push({
                  id: newId("ref"),
                  cacheKey,
                  filename: image.filename,
                  mimeType: image.mimeType || blob.type,
                });
                images += 1;
              } catch {
                invalid += 1;
              }
            }
          }
          const prompt = options.usePrompts ? source.prompt : "";
          if (!prompt && !refs.length) continue;
          const itemId = newId("item");
          cloudArchived.cards.delete(itemId);
          items.push({
            id: itemId,
            name: prompt.trim().split(/\s+/).slice(0, 4).join(" ") || "Imported item",
            prompt,
            images: refs,
          });
          if (source.prompt) known.add(source.prompt);
        }
        const page: Dataset = {
          id: newId("dataset"),
          name: (file.name || "dataset.json").replace(/\.json$/i, "") || "Imported",
          importedAt: new Date().toISOString(),
          items,
        };
        cloudArchived.datasets.delete(page.id);
        set({ datasets: [...get().datasets, page] });
        scheduleAutoSync(true);
        const summary = `Imported ${page.items.length} cards and ${images} images. ${duplicates} duplicates skipped, ${invalid} images skipped.`;
        get().toast(summary);
        return summary;
      }

      const result = await importDatasetRecords({
        fileName: file.name || "dataset.json",
        records: parsed,
        existing: get().datasets,
        ...options,
      });
      set({ datasets: readDatasets() });
      const summary = `Imported ${result.page.items.length} cards and ${result.images} images. ${result.duplicates} duplicates skipped, ${result.invalid} images skipped.`;
      get().toast(summary);
      return summary;
    },
    importBackup: async (file, options) => {
      const payload = normalizeVaultExportPayload(JSON.parse(await file.text()));
      const user = get().cloudUser;
      const skipExisting = options.skipExisting;

      // 1. Restore blobs into IndexedDB (preserving exact keys when local, scoping when signed in)
      const blobKeyMap = new Map<string, string>();
      const blobKeys = Object.keys(payload.blobs);
      let restoredBlobs = 0;
      let skippedBlobs = 0;
      for (const oldKey of blobKeys) {
        const entry = payload.blobs[oldKey];
        try {
          const targetKey = user && !oldKey.startsWith(`cloud:${user.uid}:`) ? scopedKey(user, "media") : oldKey;
          const existingBlob = skipExisting ? await getBlob(targetKey) : null;
          if (existingBlob && targetKey === oldKey) {
            blobKeyMap.set(oldKey, targetKey);
            skippedBlobs += 1;
            continue;
          }
          const blob = decodeDataUrl(entry.dataUrl);
          await putBlob(targetKey, blob);
          blobKeyMap.set(oldKey, targetKey);
          restoredBlobs += 1;
        } catch {
          skippedBlobs += 1;
        }
      }

      // 2. Merge datasets and cards additively without wiping existing data
      const existingDatasets = get().datasets.map((page) => ({ ...page, items: [...page.items] }));
      const existingCardIds = new Set(existingDatasets.flatMap((page) => page.items.map((item) => item.id)));
      const cardIdMap = new Map<string, string>();
      let restoredCards = 0;
      let skippedCards = 0;
      const touchedDatasetIds = new Set<string>();

      for (const srcPage of payload.datasets) {
        let targetPage = existingDatasets.find((page) => page.id === srcPage.id);
        for (const srcItem of srcPage.items) {
          if (existingCardIds.has(srcItem.id)) {
            if (skipExisting) {
              cardIdMap.set(srcItem.id, srcItem.id);
              skippedCards += 1;
              continue;
            }
          }
          const isDuplicateCard = existingCardIds.has(srcItem.id);
          const nextItemId = isDuplicateCard ? newId("item") : srcItem.id;
          cardIdMap.set(srcItem.id, nextItemId);
          existingCardIds.add(nextItemId);

          const remappedImages: VaultItem["images"] = srcItem.images.map((img) => ({
            ...img,
            id: isDuplicateCard ? newId("ref") : img.id,
            cacheKey: blobKeyMap.get(img.cacheKey) ?? img.cacheKey,
            ...(img.posterKey ? { posterKey: blobKeyMap.get(img.posterKey) ?? img.posterKey } : {}),
          }));

          const nextItem: VaultItem = {
            ...srcItem,
            id: nextItemId,
            images: remappedImages,
          };

          if (!targetPage) {
            targetPage = {
              id: srcPage.id,
              name: srcPage.name,
              importedAt: srcPage.importedAt,
              items: [],
            };
            existingDatasets.push(targetPage);
          }
          targetPage.items.push(nextItem);
          touchedDatasetIds.add(targetPage.id);
          if (user) cloudArchived.cards.delete(nextItem.id);
          restoredCards += 1;
        }
      }

      if (user) {
        for (const dsId of touchedDatasetIds) cloudArchived.datasets.delete(dsId);
      } else if (restoredCards > 0) {
        writeDatasets(existingDatasets);
      }

      // 3. Merge Library folders (preserving hierarchy & thumbnails)
      let existingLibraryFolders: LibraryFolder[] = [];
      try {
        const rawFolders = localStorage.getItem(LIBRARY_FOLDERS_KEY);
        if (rawFolders) {
          const parsed = JSON.parse(rawFolders) as unknown;
          if (Array.isArray(parsed)) {
            existingLibraryFolders = parsed.filter(
              (entry): entry is LibraryFolder => Boolean(entry && typeof entry === "object" && typeof (entry as LibraryFolder).id === "string"),
            );
          }
        }
      } catch {
        existingLibraryFolders = [];
      }

      const existingFolderById = new Map(existingLibraryFolders.map((folder) => [folder.id, folder]));
      const folderIdMap = new Map<string, string>();
      const importedFolderIdSet = new Set(payload.libraryFolders.map((f) => f.id));

      for (const srcFolder of payload.libraryFolders) {
        if (existingFolderById.has(srcFolder.id) && skipExisting) {
          folderIdMap.set(srcFolder.id, srcFolder.id);
        } else {
          folderIdMap.set(
            srcFolder.id,
            existingFolderById.has(srcFolder.id) ? newId("lfolder") : srcFolder.id,
          );
        }
      }

      const nextLibraryFolders = existingLibraryFolders.map((folder) => ({
        ...folder,
        cardIds: [...folder.cardIds],
      }));
      const nextFolderIndexById = new Map(nextLibraryFolders.map((folder, index) => [folder.id, index]));

      let restoredFolders = 0;
      let skippedFolders = 0;

      for (const srcFolder of payload.libraryFolders) {
        const mappedId = folderIdMap.get(srcFolder.id)!;
        const mappedCardIds = Array.from(new Set(srcFolder.cardIds.map((id) => cardIdMap.get(id) ?? id)));
        const mappedThumbKey = srcFolder.thumbnailKey
          ? (blobKeyMap.get(srcFolder.thumbnailKey) ?? srcFolder.thumbnailKey)
          : undefined;

        const existingIdx = nextFolderIndexById.get(mappedId);
        if (existingIdx !== undefined && skipExisting) {
          const existing = nextLibraryFolders[existingIdx];
          const mergedCards = Array.from(new Set([...existing.cardIds, ...mappedCardIds]));
          nextLibraryFolders[existingIdx] = {
            ...existing,
            cardIds: mergedCards,
            ...(!existing.thumbnailKey && mappedThumbKey ? { thumbnailKey: mappedThumbKey } : {}),
          };
          skippedFolders += 1;
          continue;
        }

        const mappedParentId =
          srcFolder.parentId && importedFolderIdSet.has(srcFolder.parentId)
            ? (folderIdMap.get(srcFolder.parentId) ?? null)
            : srcFolder.parentId && existingFolderById.has(srcFolder.parentId)
              ? srcFolder.parentId
              : null;

        nextFolderIndexById.set(mappedId, nextLibraryFolders.length);
        nextLibraryFolders.push({
          id: mappedId,
          name: srcFolder.name,
          parentId: mappedParentId,
          cardIds: mappedCardIds,
          ...(mappedThumbKey ? { thumbnailKey: mappedThumbKey } : {}),
          createdAt: srcFolder.createdAt,
        });
        restoredFolders += 1;
      }

      if (payload.libraryFolders.length > 0) {
        localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(nextLibraryFolders));
        const shouldResetRoot =
          payload.scope?.type === "folder-category" || payload.scope?.type === "library-folder";
        window.dispatchEvent(
          new CustomEvent("library-folders-updated", {
            detail: shouldResetRoot ? { openFolderId: null } : {},
          }),
        );
      }

      // 4. Merge Presets & Preset Folders if present in Full Backup
      let restoredPresetFolders = 0;
      const nextPresetFolders = [...get().folders];
      const existingPresetFolderIds = new Set(nextPresetFolders.map((f) => f.id));
      for (const folder of payload.presetFolders) {
        if (existingPresetFolderIds.has(folder.id) && skipExisting) continue;
        const cleanFolder: Folder = existingPresetFolderIds.has(folder.id)
          ? { ...folder, id: newId("folder") }
          : folder;
        await saveFolder(cleanFolder);
        nextPresetFolders.push(cleanFolder);
        existingPresetFolderIds.add(cleanFolder.id);
        if (user) cloudArchived.folders.delete(cleanFolder.id);
        restoredPresetFolders += 1;
      }

      let restoredPresets = 0;
      const nextPresets = [...get().presets];
      const existingPresetIds = new Set(nextPresets.map((p) => p.id));
      for (const preset of payload.presets) {
        if (existingPresetIds.has(preset.id) && skipExisting) continue;
        const cleanPresetRecord: Preset = existingPresetIds.has(preset.id)
          ? { ...preset, id: newId("preset") }
          : preset;
        await savePreset(cleanPresetRecord);
        nextPresets.push(cleanPresetRecord);
        existingPresetIds.add(cleanPresetRecord.id);
        if (user) cloudArchived.presets.delete(cleanPresetRecord.id);
        restoredPresets += 1;
      }

      const targetScreen: Screen =
        payload.scope?.type === "folder-category" || payload.scope?.type === "library-folder"
          ? { name: "blank" }
          : payload.scope?.type === "favorites"
            ? { name: "favorites" }
            : payload.scope?.type === "main-page"
              ? { name: "vault" }
              : get().screen;

      set({
        datasets: existingDatasets,
        folders: nextPresetFolders,
        presets: nextPresets,
        screen: targetScreen,
        selectMode: false,
        selected: [],
      });

      if (user && (restoredCards > 0 || restoredPresets > 0 || restoredPresetFolders > 0)) {
        scheduleAutoSync(true);
      }

      const parts: string[] = [];
      if (restoredCards > 0 || skippedCards > 0) parts.push(`${restoredCards} card${restoredCards === 1 ? "" : "s"}`);
      if (restoredFolders > 0 || skippedFolders > 0) parts.push(`${restoredFolders} folder${restoredFolders === 1 ? "" : "s"}`);
      if (restoredBlobs > 0) parts.push(`${restoredBlobs} media`);
      if (restoredPresets > 0) parts.push(`${restoredPresets} preset${restoredPresets === 1 ? "" : "s"}`);
      if (restoredPresetFolders > 0) parts.push(`${restoredPresetFolders} preset dir${restoredPresetFolders === 1 ? "" : "s"}`);
      const skippedTotal = skippedCards + skippedFolders + skippedBlobs;
      const summary =
        parts.length > 0
          ? `Restored ${parts.join(", ")}${skippedTotal > 0 ? ` (${skippedTotal} already existed)` : ""}.`
          : skippedTotal > 0
            ? "Everything in this backup is already in your Library."
            : "Backup imported.";
      get().toast(summary);
      return summary;
    },
    addCard: async (prompt, file) => {
      const user = get().cloudUser;
      let item: VaultItem;
      if (user) {
        const images: VaultItem["images"] = [];
        if (file) {
          if (!isImageOrMp4(file)) throw new Error("Choose an image or an MP4 video.");
          if (file.size > 16 * 1024 * 1024) throw new Error("Choose a file smaller than 16 MB.");
          const cacheKey = scopedKey(user, "media");
          await putBlob(cacheKey, file);
          let posterKey: string | undefined;
          if (isVideoMime(file.type)) {
            try {
              const poster = await videoPosterBlob(file);
              posterKey = scopedKey(user, "poster");
              await putBlob(posterKey, poster.blob);
            } catch {
              posterKey = undefined;
            }
          }
          images.push({
            id: newId("ref"),
            cacheKey,
            filename: file.name || (isVideoMime(file.type) ? "video.mp4" : "image"),
            mimeType: file.type || "image/png",
            ...(posterKey ? { posterKey } : {}),
          });
        }
        item = {
          id: newId("item"),
          name: prompt.trim().split(/\s+/).slice(0, 4).join(" ") || "Untitled card",
          prompt,
          images,
        };
        cloudArchived.cards.delete(item.id);
        cloudArchived.datasets.delete("handmade");
        const datasets = [...get().datasets];
        let handmade = datasets.find((page) => page.id === "handmade");
        if (!handmade) {
          handmade = { id: "handmade", name: "Handmade cards", importedAt: new Date().toISOString(), items: [] };
          datasets.push(handmade);
        } else {
          const index = datasets.indexOf(handmade);
          handmade = { ...handmade, items: [...handmade.items] };
          datasets[index] = handmade;
        }
        handmade.items.push(item);
        const current = get().screen;
        set({
          datasets,
          screen: { name: "card", id: item.id },
          returnTo:
            current.name === "vault" ||
            current.name === "favorites" ||
            current.name === "blank" ||
            current.name === "presets"
              ? { screen: current, folderId: get().folderId }
              : get().returnTo,
        });
        scheduleAutoSync(true);
        get().toast("Card created.");
        return item.id;
      }

      item = await createCard(prompt, file);
      const current = get().screen;
      set({
        datasets: readDatasets(),
        screen: { name: "card", id: item.id },
        returnTo:
          current.name === "vault" ||
          current.name === "favorites" ||
          current.name === "blank" ||
          current.name === "presets"
            ? { screen: current, folderId: get().folderId }
            : get().returnTo,
      });
      get().toast("Card created.");
      return item.id;
    },
    updateCardTitle: (id, name) => {
      const nextName = name.slice(0, 300);
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, name: nextName } : item)),
      }));
      if (get().cloudUser) {
        set({ datasets });
        scheduleAutoSync(true);
        return;
      }
      writeDatasets(datasets);
      set({ datasets });
    },
    updateCardPrompt: (id, prompt) => {
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, prompt } : item)),
      }));
      if (get().cloudUser) {
        set({ datasets });
        scheduleAutoSync(true);
        return;
      }
      writeDatasets(datasets);
      set({ datasets });
    },
    updateCardHookedPrompts: (id, hookedPrompts) => {
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, hookedPrompts } : item)),
      }));
      if (get().cloudUser) {
        set({ datasets });
        scheduleAutoSync(true);
        return;
      }
      writeDatasets(datasets);
      set({ datasets });
    },
    toggleCardFavorite: (id) => {
      let nextFavorited = false;
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => {
          if (item.id !== id) return item;
          nextFavorited = !item.favorited;
          if (nextFavorited) return { ...item, favorited: true };
          const { favorited: _removed, ...rest } = item;
          return rest;
        }),
      }));
      if (get().cloudUser) {
        set({ datasets });
        scheduleAutoSync(true);
        get().toast(nextFavorited ? "Moved to Favorites." : "Removed from Favorites.");
        return;
      }
      writeDatasets(datasets);
      set({ datasets });
      get().toast(nextFavorited ? "Moved to Favorites." : "Removed from Favorites.");
    },
    setCardsFavorite: (ids, favorited) => {
      if (!ids.length) return;
      const idSet = new Set(ids);
      let updated = 0;
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => {
          if (!idSet.has(item.id)) return item;
          updated += 1;
          if (favorited) return { ...item, favorited: true };
          const { favorited: _removed, ...rest } = item;
          return rest;
        }),
      }));
      if (get().cloudUser) {
        set({ datasets });
        scheduleAutoSync(true);
      } else {
        writeDatasets(datasets);
        set({ datasets });
      }
      get().toast(
        favorited
          ? updated === 1
            ? "Moved to Favorites."
            : `${updated} cards moved to Favorites.`
          : updated === 1
            ? "Removed from Favorites."
            : `${updated} cards removed from Favorites.`,
      );
    },
    setCardImage: async (id, file) => {
      if (!isImageOrMp4(file)) throw new Error("Choose an image or an MP4 video.");
      if (file.size > 16 * 1024 * 1024) throw new Error("Choose a file smaller than 16 MB.");
      const target = get()
        .datasets.flatMap((page) => page.items)
        .find((item) => item.id === id);
      if (!target) throw new Error("Card not found.");
      const user = get().cloudUser;
      const hadMedia = target.images.length > 0;
      const isVideo = isVideoMime(file.type);
      const removedKeys = target.images.flatMap((image) =>
        image.posterKey ? [image.cacheKey, image.posterKey] : [image.cacheKey],
      );
      const cacheKey = scopedKey(user, "media");
      await putBlob(cacheKey, file);
      let posterKey: string | undefined;
      if (isVideo) {
        try {
          const poster = await videoPosterBlob(file);
          posterKey = scopedKey(user, "poster");
          await putBlob(posterKey, poster.blob);
        } catch {
          posterKey = undefined;
        }
      }
      const nextMedia = {
        id: newId("ref"),
        cacheKey,
        filename: file.name || (isVideo ? "video.mp4" : "image"),
        mimeType: file.type || "image/png",
        ...(posterKey ? { posterKey } : {}),
      };
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, images: [nextMedia] } : item)),
      }));
      if (user) {
        set({ datasets });
        scheduleAutoSync(true);
      } else {
        writeDatasets(datasets);
        const stillUsed = new Set(
          datasets
            .flatMap((page) => page.items)
            .flatMap((item) => item.images.flatMap((image) => (image.posterKey ? [image.cacheKey, image.posterKey] : [image.cacheKey]))),
        );
        await deleteBlobs(removedKeys.filter((key) => !stillUsed.has(key)));
        set({ datasets });
      }
      get().toast(
        isVideo
          ? hadMedia
            ? "Video updated."
            : "Video added."
          : hadMedia
            ? "Image updated."
            : "Image added.",
      );
    },
    clearCardImage: async (id) => {
      const target = get()
        .datasets.flatMap((page) => page.items)
        .find((item) => item.id === id);
      if (!target || !target.images.length) return;
      const user = get().cloudUser;
      const wasVideo = isVideoMime(target.images[0]?.mimeType);
      const removedKeys = target.images.flatMap((image) =>
        image.posterKey ? [image.cacheKey, image.posterKey] : [image.cacheKey],
      );
      const datasets = get().datasets.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, images: [] } : item)),
      }));
      if (user) {
        set({ datasets });
        scheduleAutoSync(true);
      } else {
        writeDatasets(datasets);
        const stillUsed = new Set(
          datasets
            .flatMap((page) => page.items)
            .flatMap((item) => item.images.flatMap((image) => (image.posterKey ? [image.cacheKey, image.posterKey] : [image.cacheKey]))),
        );
        await deleteBlobs(removedKeys.filter((key) => !stillUsed.has(key)));
        set({ datasets });
      }
      get().toast(wasVideo ? "Video cleared." : "Image cleared.");
    },
    deleteCards: async (ids) => {
      const user = get().cloudUser;
      const idSet = new Set(ids);
      const removed: VaultItem[] = [];
      const removedDatasetIds: string[] = [];
      const datasets = get()
        .datasets.map((page) => ({
          ...page,
          items: page.items.filter((item) => {
            if (!idSet.has(item.id)) return true;
            removed.push(item);
            return false;
          }),
        }))
        .filter((page) => {
          const keep = page.items.length > 0;
          if (!keep) removedDatasetIds.push(page.id);
          return keep;
        });
      if (user) {
        for (const item of removed) cloudArchived.cards.add(item.id);
        for (const dsId of removedDatasetIds) cloudArchived.datasets.add(dsId);
      } else {
        writeDatasets(datasets);
        await deleteBlobs(
          removed.flatMap((item) =>
            item.images.flatMap((image) => (image.posterKey ? [image.cacheKey, image.posterKey] : [image.cacheKey])),
          ),
        );
      }
      if (removed.length > 0) {
        pruneCardIdsFromLibraryFolders(new Set(removed.map((item) => item.id)));
      }
      const screen = get().screen;
      const leaving = screen.name === "card" && idSet.has(screen.id);
      set({
        datasets,
        selectMode: false,
        selected: [],
      });
      if (user) scheduleAutoSync(true);
      if (leaving) get().goBack();
      get().toast(removed.length === 1 ? "Card deleted." : `${removed.length} cards deleted.`);
    },
    clearLibrary: async () => {
      const user = get().cloudUser;
      if (user) {
        for (const page of get().datasets) {
          cloudArchived.datasets.add(page.id);
          for (const item of page.items) cloudArchived.cards.add(item.id);
        }
        set({ datasets: [], screen: { name: "vault" }, selectMode: false, selected: [] });
        scheduleAutoSync(true);
        get().toast("Prompt library cleared.");
        return;
      }
      writeDatasets([]);
      await clearBlobs();
      set({ datasets: [], screen: { name: "vault" }, selectMode: false, selected: [] });
      get().toast("Prompt library cleared.");
    },
    convertCard: async (id) => {
      const item = get().datasets.flatMap((page) => page.items).find((entry) => entry.id === id);
      if (!item) throw new Error("That card is gone.");
      let title = item.name || item.prompt.trim().split(/\s+/).slice(0, 4).join(" ") || "Vault preset";
      const titles = new Set(get().presets.map((preset) => preset.title.toLowerCase()));
      if (titles.has(title.toLowerCase())) title = `${title} copy`;
      let thumbnail: Thumbnail | undefined;
      const ref = item.images[0];
      if (ref) {
        const { getBlob } = await import("./db");
        const blob = await getBlob(ref.cacheKey);
        if (blob) {
          const readDataUrl = (input: Blob) =>
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not copy the media.")));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(input);
            });
          const dataUrl = await readDataUrl(blob);
          let posterDataUrl: string | undefined;
          if (isVideoMime(ref.mimeType || blob.type) && ref.posterKey) {
            const posterBlob = await getBlob(ref.posterKey);
            if (posterBlob) posterDataUrl = await readDataUrl(posterBlob);
          }
          thumbnail = {
            dataUrl,
            ...(posterDataUrl ? { posterDataUrl } : {}),
            width: 0,
            height: 0,
            type: blob.type || ref.mimeType,
            size: blob.size,
          };
        }
      }
      const preset: Preset = {
        id: newId("preset"),
        title,
        prompt: item.prompt,
        createdAt: Date.now(),
        ...(thumbnail ? { thumbnail } : {}),
      };
      if (get().cloudUser) {
        cloudArchived.presets.delete(preset.id);
      } else {
        await savePreset(preset);
      }
      const current = get().screen;
      set({
        presets: [...get().presets, preset],
        screen: { name: "preset", id: preset.id },
        returnTo: { screen: current, folderId: get().folderId },
      });
      if (get().cloudUser) scheduleAutoSync(true);
      get().toast("Copied into Created Presets.");
    },
    convertPreset: async (id) => {
      const user = get().cloudUser;
      const preset = get().presets.find((entry) => entry.id === id);
      if (!preset) throw new Error("That preset is gone.");
      const images: VaultItem["images"] = [];
      if (preset.thumbnail?.dataUrl) {
        const blob = decodeDataUrl(preset.thumbnail.dataUrl);
        const mimeType = preset.thumbnail.type || blob.type || "image/png";
        const isVideo = isVideoMime(mimeType);
        const cacheKey = scopedKey(user, "media");
        await putBlob(cacheKey, blob);
        let posterKey: string | undefined;
        if (isVideo && preset.thumbnail.posterDataUrl) {
          try {
            const posterBlob = decodeDataUrl(preset.thumbnail.posterDataUrl);
            posterKey = scopedKey(user, "poster");
            await putBlob(posterKey, posterBlob);
          } catch {
            posterKey = undefined;
          }
        }
        const ext = isVideo ? "mp4" : mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
        const baseName = preset.title.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "preset-media";
        images.push({
          id: newId("ref"),
          cacheKey,
          filename: `${baseName}.${ext}`,
          mimeType,
          ...(posterKey ? { posterKey } : {}),
        });
      }
      const item: VaultItem = {
        id: newId("item"),
        name: preset.title.trim() || preset.prompt.trim().split(/\s+/).slice(0, 4).join(" ") || "Untitled card",
        prompt: preset.prompt,
        fromPreset: true,
        images,
      };
      const datasets = [...get().datasets];
      let handmade = datasets.find((page) => page.id === "handmade");
      if (!handmade) {
        handmade = { id: "handmade", name: "Handmade cards", importedAt: new Date().toISOString(), items: [] };
        datasets.push(handmade);
      } else {
        const index = datasets.indexOf(handmade);
        handmade = { ...handmade, items: [...handmade.items] };
        datasets[index] = handmade;
      }
      handmade.items.push(item);
      if (user) {
        cloudArchived.cards.delete(item.id);
        cloudArchived.datasets.delete("handmade");
        set({ datasets, screen: { name: "vault" }, selectMode: false, selected: [] });
        scheduleAutoSync(true);
      } else {
        writeDatasets(datasets);
        set({ datasets, screen: { name: "vault" }, selectMode: false, selected: [] });
      }
      get().toast("Converted to prompt card.");
    },
    convertPresetFolderToLibrary: async (folderId) => {
      const user = get().cloudUser;
      const allFolders = get().folders;
      const rootFolder = allFolders.find((entry) => entry.id === folderId);
      if (!rootFolder) throw new Error("That folder is gone.");

      const childrenByParent = new Map<string, Folder[]>();
      for (const folder of allFolders) {
        if (!folder.parentId) continue;
        const list = childrenByParent.get(folder.parentId) ?? [];
        list.push(folder);
        childrenByParent.set(folder.parentId, list);
      }

      const subtreeFolders: Folder[] = [];
      const visited = new Set<string>();
      const queue: Folder[] = [rootFolder];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current.id)) continue;
        visited.add(current.id);
        subtreeFolders.push(current);
        const children = (childrenByParent.get(current.id) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
        for (const child of children) {
          if (!visited.has(child.id)) queue.push(child);
        }
      }

      const folderIdMap = new Map<string, string>();
      const cardIdsByLibraryFolder = new Map<string, string[]>();
      for (const folder of subtreeFolders) {
        const mappedId = newId("lfolder");
        folderIdMap.set(folder.id, mappedId);
        cardIdsByLibraryFolder.set(mappedId, []);
      }

      const convertedItems: VaultItem[] = [];
      const matchingPresets = get().presets.filter((preset) => preset.folderId && visited.has(preset.folderId));
      for (const preset of matchingPresets) {
        const mappedFolderId = preset.folderId ? folderIdMap.get(preset.folderId) : undefined;
        if (!mappedFolderId) continue;

        const images: VaultItem["images"] = [];
        if (preset.thumbnail?.dataUrl) {
          try {
            const blob = decodeDataUrl(preset.thumbnail.dataUrl);
            const mimeType = preset.thumbnail.type || blob.type || "image/png";
            const isVideo = isVideoMime(mimeType);
            const cacheKey = scopedKey(user, "media");
            await putBlob(cacheKey, blob);
            let posterKey: string | undefined;
            if (isVideo && preset.thumbnail.posterDataUrl) {
              try {
                const posterBlob = decodeDataUrl(preset.thumbnail.posterDataUrl);
                posterKey = scopedKey(user, "poster");
                await putBlob(posterKey, posterBlob);
              } catch {
                posterKey = undefined;
              }
            }
            const ext = isVideo ? "mp4" : mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
            const baseName = preset.title.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "preset-media";
            images.push({
              id: newId("ref"),
              cacheKey,
              filename: `${baseName}.${ext}`,
              mimeType,
              ...(posterKey ? { posterKey } : {}),
            });
          } catch {
            // Skip unreadable media blob so remaining cards and folder structure still convert.
          }
        }

        const item: VaultItem = {
          id: newId("item"),
          name: preset.title.trim() || preset.prompt.trim().split(/\s+/).slice(0, 4).join(" ") || "Untitled card",
          prompt: preset.prompt,
          fromPreset: true,
          ...(preset.starred ? { favorited: true } : {}),
          images,
        };
        convertedItems.push(item);
        cardIdsByLibraryFolder.get(mappedFolderId)?.push(item.id);
      }

      let existingLibraryFolders: LibraryFolder[] = [];
      try {
        const raw = localStorage.getItem(LIBRARY_FOLDERS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            existingLibraryFolders = parsed
              .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
              .map((entry) => ({
                id: typeof entry.id === "string" && entry.id ? entry.id : newId("lfolder"),
                name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Untitled folder",
                parentId: typeof entry.parentId === "string" && entry.parentId ? entry.parentId : null,
                cardIds: Array.isArray(entry.cardIds)
                  ? Array.from(new Set(entry.cardIds.filter((id): id is string => typeof id === "string")))
                  : [],
                ...(typeof entry.thumbnailKey === "string" && entry.thumbnailKey
                  ? { thumbnailKey: entry.thumbnailKey }
                  : {}),
                createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
              }));
          }
        }
      } catch {
        existingLibraryFolders = [];
      }

      const now = Date.now();
      const newLibraryFolders: LibraryFolder[] = subtreeFolders.map((folder, index) => {
        const mappedId = folderIdMap.get(folder.id)!;
        const mappedParentId =
          folder.id === rootFolder.id
            ? null
            : folder.parentId
              ? (folderIdMap.get(folder.parentId) ?? null)
              : null;
        return {
          id: mappedId,
          name: folder.name.trim() || "Untitled folder",
          parentId: mappedParentId,
          cardIds: cardIdsByLibraryFolder.get(mappedId) ?? [],
          createdAt: now + index,
        };
      });

      const mergedFolders = [...existingLibraryFolders, ...newLibraryFolders];
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(mergedFolders));
      window.dispatchEvent(new CustomEvent("library-folders-updated", { detail: { openFolderId: null } }));

      const datasets = [...get().datasets];
      if (convertedItems.length > 0) {
        let handmade = datasets.find((page) => page.id === "handmade");
        if (!handmade) {
          handmade = { id: "handmade", name: "Handmade cards", importedAt: new Date().toISOString(), items: [] };
          datasets.push(handmade);
        } else {
          const index = datasets.indexOf(handmade);
          handmade = { ...handmade, items: [...handmade.items] };
          datasets[index] = handmade;
        }
        handmade.items.push(...convertedItems);
      }

      if (user) {
        for (const item of convertedItems) {
          cloudArchived.cards.delete(item.id);
        }
        if (convertedItems.length > 0) {
          cloudArchived.datasets.delete("handmade");
        }
        set({ datasets, screen: { name: "blank" }, selectMode: false, selected: [] });
        if (convertedItems.length > 0) scheduleAutoSync(true);
      } else {
        if (convertedItems.length > 0) writeDatasets(datasets);
        set({ datasets, screen: { name: "blank" }, selectMode: false, selected: [] });
      }

      get().toast(
        `Converted "${rootFolder.name}" (${convertedItems.length} card${convertedItems.length === 1 ? "" : "s"}) to Library folders.`,
      );
    },
    savePresetDraft: async (draft) => {
      const title = draft.title.trim();
      const prompt = draft.prompt.trim();
      if (!title || !prompt) throw new Error("Title and prompt are required.");
      if (get().presets.some((preset) => preset.id !== draft.id && preset.title.toLowerCase() === title.toLowerCase())) {
        throw new Error("A preset with that title already exists.");
      }
      const current = get().presets.find((preset) => preset.id === draft.id);
      const preset: Preset = {
        ...(current ?? { id: newId("preset"), createdAt: Date.now(), tags: [] }),
        title,
        prompt,
        ...(draft.folderId ? { folderId: draft.folderId } : { folderId: undefined }),
        ...(draft.starred !== undefined ? { starred: draft.starred || undefined } : {}),
        ...(draft.tags !== undefined ? { tags: draft.tags.length ? draft.tags : undefined } : {}),
      };
      if (draft.thumbnail) preset.thumbnail = draft.thumbnail;
      else delete preset.thumbnail;
      if (!preset.folderId) delete preset.folderId;
      if (!preset.starred) delete preset.starred;
      if (!preset.tags?.length) delete preset.tags;
      if (get().cloudUser) {
        cloudArchived.presets.delete(preset.id);
      } else {
        await savePreset(preset);
      }
      const presets = get().presets.some((item) => item.id === preset.id)
        ? get().presets.map((item) => (item.id === preset.id ? preset : item))
        : [...get().presets, preset];
      set({ presets });
      if (get().cloudUser) scheduleAutoSync(true);
      get().toast("Preset saved.");
    },
    updatePreset: async (id, patch) => {
      const current = get().presets.find((preset) => preset.id === id);
      if (!current) return;
      const next = { ...current, ...patch };
      if (!next.folderId) delete next.folderId;
      if (!next.thumbnail) delete next.thumbnail;
      if (patch.tags && !patch.tags.length) delete next.tags;
      if (get().cloudUser) {
        cloudArchived.presets.delete(next.id);
        set({ presets: get().presets.map((preset) => (preset.id === id ? next : preset)) });
        scheduleAutoSync(true);
        return;
      }
      await savePreset(next);
      set({ presets: get().presets.map((preset) => (preset.id === id ? next : preset)) });
    },
    deletePreset: async (id) => {
      if (get().cloudUser) {
        cloudArchived.presets.add(id);
      } else {
        await removePreset(id);
      }
      const screen = get().screen;
      const leaving = screen.name === "preset" && screen.id === id;
      set({ presets: get().presets.filter((preset) => preset.id !== id) });
      if (get().cloudUser) scheduleAutoSync(true);
      if (leaving) get().goBack();
      get().toast("Preset deleted.");
    },
    deleteSelectedPresets: async () => {
      const ids = get().selected;
      if (get().cloudUser) {
        for (const id of ids) cloudArchived.presets.add(id);
      } else {
        await removePresets(ids);
      }
      set({ presets: get().presets.filter((preset) => !ids.includes(preset.id)), selected: [], selectMode: false });
      if (get().cloudUser) scheduleAutoSync(true);
      get().toast("Selected presets deleted.");
    },
    moveSelected: async (folderId) => {
      const ids = new Set(get().selected);
      const next = get().presets.map((preset) => {
        if (!ids.has(preset.id)) return preset;
        const copy = { ...preset };
        if (folderId) copy.folderId = folderId;
        else delete copy.folderId;
        return copy;
      });
      if (!get().cloudUser) {
        for (const preset of next) {
          if (ids.has(preset.id)) await savePreset(preset);
        }
      }
      set({ presets: next, selected: [], selectMode: false });
      if (get().cloudUser) scheduleAutoSync(true);
      get().toast("Presets moved.");
    },
    createOrRenameFolder: async (name, options) => {
      const clean = name.trim();
      if (!clean) throw new Error("Enter a folder name.");
      const id = options?.id;
      const parentId = id ? get().folders.find((folder) => folder.id === id)?.parentId ?? null : options?.parentId ?? null;
      if (
        get().folders.some(
          (folder) => folder.id !== id && (folder.parentId || null) === parentId && folder.name.toLowerCase() === clean.toLowerCase(),
        )
      ) {
        throw new Error("A folder with that name already exists here.");
      }
      const isCloud = !!get().cloudUser;
      if (id) {
        const current = get().folders.find((folder) => folder.id === id);
        if (!current) throw new Error("Folder not found.");
        const next = { ...current, name: clean };
        if (isCloud) {
          cloudArchived.folders.delete(next.id);
        } else {
          await saveFolder(next);
        }
        set({ folders: get().folders.map((folder) => (folder.id === id ? next : folder)) });
      } else {
        const folder: Folder = {
          id: newId("folder"),
          name: clean,
          createdAt: Date.now(),
          ...(parentId ? { parentId } : {}),
        };
        if (isCloud) {
          cloudArchived.folders.delete(folder.id);
        } else {
          await saveFolder(folder);
        }
        set({ folders: [...get().folders, folder] });
      }
      if (isCloud) scheduleAutoSync(true);
      get().toast("Folder saved.");
    },
    deleteFolder: async (id) => {
      const folder = get().folders.find((entry) => entry.id === id);
      if (!folder) return;
      const parentId = folder.parentId;
      const folders = get()
        .folders.filter((entry) => entry.id !== id)
        .map((entry) => {
          if (entry.parentId !== id) return entry;
          const copy = { ...entry };
          if (parentId) copy.parentId = parentId;
          else delete copy.parentId;
          return copy;
        });
      const presets = get().presets.map((preset) => {
        if (preset.folderId !== id) return preset;
        const copy = { ...preset };
        if (parentId) copy.folderId = parentId;
        else delete copy.folderId;
        return copy;
      });
      if (get().cloudUser) {
        cloudArchived.folders.add(id);
        set({ folders, presets });
        scheduleAutoSync(true);
      } else {
        for (const entry of folders) await saveFolder(entry);
        for (const preset of presets) {
          if (get().presets.find((item) => item.id === preset.id)?.folderId === id) await savePreset(preset);
        }
        await removeFolderRecord(id);
        set({ folders, presets });
      }
      get().toast("Folder removed. Its contents stayed in the parent.");
    },
    exportPresets: (folder) => {
      if (!folder) {
        downloadJson(
          {
            format: "comfyui-pwa-created-presets",
            version: 1,
            exportedAt: new Date().toISOString(),
            presets: get().presets,
            folders: get().folders,
          },
          "comfyui-created-presets.json",
        );
        get().toast("Presets exported.");
        return;
      }
      const presets = get()
        .presets.filter((preset) => preset.folderId === folder.id)
        .map(({ folderId: _folderId, ...preset }) => preset);
      const slug = folder.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "preset-folder";
      downloadJson(
        { format: "comfyui-pwa-created-preset-folder", version: 1, exportedAt: new Date().toISOString(), folder: { name: folder.name }, presets },
        `${slug}.json`,
      );
      get().toast("Folder exported.");
    },
    importPresets: async (file, intoFolder) => {
      const isCloud = !!get().cloudUser;
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("The selected file is not valid JSON.");
      }
      if (intoFolder) {
        const record = parsed as { format?: string; folder?: { name?: string }; presets?: unknown[] };
        if (record.format !== "comfyui-pwa-created-preset-folder" || typeof record.folder?.name !== "string" || !Array.isArray(record.presets)) {
          throw new Error("This file is not an exported preset folder.");
        }
        await get().createOrRenameFolder(record.folder.name, { parentId: null });
        const folder = [...get().folders].reverse().find((entry) => entry.name === record.folder?.name && !entry.parentId);
        if (!folder) throw new Error("Could not create the folder.");
        let added = 0;
        for (const [index, entry] of record.presets.entries()) {
          const preset = cleanPreset(entry, index);
          if (!preset) continue;
          if (get().presets.some((item) => item.title.toLowerCase() === preset.title.toLowerCase())) continue;
          preset.id = newId("preset");
          preset.folderId = folder.id;
          if (isCloud) {
            cloudArchived.presets.delete(preset.id);
          } else {
            await savePreset(preset);
          }
          set({ presets: [...get().presets, preset] });
          added += 1;
        }
        if (!added) throw new Error("The folder file had no new presets.");
        if (isCloud) scheduleAutoSync(true);
        get().toast(`Imported ${added} presets into ${folder.name}.`);
        return;
      }
      const source = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { presets?: unknown }).presets)
          ? (parsed as { presets: unknown[] }).presets
          : null;
      if (!source) throw new Error("This file does not contain a presets list.");
      const importedFolders =
        parsed && typeof parsed === "object" && Array.isArray((parsed as { folders?: unknown }).folders)
          ? ((parsed as { folders: unknown[] }).folders as Folder[])
          : [];
      for (const folder of importedFolders) {
        if (!folder || typeof folder.id !== "string" || typeof folder.name !== "string") continue;
        if (get().folders.some((entry) => entry.id === folder.id)) continue;
        if (isCloud) {
          cloudArchived.folders.delete(folder.id);
        } else {
          await saveFolder(folder);
        }
        set({ folders: [...get().folders, folder] });
      }
      let added = 0;
      for (const [index, entry] of source.entries()) {
        const preset = cleanPreset(entry, index);
        if (!preset) continue;
        if (get().presets.some((item) => item.id === preset.id || item.title.toLowerCase() === preset.title.toLowerCase())) continue;
        if (preset.folderId && !get().folders.some((folder) => folder.id === preset.folderId)) delete preset.folderId;
        if (isCloud) {
          cloudArchived.presets.delete(preset.id);
        } else {
          await savePreset(preset);
        }
        set({ presets: [...get().presets, preset] });
        added += 1;
      }
      if (isCloud && added) scheduleAutoSync(true);
      get().toast(added ? `${added} presets imported.` : "Nothing new to import. Duplicates were skipped.");
    },
  };
});

export function allCards(datasets: Dataset[]) {
  return datasets.flatMap((page) => page.items);
}

export function visibleVaultCards(datasets: Dataset[], favoritesOnly: boolean) {
  return allCards(datasets).filter((item) => (favoritesOnly ? !!item.favorited : !item.favorited));
}
