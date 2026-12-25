import { create } from "zustand";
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
import {
  LIBRARY_FOLDERS_UPDATED_EVENT,
  SYSTEM_RESTORED_FOLDER_ID,
  SYSTEM_RESTORED_FOLDER_NAME,
  isSystemLibraryFolder,
  normalizeLibraryFoldersList,
  pruneCardIdsFromLibraryFolders,
} from "./library-folder-refs";
import { normalizeLoras } from "./lora-models";
import {
  LIBRARY_FOLDERS_KEY,
  UI_KEY,
  type Dataset,
  type Folder,
  type LibraryFolder,
  type LoraSelection,
  type Preset,
  type Screen,
  type Thumbnail,
  type VaultItem,
} from "./types";

type Notice = { text: string; error?: boolean } | null;

type UiPrefs = { layouts: Record<string, boolean>; starredOnly: boolean };

let bootPromise: Promise<void> | null = null;

function readPrefs(): UiPrefs {
  try {
    const value = JSON.parse(localStorage.getItem(UI_KEY) || "{}") as Partial<UiPrefs>;
    const layouts = value.layouts && typeof value.layouts === "object" ? value.layouts : {};
    return { layouts, starredOnly: !!value.starredOnly };
  } catch {
    return { layouts: {}, starredOnly: false };
  }
}

function persistPrefs(prefs: UiPrefs) {
  localStorage.setItem(UI_KEY, JSON.stringify(prefs));
}

