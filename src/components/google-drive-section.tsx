import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  Film,
  Folder as FolderIcon,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Pencil,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  auth,
  clearCachedDriveAccessToken,
  connectGoogleDriveToken,
  friendlyAuthError,
  getAuthErrorCode,
  getCachedDriveAccessToken,
} from "@/lib/firebase";
import { isVideoMime, loadFolders, loadPresets } from "@/lib/vault/db";
import { useCulledBlobUrl, useMediaInView } from "@/lib/vault/media-culling";
import {
  buildExportPlan,
  buildVaultExportPayload,
  formatExportBytes,
  getActiveScopeLabel,
  listAllBlobKeysReadOnly,
  readLibraryFoldersSafe,
  type CustomBackupSelection,
  type ExportActiveMode,
  type ExportModeChoice,
} from "@/lib/vault/export-plan";
import { normalizeVaultExportPayload } from "@/lib/vault/backup-format";
import {
  DriveAuthError,
  deleteDriveBackup,
  downloadDriveBackup,
  listDriveBackups,
  renameDriveBackup,
  uploadDriveBackup,
  type DriveBackupFile,
} from "@/lib/vault/google-drive";
import {
  LIBRARY_FOLDERS_UPDATED_EVENT,
  SYSTEM_RESTORED_FOLDER_NAME,
  SYSTEM_TRANSFER_FOLDER_ID,
  SYSTEM_TRANSFERRED_FOLDER_NAME,
  migrateCardsFromTransferToTransferred,
  useTransferHighlightIds,
} from "@/lib/vault/library-folder-refs";
import { allCards, useVault } from "@/lib/vault/store";
import type { Folder, Preset, VaultItem } from "@/lib/vault/types";

function splitFilenameExt(filename: string): { base: string; ext: string } {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return { base: filename, ext: ".json" };
  return { base: filename.slice(0, dot), ext: filename.slice(dot) };
}

function sanitizeFilenameBase(raw: string, ext: string): string {
  let cleaned = raw.trim();
  const lowerExt = ext.toLowerCase();
  while (lowerExt && cleaned.toLowerCase().endsWith(lowerExt)) {
    cleaned = cleaned.slice(0, -lowerExt.length).trim();
  }
  cleaned = cleaned.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
  return cleaned;
}

function buildFinalFilename(rawBase: string, ext: string, fallbackBase: string): string {
  const safeBase = sanitizeFilenameBase(rawBase, ext) || fallbackBase;
  return `${safeBase}${ext}`;
}

type RestorePreviewCard = {
  id: string;
  name: string;
  isVideo: boolean;
  blob: Blob | null;
  loraCount: number;
};

type RestorePreviewState =
  | { status: "loading" }
  | { status: "ready"; cards: RestorePreviewCard[] }
  | { status: "error"; error: string };

function dataUrlToImageBlob(dataUrl: string, fallbackMime: string): Blob | null {
  if (!dataUrl.startsWith("data:")) return null;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const isBase64 = /;base64$/i.test(header);
  const rawMime = header.replace(/;base64$/i, "").trim() || fallbackMime;
  if (!rawMime.toLowerCase().startsWith("image/")) return null;
  try {
    if (isBase64) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: rawMime });
    }
    return new Blob([decodeURIComponent(body)], { type: rawMime });
  } catch {
    return null;
  }
}

function extractRestorePreviewCards(rawJson: string): RestorePreviewCard[] {
  const parsed: unknown = JSON.parse(rawJson);
  const payload = normalizeVaultExportPayload(parsed);
  const cards: RestorePreviewCard[] = [];
  for (const page of payload.datasets) {
    for (const card of page.items) {
      const media = card.images[0];
      const isVideo = isVideoMime(media?.mimeType);
      const key = isVideo ? media?.posterKey : media?.cacheKey;
      const entry = key ? payload.blobs[key] : undefined;
      const blob = entry ? dataUrlToImageBlob(entry.dataUrl, entry.mimeType) : null;
      cards.push({
        id: card.id,
        name: card.name,
        isVideo,
        blob,
        loraCount: card.loras?.length ?? 0,
      });
    }
  }
  return cards;
}

export type DriveDialogTab = "backup" | "restore";

function formatDriveDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function GoogleMark({ className = "size-4 shrink-0" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function GoogleDriveDrawerSection({
  activeMode,
  activeFolderId,
  onOpenManager,
  onCloseDrawer,
}: {
  activeMode: ExportActiveMode;
  activeFolderId: string | null;
  onOpenManager: (tab: DriveDialogTab) => void;
  onCloseDrawer: () => void;
}) {
  const toast = useVault((s) => s.toast);

  const [connected, setConnected] = useState(() => Boolean(getCachedDriveAccessToken()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return onAuthStateChanged(auth, () => {
      setConnected(Boolean(getCachedDriveAccessToken()));
    });
  }, []);

  const activeLabel = useMemo(() => {
    const folders = readLibraryFoldersSafe();
    return getActiveScopeLabel(activeMode, activeFolderId, folders);
  }, [activeMode, activeFolderId]);

  async function handleConnect() {
    setBusy(true);
    setError("");
    try {
      await connectGoogleDriveToken();
      setConnected(true);
      toast("Google Drive connected.");
    } catch (reason) {
      const code = getAuthErrorCode(reason);
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        return;
      }
      const msg = code ? friendlyAuthError(reason) : reason instanceof Error ? reason.message : "Could not connect Google Drive.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#242427]/85 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HardDrive className="size-4 shrink-0 text-[#409cff]" />
          <div className="min-w-0">
            <p className="truncate text-[12.5px] font-semibold text-[#f5f5f7]">Google Drive Backup</p>
            <p className="truncate text-[11px] text-[#8e8e93]">
              {connected ? `Active: ${activeLabel}` : "Smart JSON backup & restore"}
            </p>
          </div>
        </div>
        {connected ? (
          <span className="shrink-0 rounded-full bg-[#30d158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#70e68f]">
            Ready
          </span>
        ) : null}
      </div>

      {!connected ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConnect()}
          className="mt-2.5 flex min-h-[40px] w-full items-center justify-center gap-2.5 rounded-xl border border-white/[0.14] bg-white px-3 text-[13px] font-semibold text-[#1f1f1f] transition-colors hover:bg-[#f2f2f2] disabled:opacity-60"
        >
          <GoogleMark />
          <span>{busy ? "Opening Google…" : "Sign in with Google"}</span>
        </button>
      ) : (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onCloseDrawer();
              onOpenManager("backup");
            }}
            className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#0a84ff]/45 bg-[#0a84ff] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-60"
          >
            <Upload className="size-3.5 shrink-0" />
            <span className="truncate">Back up</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onCloseDrawer();
              onOpenManager("restore");
            }}
            className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 text-xs font-semibold text-[#f5f5f7] transition-colors hover:bg-white/[0.11] disabled:opacity-60"
          >
            <Download className="size-3.5 shrink-0 text-[#409cff]" />
            <span>Restore</span>
          </button>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-2 rounded-lg border border-[#ff453a]/30 bg-[#ff453a]/10 px-2.5 py-1.5 text-[11px] leading-snug text-[#ff857e]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function GoogleDriveBackupDialog({
  initialTab = "backup",
  activeMode,
  activeFolderId,
  onClose,
}: {
  initialTab?: DriveDialogTab;
  activeMode: ExportActiveMode;
  activeFolderId: string | null;
  onClose: () => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const storePresets = useVault((s) => s.presets);
  const storeFolders = useVault((s) => s.folders);
  const importBackup = useVault((s) => s.importBackup);
  const toast = useVault((s) => s.toast);

  const [tab, setTab] = useState<DriveDialogTab>(initialTab);
  const [token, setToken] = useState<string | null>(() => getCachedDriveAccessToken());
  const [files, setFiles] = useState<DriveBackupFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState("");
  const [skipExisting, setSkipExisting] = useState(true);
  const [error, setError] = useState("");
  const [confirmOverwrite, setConfirmOverwrite] = useState<DriveBackupFile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DriveBackupFile | null>(null);
  const [showMediaViewer, setShowMediaViewer] = useState(false);
  const [customFilenameBase, setCustomFilenameBase] = useState<string | null>(null);
  const [exportPromptOpen, setExportPromptOpen] = useState(false);
  const [exportPromptBase, setExportPromptBase] = useState("");
  const exportPromptInputRef = useRef<HTMLInputElement>(null);

  // Restore tab media viewer (downloads & holds thumbnail Blobs only while open).
  const [restoreMediaEnabled, setRestoreMediaEnabled] = useState(false);
  const [openRestoreMediaIds, setOpenRestoreMediaIds] = useState<Record<string, true>>({});
  const [hiddenRestoreMediaIds, setHiddenRestoreMediaIds] = useState<Record<string, true>>({});
  const [restoreMediaCache, setRestoreMediaCache] = useState<Record<string, RestorePreviewState>>({});
  const restoreMediaControllersRef = useRef<Map<string, AbortController>>(new Map());
  const restoreMediaRequestedRef = useRef<Set<string>>(new Set());

  // Restore tab inline rename for existing Drive exports.
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameDraftBase, setRenameDraftBase] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  // Smart backup scope state (defaults to active page, excluding Presets!)
  const [modeChoice, setModeChoice] = useState<ExportModeChoice>("current");
  const [customSelection, setCustomSelection] = useState<CustomBackupSelection>(() => ({
    mainPage: activeMode === "vault",
    favorites: activeMode === "favorites",
    libraryFolders: activeMode === "blank",
    presets: false,
  }));
  const [allIndexedDbBlobKeys, setAllIndexedDbBlobKeys] = useState<string[] | null>(null);
  const [dbPresets, setDbPresets] = useState<Preset[] | null>(null);
  const [dbPresetFolders, setDbPresetFolders] = useState<Folder[] | null>(null);

  const [libraryFolders, setLibraryFolders] = useState(() => readLibraryFoldersSafe());
  const highlightedIds = useTransferHighlightIds();

  useEffect(() => {
    const sync = () => setLibraryFolders(readLibraryFoldersSafe());
    window.addEventListener(LIBRARY_FOLDERS_UPDATED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(LIBRARY_FOLDERS_UPDATED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const isActiveTransferExport =
    modeChoice === "current" &&
    activeMode === "blank" &&
    activeFolderId === SYSTEM_TRANSFER_FOLDER_ID;

  const { transferCardCount, highlightedTransferIds } = useMemo(() => {
    const transferFolder = libraryFolders.find((f) => f.id === SYSTEM_TRANSFER_FOLDER_ID);
    if (!transferFolder) return { transferCardCount: 0, highlightedTransferIds: [] as string[] };
    const existingIds = new Set(allCards(datasets).map((card) => card.id));
    const validIds = transferFolder.cardIds.filter((id) => existingIds.has(id));
    const highlighted = validIds.filter((id) => highlightedIds.has(id));
    return { transferCardCount: validIds.length, highlightedTransferIds: highlighted };
  }, [libraryFolders, datasets, highlightedIds]);

  const [transferExportScope, setTransferExportScope] = useState<"highlighted" | "all">(() =>
    highlightedTransferIds.length > 0 ? "highlighted" : "all",
  );

  useEffect(() => {
    if (highlightedTransferIds.length === 0 && transferExportScope === "highlighted") {
      setTransferExportScope("all");
    }
  }, [highlightedTransferIds.length, transferExportScope]);

  const effectiveOnlyCardIds =
    isActiveTransferExport &&
    transferExportScope === "highlighted" &&
    highlightedTransferIds.length > 0
      ? highlightedTransferIds
      : undefined;

  const needsFullPresetsMeta =
    modeChoice === "full" || (modeChoice === "custom" && customSelection.presets);

  useEffect(() => {
    if (!needsFullPresetsMeta) return;
    let alive = true;
    void Promise.all([
      listAllBlobKeysReadOnly(),
      loadPresets().catch(() => storePresets),
      loadFolders().catch(() => storeFolders),
    ]).then(([keys, loadedPresets, loadedFolders]) => {
      if (!alive) return;
      setAllIndexedDbBlobKeys(keys);
      setDbPresets(loadedPresets.length > 0 ? loadedPresets : storePresets);
      setDbPresetFolders(loadedFolders.length > 0 ? loadedFolders : storeFolders);
    });
    return () => {
      alive = false;
    };
  }, [needsFullPresetsMeta, storePresets, storeFolders]);

  const effectivePresets = needsFullPresetsMeta && dbPresets ? dbPresets : storePresets;
  const effectivePresetFolders =
    needsFullPresetsMeta && dbPresetFolders ? dbPresetFolders : storeFolders;

  const plan = useMemo(
    () =>
      buildExportPlan({
        modeChoice,
        activeMode,
        activeFolderId,
        customSelection,
        onlyCardIds: effectiveOnlyCardIds,
        datasets,
        libraryFolders,
        presets: effectivePresets,
        presetFolders: effectivePresetFolders,
      }),
    [
      modeChoice,
      activeMode,
      activeFolderId,
      customSelection,
      effectiveOnlyCardIds,
      datasets,
      libraryFolders,
      effectivePresets,
      effectivePresetFolders,
    ],
  );

  // Per-section counts for "Choose data" checkboxes
  const sectionCounts = useMemo(() => {
    const cardsAll = allCards(datasets);
    const folderedIds = new Set<string>();
    for (const folder of libraryFolders) {
      for (const cardId of folder.cardIds) folderedIds.add(cardId);
    }
    return {
      mainPage: cardsAll.filter((c) => !folderedIds.has(c.id) && !c.favorited).length,
      favorites: cardsAll.filter((c) => Boolean(c.favorited)).length,
      libraryFolders: libraryFolders.length,
      presets: effectivePresets.length,
    };
  }, [datasets, libraryFolders, effectivePresets]);

  const displayBlobCount =
    plan.includeAllIndexedDbBlobs && allIndexedDbBlobKeys
      ? Math.max(plan.blobKeys.length, allIndexedDbBlobKeys.length)
      : plan.blobKeys.length;

  const planIsEmpty =
    plan.cards.length === 0 &&
    plan.libraryFolders.length === 0 &&
    plan.presets.length === 0 &&
    plan.presetFolders.length === 0 &&
    displayBlobCount === 0;

  const loadFiles = useCallback(async (activeToken: string) => {
    setLoading(true);
    setError("");
    try {
      const list = await listDriveBackups(activeToken);
      setFiles(list);
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      setError(reason instanceof Error ? reason.message : "Could not load Google Drive backups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token && tab === "restore") {
      void loadFiles(token);
    }
  }, [token, tab, loadFiles]);

  const { base: defaultFilenameBase, ext: filenameExt } = useMemo(
    () => splitFilenameExt(plan.filename),
    [plan.filename],
  );
  const editableFilenameBase = customFilenameBase ?? defaultFilenameBase;
  const effectiveFilename = buildFinalFilename(
    editableFilenameBase,
    filenameExt,
    defaultFilenameBase,
  );

  // Reset custom filename when switching backup scope so defaults stay accurate.
  useEffect(() => {
    setCustomFilenameBase(null);
  }, [modeChoice, transferExportScope]);

  const unloadSingleRestoreMedia = useCallback((fileId: string) => {
    restoreMediaRequestedRef.current.delete(fileId);
    const controller = restoreMediaControllersRef.current.get(fileId);
    if (controller) {
      controller.abort();
      restoreMediaControllersRef.current.delete(fileId);
    }
    setRestoreMediaCache((prev) => {
      if (!(fileId in prev)) return prev;
      const next = { ...prev };
      delete next[fileId];
      return next;
    });
  }, []);

  const clearAllRestoreMedia = useCallback(() => {
    restoreMediaRequestedRef.current.clear();
    for (const controller of restoreMediaControllersRef.current.values()) {
      controller.abort();
    }
    restoreMediaControllersRef.current.clear();
    setRestoreMediaEnabled(false);
    setOpenRestoreMediaIds((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setHiddenRestoreMediaIds((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setRestoreMediaCache((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, []);

  // Ensure any in-flight restore media requests are aborted if dialog unmounts.
  useEffect(() => {
    const controllers = restoreMediaControllersRef.current;
    const requested = restoreMediaRequestedRef.current;
    return () => {
      requested.clear();
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  // Unload exported media thumbnails whenever switching tabs.
  useEffect(() => {
    if (tab !== "backup") {
      setShowMediaViewer(false);
      setExportPromptOpen(false);
    }
    if (tab !== "restore") {
      clearAllRestoreMedia();
      setRenamingFileId(null);
      setRenameDraftBase("");
    }
  }, [tab, clearAllRestoreMedia]);

  // Focus and select filename prompt input when opened.
  useEffect(() => {
    if (!exportPromptOpen) return;
    const id = window.setTimeout(() => {
      exportPromptInputRef.current?.focus();
      exportPromptInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(id);
  }, [exportPromptOpen]);

  // Focus and select inline rename input for existing exports.
  useEffect(() => {
    if (!renamingFileId) return;
    const id = window.setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(id);
  }, [renamingFileId]);

  const handleCloseDialog = useCallback(() => {
    setShowMediaViewer(false);
    setExportPromptOpen(false);
    setRenamingFileId(null);
    setRenameDraftBase("");
    clearAllRestoreMedia();
    onClose();
  }, [onClose, clearAllRestoreMedia]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyId) {
        if (renamingFileId) {
          setRenamingFileId(null);
          setRenameDraftBase("");
        } else if (exportPromptOpen) {
          setExportPromptOpen(false);
        } else if (confirmDelete) {
          setConfirmDelete(null);
        } else if (confirmOverwrite) {
          setConfirmOverwrite(null);
        } else {
          handleCloseDialog();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busyId, renamingFileId, exportPromptOpen, confirmDelete, confirmOverwrite, handleCloseDialog]);

  const ensureRestoreMediaLoaded = useCallback(
    async (fileId: string, options?: { retry?: boolean }) => {
      if (!token) return;
      if (!options?.retry && restoreMediaRequestedRef.current.has(fileId)) return;
      restoreMediaRequestedRef.current.add(fileId);
      setRestoreMediaCache((prev) => ({ ...prev, [fileId]: { status: "loading" } }));

      const existing = restoreMediaControllersRef.current.get(fileId);
      if (existing) {
        existing.abort();
      }
      const controller = new AbortController();
      restoreMediaControllersRef.current.set(fileId, controller);
      try {
        const rawText = await downloadDriveBackup(token, fileId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const cards = extractRestorePreviewCards(rawText);
        if (controller.signal.aborted) return;
        restoreMediaControllersRef.current.delete(fileId);
        setRestoreMediaCache((prev) => ({
          ...prev,
          [fileId]: { status: "ready", cards },
        }));
      } catch (reason) {
        restoreMediaControllersRef.current.delete(fileId);
        if (controller.signal.aborted) return;
        if (reason instanceof DriveAuthError) {
          clearCachedDriveAccessToken();
          setToken(null);
          clearAllRestoreMedia();
          setError(reason.message);
          return;
        }
        const msg = reason instanceof Error ? reason.message : "Could not load media preview.";
        setRestoreMediaCache((prev) => ({
          ...prev,
          [fileId]: { status: "error", error: msg },
        }));
      }
    },
    [token, clearAllRestoreMedia],
  );

  const toggleAllRestoreMedia = useCallback(() => {
    if (restoreMediaEnabled) {
      clearAllRestoreMedia();
    } else {
      setHiddenRestoreMediaIds({});
      setOpenRestoreMediaIds({});
      setRestoreMediaEnabled(true);
    }
  }, [restoreMediaEnabled, clearAllRestoreMedia]);

  const toggleSingleRestoreMedia = useCallback(
    (fileId: string) => {
      if (restoreMediaEnabled) {
        const isCurrentlyHidden = Boolean(hiddenRestoreMediaIds[fileId]);
        if (isCurrentlyHidden) {
          setHiddenRestoreMediaIds((prev) => {
            const next = { ...prev };
            delete next[fileId];
            return next;
          });
        } else {
          setHiddenRestoreMediaIds((prev) => ({ ...prev, [fileId]: true }));
          unloadSingleRestoreMedia(fileId);
        }
        return;
      }

      const isCurrentlyOpen = Boolean(openRestoreMediaIds[fileId]);
      if (isCurrentlyOpen) {
        setOpenRestoreMediaIds((prev) => {
          const next = { ...prev };
          delete next[fileId];
          return next;
        });
        unloadSingleRestoreMedia(fileId);
      } else {
        setOpenRestoreMediaIds((prev) => ({ ...prev, [fileId]: true }));
      }
    },
    [restoreMediaEnabled, hiddenRestoreMediaIds, openRestoreMediaIds, unloadSingleRestoreMedia],
  );

  const startRenameFile = useCallback((file: DriveBackupFile) => {
    setError("");
    setConfirmDelete(null);
    setConfirmOverwrite(null);
    setRenamingFileId(file.id);
    setRenameDraftBase(splitFilenameExt(file.name).base);
  }, []);

  const cancelRenameFile = useCallback(() => {
    setRenamingFileId(null);
    setRenameDraftBase("");
  }, []);

  async function handleRenameBackup(target: DriveBackupFile) {
    if (!token || busyId) return;
    const { base: currentBase, ext } = splitFilenameExt(target.name);
    const cleaned = sanitizeFilenameBase(renameDraftBase, ext);
    if (!cleaned) return;
    const finalName = buildFinalFilename(cleaned, ext, currentBase);
    if (finalName === target.name) {
      cancelRenameFile();
      return;
    }

    setBusyId(target.id);
    setBusyLabel("Renaming…");
    setError("");
    try {
      const updated = await renameDriveBackup(token, target.id, finalName);
      setFiles((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      cancelRenameFile();
      toast(`Renamed to "${updated.name}".`);
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      const msg = reason instanceof Error ? reason.message : "Rename failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusyId(null);
      setBusyLabel("");
    }
  }

  async function handleConnect() {
    setLoading(true);
    setError("");
    try {
      const { accessToken } = await connectGoogleDriveToken();
      setToken(accessToken);
    } catch (reason) {
      const code = getAuthErrorCode(reason);
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setLoading(false);
        return;
      }
      setError(code ? friendlyAuthError(reason) : reason instanceof Error ? reason.message : "Could not connect Google Drive.");
    } finally {
      setLoading(false);
    }
  }

  function openExportFilenamePrompt() {
    if (!token || planIsEmpty || busyId) return;
    setExportPromptBase(editableFilenameBase);
    setExportPromptOpen(true);
  }

  async function handleCreateBackup(chosenBase?: string) {
    if (!token || planIsEmpty) return;
    const finalFilename = buildFinalFilename(
      chosenBase ?? editableFilenameBase,
      filenameExt,
      defaultFilenameBase,
    );
    setCustomFilenameBase(splitFilenameExt(finalFilename).base);
    setExportPromptOpen(false);
    setBusyId("__new__");
    setError("");
    try {
      const { payload, description, totalBlobBytes } = await buildVaultExportPayload(plan, {
        allIndexedDbBlobKeys,
        onProgress: setBusyLabel,
      });
      setBusyLabel("Uploading to Drive…");
      const uploaded = await uploadDriveBackup(token, payload, finalFilename, { description });
      setFiles((prev) => [uploaded, ...prev.filter((item) => item.id !== uploaded.id)]);
      const sizeText = totalBlobBytes > 0 ? ` (${formatExportBytes(totalBlobBytes)} media)` : "";
      if (isActiveTransferExport && plan.cards.length > 0) {
        const moved = migrateCardsFromTransferToTransferred(plan.cards.map((card) => card.id));
        setLibraryFolders(readLibraryFoldersSafe());
        toast(
          moved > 0
            ? `Backed up & moved ${moved} card${moved === 1 ? "" : "s"} to "${SYSTEM_TRANSFERRED_FOLDER_NAME}"${sizeText}.`
            : `Backed up "${plan.label}" to Google Drive${sizeText}.`,
        );
      } else {
        toast(`Backed up "${plan.label}" to Google Drive${sizeText}.`);
      }
      setTab("restore");
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      const msg = reason instanceof Error ? reason.message : "Upload failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusyId(null);
      setBusyLabel("");
    }
  }

  async function handleOverwriteBackup(target: DriveBackupFile) {
    if (!token || planIsEmpty) return;
    setConfirmOverwrite(null);
    setBusyId(target.id);
    setError("");
    try {
      const { payload, description } = await buildVaultExportPayload(plan, {
        allIndexedDbBlobKeys,
        onProgress: setBusyLabel,
      });
      setBusyLabel("Updating Drive file…");
      const updated = await uploadDriveBackup(token, payload, target.name, {
        existingFileId: target.id,
        description,
      });
      setFiles((prev) =>
        [updated, ...prev.filter((item) => item.id !== updated.id)].sort(
          (a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime(),
        ),
      );
      unloadSingleRestoreMedia(updated.id);
      if (isActiveTransferExport && plan.cards.length > 0) {
        const moved = migrateCardsFromTransferToTransferred(plan.cards.map((card) => card.id));
        setLibraryFolders(readLibraryFoldersSafe());
        toast(
          moved > 0
            ? `Updated "${updated.name}" & moved ${moved} card${moved === 1 ? "" : "s"} to "${SYSTEM_TRANSFERRED_FOLDER_NAME}".`
            : `Updated "${updated.name}" with ${plan.label}.`,
        );
      } else {
        toast(`Updated "${updated.name}" with ${plan.label}.`);
      }
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      const msg = reason instanceof Error ? reason.message : "Update failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusyId(null);
      setBusyLabel("");
    }
  }

  async function handleRestore(target: DriveBackupFile) {
    if (!token) return;
    setBusyId(target.id);
    setBusyLabel("Downloading backup…");
    setError("");
    try {
      const text = await downloadDriveBackup(token, target.id);
      setBusyLabel("Restoring data…");
      const file = new File([text], target.name, { type: "application/json" });
      await importBackup(file, { skipExisting, routeRestoredCardsToRestoredFolder: true });
      handleCloseDialog();
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      const msg = reason instanceof Error ? reason.message : "Restore failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusyId(null);
      setBusyLabel("");
    }
  }

  async function handleDelete(target: DriveBackupFile) {
    if (!token) return;
    setConfirmDelete(null);
    setBusyId(target.id);
    setBusyLabel("Deleting…");
    setError("");
    try {
      await deleteDriveBackup(token, target.id);
      unloadSingleRestoreMedia(target.id);
      if (renamingFileId === target.id) cancelRenameFile();
      setFiles((prev) => prev.filter((item) => item.id !== target.id));
      toast(`Deleted "${target.name}" from Google Drive.`);
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        clearCachedDriveAccessToken();
        setToken(null);
      }
      const msg = reason instanceof Error ? reason.message : "Delete failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusyId(null);
      setBusyLabel("");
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

  const showPresetsStats = modeChoice === "full" || (modeChoice === "custom" && customSelection.presets);
  const previewFolders = plan.libraryFolders.slice(0, 5);
  const extraFolderCount = Math.max(0, plan.libraryFolders.length - previewFolders.length);
  const previewCards = plan.cards.slice(0, 6);
  const extraCardCount = Math.max(0, plan.cards.length - previewCards.length);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-backup-title"
      onClick={() => {
        if (!busyId) handleCloseDialog();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(86dvh,44rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.14] bg-[#222224] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#0a84ff]/15 text-[#409cff]">
              <HardDrive className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 id="drive-backup-title" className="truncate text-[15px] font-semibold text-[#f5f5f7]">
                Google Drive Backup
              </h2>
              <p className="text-[11.5px] text-[#8e8e93]">Choose exact data to save or restore</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {token && tab === "restore" ? (
              <button
                type="button"
                disabled={loading || Boolean(busyId)}
                aria-label="Refresh backups"
                onClick={() => void loadFiles(token)}
                className="grid size-8 place-items-center rounded-lg text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7] disabled:opacity-40"
              >
                <RefreshCw className={`size-4${loading ? " animate-spin" : ""}`} />
              </button>
            ) : null}
            <button
              type="button"
              disabled={Boolean(busyId)}
              aria-label="Close"
              onClick={handleCloseDialog}
              className="grid size-8 place-items-center rounded-lg text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7] disabled:opacity-40"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Top Tabs */}
        {token ? (
          <div className="shrink-0 border-b border-white/[0.08] px-4 py-2.5">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#18181a] p-1">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => {
                  setTab("backup");
                  setError("");
                }}
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  tab === "backup"
                    ? "bg-[#0a84ff] text-white"
                    : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                }`}
              >
                Back up
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => {
                  setTab("restore");
                  setError("");
                }}
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  tab === "restore"
                    ? "bg-[#0a84ff] text-white"
                    : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                }`}
              >
                Restore
              </button>
            </div>
          </div>
        ) : null}

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4">
          {!token ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#19191b] p-5 text-center">
              <HardDrive className="mx-auto size-7 text-[#409cff]" />
              <p className="mt-3 text-sm font-semibold text-[#f5f5f7]">Connect Google Drive</p>
              <p className="mt-1 text-xs leading-relaxed text-[#98989f]">
                Sign in to back up and restore selected JSON snapshots in your Drive across any browser.
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleConnect()}
                className="mt-4 inline-flex min-h-[42px] items-center justify-center gap-2.5 rounded-xl border border-white/[0.14] bg-white px-4 text-[13px] font-semibold text-[#1f1f1f] transition-colors hover:bg-[#f2f2f2] disabled:opacity-60"
              >
                <GoogleMark />
                <span>{loading ? "Opening Google…" : "Sign in with Google"}</span>
              </button>
            </div>
          ) : tab === "backup" ? (
            <>
              {/* 3-Way Smart Scope Selector */}
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#18181a] p-1">
                {(
                  [
                    { id: "current", label: "Current view" },
                    { id: "custom", label: "Choose data" },
                    { id: "full", label: "Full backup" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => setModeChoice(item.id)}
                    className={`min-h-[34px] rounded-lg px-2 text-[11.5px] font-semibold transition-colors ${
                      modeChoice === item.id
                        ? "bg-white/[0.14] text-[#f5f5f7]"
                        : "text-[#8e8e93] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Custom Data Checkboxes */}
              {modeChoice === "custom" ? (
                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.1] bg-[#19191b]">
                  <DataToggleRow
                    label="Main Page cards"
                    count={`${sectionCounts.mainPage} card${sectionCounts.mainPage === 1 ? "" : "s"}`}
                    checked={customSelection.mainPage}
                    disabled={Boolean(busyId)}
                    onToggle={() =>
                      setCustomSelection((prev) => ({ ...prev, mainPage: !prev.mainPage }))
                    }
                  />
                  <DataToggleRow
                    label="Favorites"
                    count={`${sectionCounts.favorites} card${sectionCounts.favorites === 1 ? "" : "s"}`}
                    checked={customSelection.favorites}
                    disabled={Boolean(busyId)}
                    onToggle={() =>
                      setCustomSelection((prev) => ({ ...prev, favorites: !prev.favorites }))
                    }
                  />
                  <DataToggleRow
                    label="Folder Category"
                    count={`${sectionCounts.libraryFolders} folder${sectionCounts.libraryFolders === 1 ? "" : "s"}`}
                    checked={customSelection.libraryFolders}
                    disabled={Boolean(busyId)}
                    onToggle={() =>
                      setCustomSelection((prev) => ({ ...prev, libraryFolders: !prev.libraryFolders }))
                    }
                  />
                  <DataToggleRow
                    label="Presets & preset folders"
                    count={`${sectionCounts.presets} preset${sectionCounts.presets === 1 ? "" : "s"}`}
                    checked={customSelection.presets}
                    disabled={Boolean(busyId)}
                    onToggle={() =>
                      setCustomSelection((prev) => ({ ...prev, presets: !prev.presets }))
                    }
                  />
                </div>
              ) : null}

              {/* Highlighted Active Contents Card */}
              <div className="rounded-2xl border border-[#0a84ff]/40 bg-[#0a84ff]/10 p-3.5">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[#0a84ff]/20 text-[#70b8ff]">
                    <ScopeIcon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
                      Ready to back up
                    </p>
                    <p className="mt-0.5 truncate text-[15px] font-semibold text-[#f5f5f7]">
                      {plan.label}
                    </p>
                    {plan.folderPath && plan.folderPath.length > 1 ? (
                      <p className="mt-0.5 truncate text-[11.5px] text-[#9ecbff]">
                        {plan.folderPath.join(" / ")}
                      </p>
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
                  {showPresetsStats ? <StatChip label="Presets" value={plan.presets.length} /> : null}
                  {showPresetsStats ? (
                    <StatChip label="Preset dirs" value={plan.presetFolders.length} />
                  ) : null}
                </div>
              </div>

              {isActiveTransferExport && transferCardCount > 0 ? (
                <div className="space-y-2 rounded-xl border border-[#38bdf8]/35 bg-[#0ea5e9]/10 p-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-[#7dd3fc] uppercase">
                    Transfer folder export choice
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/[0.08] bg-[#16181d] p-1">
                    <button
                      type="button"
                      disabled={Boolean(busyId) || highlightedTransferIds.length === 0}
                      onClick={() => setTransferExportScope("highlighted")}
                      className={`min-h-[34px] rounded-md px-2 text-[11.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        transferExportScope === "highlighted" && highlightedTransferIds.length > 0
                          ? "bg-[#0ea5e9] text-white shadow-sm"
                          : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                      }`}
                    >
                      Highlighted ({highlightedTransferIds.length})
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => setTransferExportScope("all")}
                      className={`min-h-[34px] rounded-md px-2 text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                        transferExportScope === "all" || highlightedTransferIds.length === 0
                          ? "bg-[#0a84ff] text-white shadow-sm"
                          : "text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7]"
                      }`}
                    >
                      All in folder ({transferCardCount})
                    </button>
                  </div>
                </div>
              ) : null}

              {isActiveTransferExport && plan.cards.length > 0 ? (
                <div className="rounded-xl border border-[#30d158]/35 bg-[#30d158]/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#a6f4b8]">
                  After uploading to Google Drive, {plan.cards.length} card
                  {plan.cards.length === 1 ? "" : "s"} will automatically move to{" "}
                  <strong className="font-semibold text-[#e6ffec]">
                    {SYSTEM_TRANSFERRED_FOLDER_NAME}
                  </strong>
                  .
                </div>
              ) : null}

              {/* Included Preview */}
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
                      <p className="px-3 py-2 text-xs text-[#8e8e93]">
                        + {extraFolderCount} more folder{extraFolderCount === 1 ? "" : "s"}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {plan.cards.length > 0 ? (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                    <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#8e8e93]">
                      Included cards ({plan.cards.length})
                    </p>
                    <button
                      type="button"
                      aria-pressed={showMediaViewer}
                      onClick={() => setShowMediaViewer((prev) => !prev)}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                        showMediaViewer
                          ? "border-[#0a84ff]/55 bg-[#0a84ff]/20 text-[#70b8ff]"
                          : "border-white/[0.12] bg-white/[0.05] text-[#c7c7cc] hover:bg-white/[0.1] hover:text-white"
                      }`}
                    >
                      {showMediaViewer ? (
                        <EyeOff className="size-3 shrink-0" />
                      ) : (
                        <Eye className="size-3 shrink-0" />
                      )}
                      <span>{showMediaViewer ? "Hide media" : "Media viewer"}</span>
                    </button>
                  </div>
                  <div
                    className={`divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#19191b] ${
                      showMediaViewer ? "max-h-64 overflow-y-auto overscroll-contain" : ""
                    }`}
                  >
                    {(showMediaViewer ? plan.cards : previewCards).map((card) => (
                      <div
                        key={card.id}
                        className={`flex items-center justify-between gap-2.5 px-3 text-xs ${
                          showMediaViewer ? "py-2" : "py-2"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5 font-medium text-[#f5f5f7]">
                          {showMediaViewer ? (
                            <DriveCardThumbnail card={card} active={showMediaViewer} />
                          ) : (
                            <Check className="size-3.5 shrink-0 text-[#30d158]" />
                          )}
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
                    {!showMediaViewer && extraCardCount > 0 ? (
                      <p className="px-3 py-2 text-xs text-[#8e8e93]">
                        + {extraCardCount} more card{extraCardCount === 1 ? "" : "s"}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {planIsEmpty ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#19191b] px-3.5 py-4 text-center text-xs text-[#98989f]">
                  Nothing selected to back up yet.
                </p>
              ) : null}

              {/* Inline editable filename (extension locked) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="drive-filename-input"
                  className="flex items-center gap-1.5 px-0.5 text-[11px] font-medium uppercase tracking-[0.1em] text-[#8e8e93]"
                >
                  <Pencil className="size-3 shrink-0" />
                  <span>Drive filename</span>
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-white/[0.12] bg-[#19191b] focus-within:border-[#0a84ff]">
                  <input
                    id="drive-filename-input"
                    type="text"
                    disabled={Boolean(busyId)}
                    value={editableFilenameBase}
                    onChange={(event) => setCustomFilenameBase(event.target.value)}
                    placeholder={defaultFilenameBase}
                    aria-label="Drive export filename without extension"
                    className="h-9 min-w-0 flex-1 bg-transparent px-3 font-mono text-xs text-[#f5f5f7] placeholder:text-[#6e6e73] focus:outline-none disabled:opacity-50"
                  />
                  <span
                    title="File extension cannot be changed"
                    className="flex h-9 shrink-0 items-center border-l border-white/[0.08] bg-white/[0.05] px-2.5 font-mono text-xs font-medium text-[#8e8e93] select-none"
                  >
                    {filenameExt}
                  </span>
                </div>
                <p className="truncate px-0.5 font-mono text-[10.5px] text-[#6e6e73]">
                  Saves as: <span className="text-[#a1a1a6]">{effectiveFilename}</span>
                </p>
              </div>
            </>
          ) : (
            <>
              <p className="rounded-xl border border-[#c084fc]/30 bg-[#c084fc]/10 px-3 py-2 text-xs leading-relaxed text-[#e2c6ff]">
                Restored cards are automatically placed in the{" "}
                <strong className="font-semibold text-white">{SYSTEM_RESTORED_FOLDER_NAME}</strong>{" "}
                system folder to keep your Main Page clean.
              </p>

              <label className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#19191b] px-3 py-2.5 text-xs text-[#d1d1d6]">
                <input
                  type="checkbox"
                  checked={skipExisting}
                  onChange={(event) => setSkipExisting(event.target.checked)}
                />
                <span>Skip cards and folders that already exist when restoring</span>
              </label>

              {/* Media viewer toggle for existing exports */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#19191b] px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#f5f5f7]">Exported media</p>
                  <p className="text-[11px] text-[#8e8e93]">
                    {restoreMediaEnabled
                      ? "Thumbnails load only while in view"
                      : "Culled until toggled on"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={restoreMediaEnabled}
                  disabled={files.length === 0}
                  onClick={toggleAllRestoreMedia}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                    restoreMediaEnabled
                      ? "border-[#0a84ff]/50 bg-[#0a84ff]/20 text-[#8ec8ff]"
                      : "border-white/[0.12] bg-white/[0.05] text-[#e5e5ea] hover:bg-white/[0.1]"
                  }`}
                >
                  {restoreMediaEnabled ? (
                    <EyeOff className="size-3.5 shrink-0" />
                  ) : (
                    <Eye className="size-3.5 shrink-0" />
                  )}
                  <span>{restoreMediaEnabled ? "Hide media" : "Media viewer"}</span>
                </button>
              </div>

              {loading && files.length === 0 ? (
                <div className="space-y-2">
                  {[0, 1].map((slot) => (
                    <div
                      key={slot}
                      className="h-20 animate-pulse rounded-xl border border-white/[0.06] bg-[#1a1a1d]"
                    />
                  ))}
                </div>
              ) : files.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#19191b] px-4 py-8 text-center">
                  <p className="text-sm font-medium text-[#d1d1d6]">No Drive backups yet</p>
                  <p className="mt-1 text-xs text-[#8e8e93]">
                    Switch to &ldquo;Back up&rdquo; to upload your first smart JSON snapshot.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {files.map((file) => {
                    const rowBusy = busyId === file.id;
                    const isRenaming = renamingFileId === file.id;
                    const { ext: fileExt } = splitFilenameExt(file.name);
                    const mediaVisible = restoreMediaEnabled
                      ? !hiddenRestoreMediaIds[file.id]
                      : Boolean(openRestoreMediaIds[file.id]);
                    return (
                      <div
                        key={file.id}
                        className="rounded-xl border border-white/[0.09] bg-[#19191b] p-3"
                      >
                        {isRenaming ? (
                          <form
                            onSubmit={(event: FormEvent) => {
                              event.preventDefault();
                              void handleRenameBackup(file);
                            }}
                            className="space-y-2"
                          >
                            <div className="flex items-center overflow-hidden rounded-lg border border-[#0a84ff]/70 bg-[#141416]">
                              <input
                                ref={renameInputRef}
                                type="text"
                                disabled={Boolean(busyId)}
                                value={renameDraftBase}
                                onChange={(event) => setRenameDraftBase(event.target.value)}
                                aria-label={`Rename ${file.name} without extension`}
                                className="h-8 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-xs text-[#f5f5f7] placeholder:text-[#6e6e73] focus:outline-none disabled:opacity-50"
                              />
                              <span
                                title="File extension cannot be changed"
                                className="flex h-8 shrink-0 items-center border-l border-white/[0.1] bg-white/[0.06] px-2 font-mono text-[11px] font-semibold text-[#8e8e93] select-none"
                              >
                                {fileExt}
                              </span>
                            </div>
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={cancelRenameFile}
                                className="inline-flex h-7 items-center rounded-lg border border-white/[0.12] bg-[#2c2c2e] px-2.5 text-[11px] font-medium text-[#e5e5ea] hover:bg-[#38383a] disabled:opacity-45"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={Boolean(busyId) || !sanitizeFilenameBase(renameDraftBase, fileExt)}
                                className="inline-flex h-7 items-center rounded-lg border border-[#0a84ff] bg-[#0a84ff] px-2.5 text-[11px] font-semibold text-white hover:bg-[#2994ff] disabled:opacity-45"
                              >
                                {rowBusy ? busyLabel || "Saving…" : "Save"}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] font-semibold text-[#f5f5f7]">
                                {file.name}
                              </p>
                              <p className="mt-0.5 text-[11px] tabular-nums text-[#8e8e93]">
                                {formatDriveDate(file.modifiedTime)} · {formatExportBytes(file.size)}
                              </p>
                              {file.description ? (
                                <p className="mt-1 truncate text-[11px] text-[#70b8ff]">
                                  {file.description}
                                </p>
                              ) : null}
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(busyId)}
                              aria-label={`Rename ${file.name}`}
                              title="Rename file (extension locked)"
                              onClick={() => startRenameFile(file)}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 text-[11px] font-medium text-[#d1d1d6] transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-40"
                            >
                              <Pencil className="size-3 shrink-0" />
                              <span>Rename</span>
                            </button>
                          </div>
                        )}

                        {mediaVisible ? (
                          <RestoreBackupMediaPanel
                            fileId={file.id}
                            active={mediaVisible}
                            state={restoreMediaCache[file.id]}
                            onEnsureLoaded={ensureRestoreMediaLoaded}
                          />
                        ) : null}

                        <div className="mt-2.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => void handleRestore(file)}
                            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#0a84ff]/40 bg-[#0a84ff]/15 px-3 text-xs font-semibold text-[#70b8ff] transition-colors hover:bg-[#0a84ff]/25 disabled:opacity-50"
                          >
                            <Download className="size-3.5" />
                            <span>{rowBusy ? busyLabel || "Working…" : "Restore"}</span>
                          </button>
                          <button
                            type="button"
                            aria-pressed={mediaVisible}
                            aria-label={`${mediaVisible ? "Hide" : "Show"} media for ${file.name}`}
                            title={mediaVisible ? "Hide & unload media" : "View exported thumbnails"}
                            onClick={() => toggleSingleRestoreMedia(file.id)}
                            className={`grid size-8 shrink-0 place-items-center rounded-lg border transition-colors ${
                              mediaVisible
                                ? "border-[#0a84ff]/50 bg-[#0a84ff]/20 text-[#8ec8ff]"
                                : "border-white/[0.12] bg-white/[0.05] text-[#e5e5ea] hover:bg-white/[0.1]"
                            }`}
                          >
                            {mediaVisible ? (
                              <EyeOff className="size-3.5" />
                            ) : (
                              <Eye className="size-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyId) || planIsEmpty}
                            onClick={() => setConfirmOverwrite(file)}
                            title={`Overwrite with ${plan.label}`}
                            className="inline-flex h-8 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.05] px-2.5 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.1] disabled:opacity-50"
                          >
                            Update
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            aria-label={`Delete ${file.name}`}
                            onClick={() => setConfirmDelete(file)}
                            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#ff453a]/30 bg-[#ff453a]/10 text-[#ff6961] transition-colors hover:bg-[#ff453a]/20 disabled:opacity-50"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {error ? (
            <p role="alert" className="rounded-xl border border-[#ff453a]/30 bg-[#ff453a]/10 px-3 py-2 text-xs text-[#ff857e]">
              {error}
            </p>
          ) : null}
        </div>

        {/* Export Filename Prompt */}
        {token && tab === "backup" && exportPromptOpen ? (
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (!exportPromptBase.trim() || Boolean(busyId)) return;
              void handleCreateBackup(exportPromptBase);
            }}
            className="border-t border-white/[0.12] bg-[#1b1b1e] p-4"
          >
            <p className="text-[13px] font-semibold text-[#f5f5f7]">Name your export file</p>
            <p className="mt-0.5 text-[11.5px] text-[#98989f]">
              {plan.cards.length} card{plan.cards.length === 1 ? "" : "s"} · {displayBlobCount} media
              {isActiveTransferExport && plan.cards.length > 0
                ? ` · auto-moves to "${SYSTEM_TRANSFERRED_FOLDER_NAME}"`
                : ""}
            </p>
            <div className="mt-3 flex items-center overflow-hidden rounded-xl border border-white/[0.14] bg-[#141416] focus-within:border-[#0a84ff]">
              <input
                ref={exportPromptInputRef}
                type="text"
                value={exportPromptBase}
                onChange={(event) => setExportPromptBase(event.target.value)}
                placeholder={defaultFilenameBase}
                aria-label="Export filename without extension"
                className="h-10 min-w-0 flex-1 bg-transparent px-3 font-mono text-xs text-[#f5f5f7] placeholder:text-[#6e6e73] focus:outline-none"
              />
              <span
                title="File extension cannot be changed"
                className="flex h-10 shrink-0 items-center border-l border-white/[0.1] bg-white/[0.06] px-3 font-mono text-xs font-semibold text-[#8e8e93] select-none"
              >
                {filenameExt}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExportPromptOpen(false)}
                className="h-9 rounded-xl border border-white/[0.12] bg-[#2c2c2e] text-xs font-semibold text-[#f5f5f7] hover:bg-[#38383a]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!exportPromptBase.trim() || Boolean(busyId)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#0a84ff] bg-[#0a84ff] text-xs font-semibold text-white hover:bg-[#2994ff] disabled:opacity-45"
              >
                <Upload className="size-3.5" />
                <span>
                  {isActiveTransferExport && plan.cards.length > 0
                    ? "Upload & Transfer"
                    : "Export & Upload"}
                </span>
              </button>
            </div>
          </form>
        ) : null}

        {/* Footer Action for Back up Tab */}
        {token && tab === "backup" && !exportPromptOpen ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] px-4 py-3">
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={handleCloseDialog}
              className="min-h-[40px] rounded-xl border border-white/[0.12] bg-[#2c2c2e] px-4 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#38383a] disabled:opacity-45"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(busyId) || planIsEmpty}
              onClick={openExportFilenamePrompt}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-[#0a84ff] bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-45"
            >
              <Upload className="size-4" />
              <span>
                {busyId === "__new__"
                  ? busyLabel || "Uploading…"
                  : isActiveTransferExport && plan.cards.length > 0
                    ? "Back up & Transfer"
                    : "Back up to Drive"}
              </span>
            </button>
          </div>
        ) : null}

        {/* Confirm Overwrite Dialog */}
        {confirmOverwrite ? (
          <div className="border-t border-white/[0.1] bg-[#1b1b1e] p-4">
            <p className="text-[13px] font-semibold text-[#f5f5f7]">
              Update &ldquo;{confirmOverwrite.name}&rdquo;?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#98989f]">
              Replaces this Drive file with your current backup selection:{" "}
              <span className="font-semibold text-[#e5e5ea]">{plan.label}</span>.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmOverwrite(null)}
                className="h-9 rounded-xl border border-white/[0.12] bg-[#2c2c2e] text-xs font-semibold text-[#f5f5f7] hover:bg-[#38383a]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleOverwriteBackup(confirmOverwrite)}
                className="h-9 rounded-xl border border-[#0a84ff] bg-[#0a84ff] text-xs font-semibold text-white hover:bg-[#2994ff]"
              >
                Update file
              </button>
            </div>
          </div>
        ) : null}

        {/* Confirm Delete Dialog */}
        {confirmDelete ? (
          <div className="border-t border-white/[0.1] bg-[#1b1b1e] p-4">
            <p className="text-[13px] font-semibold text-[#f5f5f7]">
              Delete &ldquo;{confirmDelete.name}&rdquo;?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#98989f]">
              This permanently removes the backup file from your Google Drive. Your local browser data stays untouched.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 rounded-xl border border-white/[0.12] bg-[#2c2c2e] text-xs font-semibold text-[#f5f5f7] hover:bg-[#38383a]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(confirmDelete)}
                className="h-9 rounded-xl border border-[#ff453a]/50 bg-[#ff453a] text-xs font-semibold text-white hover:bg-[#ff5e54]"
              >
                Delete
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

function DataToggleRow({
  label,
  count,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  count: string;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition-colors hover:bg-white/[0.03]">
      <span className="flex min-w-0 items-center gap-2.5">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle} />
        <span className="truncate font-medium text-[#f5f5f7]">{label}</span>
      </span>
      <span className="shrink-0 tabular-nums text-[#8e8e93]">{count}</span>
    </label>
  );
}

function DriveCardThumbnail({ card, active }: { card: VaultItem; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const media = card.images[0];
  const isVideo = isVideoMime(media?.mimeType);
  const key = isVideo ? media?.posterKey : media?.cacheKey;
  const inView = useMediaInView(ref, { enabled: active && Boolean(key) });
  const url = useCulledBlobUrl(key, active && inView);

  return (
    <span
      ref={ref}
      className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/[0.1] bg-[#141416] text-[#6e6e73]"
    >
      {url ? (
        <img src={url} alt="" decoding="async" className="h-full w-full object-cover" />
      ) : isVideo ? (
        <Film className="size-4" aria-hidden="true" />
      ) : (
        <ImageIcon className="size-4" aria-hidden="true" />
      )}
      {isVideo && url ? (
        <span className="absolute right-0.5 bottom-0.5 grid size-3.5 place-items-center rounded bg-black/75 text-white">
          <Film className="size-2.5" aria-hidden="true" />
        </span>
      ) : null}
    </span>
  );
}

function RestoreBackupMediaPanel({
  fileId,
  active,
  state,
  onEnsureLoaded,
}: {
  fileId: string;
  active: boolean;
  state: RestorePreviewState | undefined;
  onEnsureLoaded: (fileId: string, options?: { retry?: boolean }) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useMediaInView(ref, { enabled: active });

  useEffect(() => {
    if (!active || !inView || state) return;
    void onEnsureLoaded(fileId);
  }, [active, inView, state, fileId, onEnsureLoaded]);

  return (
    <div
      ref={ref}
      className="mt-2.5 overflow-hidden rounded-lg border border-white/[0.08] bg-[#141416]"
    >
      {!state || state.status === "loading" ? (
        <div className="flex min-h-[44px] items-center gap-2 px-3 py-2 text-[11px] text-[#8e8e93]">
          <RefreshCw className="size-3.5 shrink-0 animate-spin text-[#70b8ff]" />
          <span>{inView ? "Loading media thumbnails…" : "Waiting to scroll into view…"}</span>
        </div>
      ) : state.status === "error" ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] text-[#ff857e]">
          <span className="truncate">{state.error}</span>
          <button
            type="button"
            onClick={() => void onEnsureLoaded(fileId, { retry: true })}
            className="shrink-0 rounded border border-white/[0.12] bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-[#f5f5f7] hover:bg-white/[0.12]"
          >
            Retry
          </button>
        </div>
      ) : state.cards.length === 0 ? (
        <p className="px-3 py-2 text-[11px] text-[#8e8e93]">No cards in this export.</p>
      ) : (
        <div className="max-h-52 divide-y divide-white/[0.06] overflow-y-auto overscroll-contain">
          {state.cards.map((card, index) => (
            <div key={`${card.id}-${index}`} className="flex items-center gap-2.5 px-2.5 py-2 text-xs">
              <RestoreCardThumbnail card={card} active={active} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-[#e5e5ea]">{card.name}</p>
                <p className="text-[10.5px] text-[#8e8e93]">
                  {card.isVideo
                    ? card.blob
                      ? "Video poster"
                      : "Video (no poster)"
                    : card.blob
                      ? "Image"
                      : "No media"}
                  {card.loraCount > 0 ? ` · ${card.loraCount} LoRA${card.loraCount === 1 ? "" : "s"}` : ""}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RestoreCardThumbnail({ card, active }: { card: RestorePreviewCard; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useMediaInView(ref, { enabled: active && Boolean(card.blob) });
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !inView || !card.blob) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(card.blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [active, inView, card.blob]);

  return (
    <span
      ref={ref}
      className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/[0.1] bg-[#19191b] text-[#6e6e73]"
    >
      {url ? (
        <img src={url} alt="" decoding="async" className="h-full w-full object-cover" />
      ) : card.isVideo ? (
        <Film className="size-4" aria-hidden="true" />
      ) : (
        <ImageIcon className="size-4" aria-hidden="true" />
      )}
      {card.isVideo && url ? (
        <span className="absolute right-0.5 bottom-0.5 grid size-3.5 place-items-center rounded bg-black/75 text-white">
          <Film className="size-2.5" aria-hidden="true" />
        </span>
      ) : null}
    </span>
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