type State = {
  ready: boolean;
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
  setScreen: (screen: Screen) => void;
  setFolderId: (folderId: string | null) => void;
  goBack: () => void;
  toast: (text: string, error?: boolean) => void;
  toggleLayout: (pageId: string) => void;
  toggleStarredOnly: () => void;
  toggleSelect: () => void;
  clearSelect: () => void;
  toggleSelected: (id: string) => void;
  setSelected: (ids: string[]) => void;
  importFile: (file: File, options: { useImages: boolean; usePrompts: boolean; skipDuplicates: boolean }) => Promise<string>;
  importBackup: (
    file: File,
    options: { skipExisting: boolean; routeRestoredCardsToRestoredFolder?: boolean },
  ) => Promise<string>;
  addCard: (prompt: string, file: File | null) => Promise<string>;
  updateCardTitle: (id: string, name: string) => void;
  updateCardPrompt: (id: string, prompt: string) => void;
  updateCardHookedPrompts: (id: string, hookedPrompts: string) => void;
  updateCardVideoPrompts: (id: string, videoPrompts: string[]) => void;
  updateCardLoras: (id: string, loras: LoraSelection[]) => void;
  toggleCardFavorite: (id: string) => void;
  setCardsFavorite: (ids: string[], favorited: boolean) => void;
  setCardImage: (
    id: string,
    file: File,
    options?: {
      posterBlob?: Blob;
      sourceVideoBlob?: Blob;
      sourceVideoName?: string;
      preserveSourceVideo?: boolean;
    },
  ) => Promise<void>;
  updateCardPoster: (id: string, posterBlob: Blob) => Promise<void>;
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

export const useVault = create<State>((set, get) => ({
  ready: false,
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
      set({
        ready: true,
        datasets: readDatasets(),
        presets,
        folders,
        layouts: prefs.layouts,
        starredOnly: prefs.starredOnly,
      });
    })();
    return bootPromise;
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
    persistPrefs({ layouts, starredOnly: get().starredOnly });
    set({ layouts });
  },
  toggleStarredOnly: () => {
    const starredOnly = !get().starredOnly;
    persistPrefs({ layouts: get().layouts, starredOnly });
    set({ starredOnly });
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
    const skipExisting = options.skipExisting;
    const routeToRestored = Boolean(options.routeRestoredCardsToRestoredFolder);

    // 1. Restore blobs into IndexedDB preserving exact keys
    const blobKeyMap = new Map<string, string>();
    const blobKeys = Object.keys(payload.blobs);
    let restoredBlobs = 0;
    let skippedBlobs = 0;
    for (const oldKey of blobKeys) {
      const entry = payload.blobs[oldKey];
      try {
        const existingBlob = skipExisting ? await getBlob(oldKey) : null;
        if (existingBlob) {
          blobKeyMap.set(oldKey, oldKey);
          skippedBlobs += 1;
          continue;
        }
        const blob = decodeDataUrl(entry.dataUrl);
        await putBlob(oldKey, blob);
        blobKeyMap.set(oldKey, oldKey);
        restoredBlobs += 1;
      } catch {
        skippedBlobs += 1;
      }
    }

    // 2. Merge datasets and cards additively without wiping existing data
    const existingDatasets = get().datasets.map((page) => ({ ...page, items: [...page.items] }));
    const existingCardIds = new Set(existingDatasets.flatMap((page) => page.items.map((item) => item.id)));
    const cardIdMap = new Map<string, string>();
    const restoredCardIds: string[] = [];
    let restoredCards = 0;
    let skippedCards = 0;

    for (const srcPage of payload.datasets) {
      let targetPage = existingDatasets.find((page) => page.id === srcPage.id);
      for (const srcItem of srcPage.items) {
        if (existingCardIds.has(srcItem.id) && skipExisting) {
          cardIdMap.set(srcItem.id, srcItem.id);
          skippedCards += 1;
          continue;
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
        restoredCardIds.push(nextItemId);
        restoredCards += 1;
      }
    }

    if (restoredCards > 0) {
      writeDatasets(existingDatasets);
    }

    // 3. Merge Library folders (preserving hierarchy & thumbnails + system folders)
    let existingLibraryFolders: LibraryFolder[] = [];
    try {
      const rawFolders = localStorage.getItem(LIBRARY_FOLDERS_KEY);
      if (rawFolders) {
        existingLibraryFolders = normalizeLibraryFoldersList(JSON.parse(rawFolders) as unknown, {
          ensureSystem: true,
        });
      } else {
        existingLibraryFolders = normalizeLibraryFoldersList([], { ensureSystem: true });
      }
    } catch {
      existingLibraryFolders = normalizeLibraryFoldersList([], { ensureSystem: true });
    }

    const existingFolderById = new Map(existingLibraryFolders.map((folder) => [folder.id, folder]));
    const folderIdMap = new Map<string, string>();
    const importedUserFolders = payload.libraryFolders.filter((f) => !isSystemLibraryFolder(f));
    const importedFolderIdSet = new Set(importedUserFolders.map((f) => f.id));

    for (const srcFolder of importedUserFolders) {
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
    const restoredCardIdSet = new Set(restoredCardIds);

    for (const srcFolder of importedUserFolders) {
      const mappedId = folderIdMap.get(srcFolder.id)!;
      const mappedCardIds = Array.from(
        new Set(
          srcFolder.cardIds
            .map((id) => cardIdMap.get(id) ?? id)
            .filter((id) => !(routeToRestored && restoredCardIdSet.has(id))),
        ),
      );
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

    const shouldWriteRestoredCards = routeToRestored && restoredCardIds.length > 0;
    if (shouldWriteRestoredCards) {
      const normalized = normalizeLibraryFoldersList(nextLibraryFolders, { ensureSystem: true }).map(
        (folder) => {
          if (folder.id === SYSTEM_RESTORED_FOLDER_ID) {
            return {
              ...folder,
              cardIds: Array.from(new Set([...folder.cardIds, ...restoredCardIds])),
            };
          }
          const filtered = folder.cardIds.filter((id) => !restoredCardIdSet.has(id));
          return filtered.length === folder.cardIds.length ? folder : { ...folder, cardIds: filtered };
        },
      );
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, {
          detail: { openFolderId: SYSTEM_RESTORED_FOLDER_ID },
        }),
      );
    } else if (importedUserFolders.length > 0) {
      const normalized = normalizeLibraryFoldersList(nextLibraryFolders, { ensureSystem: true });
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(normalized));
      const shouldResetRoot =
        payload.scope?.type === "folder-category" || payload.scope?.type === "library-folder";
      window.dispatchEvent(
        new CustomEvent(LIBRARY_FOLDERS_UPDATED_EVENT, {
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
      restoredPresets += 1;
    }

    const targetScreen: Screen = shouldWriteRestoredCards
      ? { name: "blank" }
      : payload.scope?.type === "folder-category" || payload.scope?.type === "library-folder"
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

    const parts: string[] = [];
    if (restoredCards > 0 || skippedCards > 0) parts.push(`${restoredCards} card${restoredCards === 1 ? "" : "s"}`);
    if (restoredFolders > 0 || skippedFolders > 0) parts.push(`${restoredFolders} folder${restoredFolders === 1 ? "" : "s"}`);
    if (restoredBlobs > 0) parts.push(`${restoredBlobs} media`);
    if (restoredPresets > 0) parts.push(`${restoredPresets} preset${restoredPresets === 1 ? "" : "s"}`);
    if (restoredPresetFolders > 0) parts.push(`${restoredPresetFolders} preset dir${restoredPresetFolders === 1 ? "" : "s"}`);
    const skippedTotal = skippedCards + skippedFolders + skippedBlobs;
    const restoredDest = shouldWriteRestoredCards ? ` into "${SYSTEM_RESTORED_FOLDER_NAME}"` : "";
    const summary =
      parts.length > 0
        ? `Restored ${parts.join(", ")}${restoredDest}${skippedTotal > 0 ? ` (${skippedTotal} already existed)` : ""}.`
        : skippedTotal > 0
          ? "Everything in this backup is already in your Library."
          : "Backup imported.";
    get().toast(summary);
    return summary;
  },
  addCard: async (prompt, file) => {
    const item = await createCard(prompt, file);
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
    writeDatasets(datasets);
    set({ datasets });
  },
  updateCardPrompt: (id, prompt) => {
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === id ? { ...item, prompt } : item)),
    }));
    writeDatasets(datasets);
    set({ datasets });
  },
  updateCardHookedPrompts: (id, hookedPrompts) => {
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === id ? { ...item, hookedPrompts } : item)),
    }));
    writeDatasets(datasets);
    set({ datasets });
  },
  updateCardVideoPrompts: (id, videoPrompts) => {
    const normalized = [videoPrompts[0] ?? "", videoPrompts[1] ?? "", videoPrompts[2] ?? ""];
    const hasAny = normalized.some((value) => value.trim().length > 0);
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => {
        if (item.id !== id) return item;
        if (hasAny) return { ...item, videoPrompts: normalized };
        const { videoPrompts: _removed, ...rest } = item;
        return rest;
      }),
    }));
    writeDatasets(datasets);
    set({ datasets });
  },
  updateCardLoras: (id, loras) => {
    const cleaned = normalizeLoras(loras);
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => {
        if (item.id !== id) return item;
        if (cleaned.length > 0) return { ...item, loras: cleaned };
        const { loras: _removed, ...rest } = item;
        return rest;
      }),
    }));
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
    writeDatasets(datasets);
    set({ datasets });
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
  setCardImage: async (id, file, options) => {
    if (!isImageOrMp4(file)) throw new Error("Choose an image or an MP4 video.");
    if (file.size > 16 * 1024 * 1024) throw new Error("Choose a file smaller than 16 MB.");
    const mediaBlobKeys = (image: VaultItem["images"][number]) => [
      image.cacheKey,
      ...(image.posterKey ? [image.posterKey] : []),
      ...(image.sourceVideoKey ? [image.sourceVideoKey] : []),
    ];
    const target = get()
      .datasets.flatMap((page) => page.items)
      .find((item) => item.id === id);
    if (!target) throw new Error("Card not found.");
    const prevImage = target.images[0];
    const hadMedia = target.images.length > 0;
    const isVideo = isVideoMime(file.type);
    const removedKeys = target.images.flatMap(mediaBlobKeys);
    const cacheKey = newId("media");
    await putBlob(cacheKey, file);
    let posterKey: string | undefined;
    let sourceVideoKey: string | undefined;
    let sourceVideoName: string | undefined;
    if (isVideo) {
      if (options?.posterBlob) {
        posterKey = newId("poster");
        await putBlob(posterKey, options.posterBlob);
      } else {
        try {
          const poster = await videoPosterBlob(file);
          posterKey = newId("poster");
          await putBlob(posterKey, poster.blob);
        } catch {
          posterKey = undefined;
        }
      }
    } else if (options?.sourceVideoBlob) {
      sourceVideoKey = newId("srcvid");
      sourceVideoName = options.sourceVideoName || "video.mp4";
      await putBlob(sourceVideoKey, options.sourceVideoBlob);
    } else if (options?.preserveSourceVideo && prevImage) {
      if (prevImage.sourceVideoKey) {
        sourceVideoKey = prevImage.sourceVideoKey;
        sourceVideoName = prevImage.sourceVideoName || "video.mp4";
      } else if (isVideoMime(prevImage.mimeType)) {
        sourceVideoKey = prevImage.cacheKey;
        sourceVideoName = prevImage.filename || "video.mp4";
      }
    }
    const nextMedia = {
      id: newId("ref"),
      cacheKey,
      filename: file.name || (isVideo ? "video.mp4" : "image"),
      mimeType: file.type || "image/png",
      ...(posterKey ? { posterKey } : {}),
      ...(sourceVideoKey ? { sourceVideoKey } : {}),
      ...(sourceVideoName ? { sourceVideoName } : {}),
    };
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === id ? { ...item, images: [nextMedia] } : item)),
    }));
    writeDatasets(datasets);
    const stillUsed = new Set(
      datasets.flatMap((page) => page.items).flatMap((item) => item.images.flatMap(mediaBlobKeys)),
    );
    await deleteBlobs(removedKeys.filter((key) => !stillUsed.has(key)));
    set({ datasets });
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
  updateCardPoster: async (id, posterBlob) => {
    const mediaBlobKeys = (image: VaultItem["images"][number]) => [
      image.cacheKey,
      ...(image.posterKey ? [image.posterKey] : []),
      ...(image.sourceVideoKey ? [image.sourceVideoKey] : []),
    ];
    const target = get()
      .datasets.flatMap((page) => page.items)
      .find((item) => item.id === id);
    const active = target?.images[0];
    if (!target || !active) return;
    const oldPosterKey = active.posterKey;
    const nextPosterKey = newId("poster");
    await putBlob(nextPosterKey, posterBlob);
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) =>
        item.id === id
          ? {
              ...item,
              images: [{ ...active, posterKey: nextPosterKey }],
            }
          : item,
      ),
    }));
    writeDatasets(datasets);
    if (oldPosterKey) {
      const stillUsed = new Set(
        datasets.flatMap((page) => page.items).flatMap((item) => item.images.flatMap(mediaBlobKeys)),
      );
      if (!stillUsed.has(oldPosterKey)) {
        await deleteBlobs([oldPosterKey]).catch(() => {});
      }
    }
    set({ datasets });
    get().toast("Video thumbnail updated.");
  },
  clearCardImage: async (id) => {
    const mediaBlobKeys = (image: VaultItem["images"][number]) => [
      image.cacheKey,
      ...(image.posterKey ? [image.posterKey] : []),
      ...(image.sourceVideoKey ? [image.sourceVideoKey] : []),
    ];
    const target = get()
      .datasets.flatMap((page) => page.items)
      .find((item) => item.id === id);
    if (!target || !target.images.length) return;
    const wasVideo = isVideoMime(target.images[0]?.mimeType);
    const removedKeys = target.images.flatMap(mediaBlobKeys);
    const datasets = get().datasets.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === id ? { ...item, images: [] } : item)),
    }));
    writeDatasets(datasets);
    const stillUsed = new Set(
      datasets.flatMap((page) => page.items).flatMap((item) => item.images.flatMap(mediaBlobKeys)),
    );
    await deleteBlobs(removedKeys.filter((key) => !stillUsed.has(key)));
    set({ datasets });
    get().toast(wasVideo ? "Video cleared." : "Image cleared.");
  },
  deleteCards: async (ids) => {
    const mediaBlobKeys = (image: VaultItem["images"][number]) => [
      image.cacheKey,
      ...(image.posterKey ? [image.posterKey] : []),
      ...(image.sourceVideoKey ? [image.sourceVideoKey] : []),
    ];
    const idSet = new Set(ids);
    const removed: VaultItem[] = [];
    const datasets = get()
      .datasets.map((page) => ({
        ...page,
        items: page.items.filter((item) => {
          if (!idSet.has(item.id)) return true;
          removed.push(item);
          return false;
        }),
      }))
      .filter((page) => page.items.length > 0);
    writeDatasets(datasets);
    await deleteBlobs(removed.flatMap((item) => item.images.flatMap(mediaBlobKeys)));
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
    if (leaving) get().goBack();
    get().toast(removed.length === 1 ? "Card deleted." : `${removed.length} cards deleted.`);
  },
  clearLibrary: async () => {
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
    await savePreset(preset);
    const current = get().screen;
    set({
      presets: [...get().presets, preset],
      screen: { name: "preset", id: preset.id },
      returnTo: { screen: current, folderId: get().folderId },
    });
    get().toast("Copied into Created Presets.");
  },
  convertPreset: async (id) => {
    const preset = get().presets.find((entry) => entry.id === id);
    if (!preset) throw new Error("That preset is gone.");
    const images: VaultItem["images"] = [];
    if (preset.thumbnail?.dataUrl) {
      const blob = decodeDataUrl(preset.thumbnail.dataUrl);
      const mimeType = preset.thumbnail.type || blob.type || "image/png";
      const isVideo = isVideoMime(mimeType);
      const cacheKey = newId("media");
      await putBlob(cacheKey, blob);
      let posterKey: string | undefined;
      if (isVideo && preset.thumbnail.posterDataUrl) {
        try {
          const posterBlob = decodeDataUrl(preset.thumbnail.posterDataUrl);
          posterKey = newId("poster");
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
    writeDatasets(datasets);
    set({ datasets, screen: { name: "vault" }, selectMode: false, selected: [] });
    get().toast("Converted to prompt card.");
  },
  convertPresetFolderToLibrary: async (folderId) => {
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
          const cacheKey = newId("media");
          await putBlob(cacheKey, blob);
          let posterKey: string | undefined;
          if (isVideo && preset.thumbnail.posterDataUrl) {
            try {
              const posterBlob = decodeDataUrl(preset.thumbnail.posterDataUrl);
              posterKey = newId("poster");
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
      writeDatasets(datasets);
    }

    set({ datasets, screen: { name: "blank" }, selectMode: false, selected: [] });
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
    await savePreset(preset);
    const presets = get().presets.some((item) => item.id === preset.id)
      ? get().presets.map((item) => (item.id === preset.id ? preset : item))
      : [...get().presets, preset];
    set({ presets });
    get().toast("Preset saved.");
  },
  updatePreset: async (id, patch) => {
    const current = get().presets.find((preset) => preset.id === id);
    if (!current) return;
    const next = { ...current, ...patch };
    if (!next.folderId) delete next.folderId;
    if (!next.thumbnail) delete next.thumbnail;
    if (patch.tags && !patch.tags.length) delete next.tags;
    await savePreset(next);
    set({ presets: get().presets.map((preset) => (preset.id === id ? next : preset)) });
  },
  deletePreset: async (id) => {
    await removePreset(id);
    const screen = get().screen;
    const leaving = screen.name === "preset" && screen.id === id;
    set({ presets: get().presets.filter((preset) => preset.id !== id) });
    if (leaving) get().goBack();
    get().toast("Preset deleted.");
  },
  deleteSelectedPresets: async () => {
    const ids = get().selected;
    await removePresets(ids);
    set({ presets: get().presets.filter((preset) => !ids.includes(preset.id)), selected: [], selectMode: false });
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
    for (const preset of next) {
      if (ids.has(preset.id)) await savePreset(preset);
    }
    set({ presets: next, selected: [], selectMode: false });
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
    if (id) {
      const current = get().folders.find((folder) => folder.id === id);
      if (!current) throw new Error("Folder not found.");
      const next = { ...current, name: clean };
      await saveFolder(next);
      set({ folders: get().folders.map((folder) => (folder.id === id ? next : folder)) });
    } else {
      const folder: Folder = {
        id: newId("folder"),
        name: clean,
        createdAt: Date.now(),
        ...(parentId ? { parentId } : {}),
      };
      await saveFolder(folder);
      set({ folders: [...get().folders, folder] });
    }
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
    for (const entry of folders) await saveFolder(entry);
    for (const preset of presets) {
      if (get().presets.find((item) => item.id === preset.id)?.folderId === id) await savePreset(preset);
    }
    await removeFolderRecord(id);
    set({ folders, presets });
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
        await savePreset(preset);
        set({ presets: [...get().presets, preset] });
        added += 1;
      }
      if (!added) throw new Error("The folder file had no new presets.");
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
      await saveFolder(folder);
      set({ folders: [...get().folders, folder] });
    }
    let added = 0;
    for (const [index, entry] of source.entries()) {
      const preset = cleanPreset(entry, index);
      if (!preset) continue;
      if (get().presets.some((item) => item.id === preset.id || item.title.toLowerCase() === preset.title.toLowerCase())) continue;
      if (preset.folderId && !get().folders.some((folder) => folder.id === preset.folderId)) delete preset.folderId;
      await savePreset(preset);
      set({ presets: [...get().presets, preset] });
      added += 1;
    }
    get().toast(added ? `${added} presets imported.` : "Nothing new to import. Duplicates were skipped.");
  },
}));

export function allCards(datasets: Dataset[]) {
  return datasets.flatMap((page) => page.items);
}

export function visibleVaultCards(datasets: Dataset[], favoritesOnly: boolean) {
  return allCards(datasets).filter((item) => (favoritesOnly ? !!item.favorited : !item.favorited));
}
