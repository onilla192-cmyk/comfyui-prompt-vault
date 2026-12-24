import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  HardDrive,
  RefreshCw,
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
import {
  DriveAuthError,
  buildDriveBackupFilename,
  buildFullIndexedDbExportPayload,
  deleteDriveBackup,
  downloadDriveBackup,
  listDriveBackups,
  uploadDriveBackup,
  type DriveBackupFile,
} from "@/lib/vault/google-drive";
import { useVault } from "@/lib/vault/store";

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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
  onOpenManager,
  onCloseDrawer,
}: {
  onOpenManager: () => void;
  onCloseDrawer: () => void;
}) {
  const datasets = useVault((s) => s.datasets);
  const presets = useVault((s) => s.presets);
  const folders = useVault((s) => s.folders);
  const toast = useVault((s) => s.toast);

  const [connected, setConnected] = useState(() => Boolean(getCachedDriveAccessToken()));
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    return onAuthStateChanged(auth, () => {
      setConnected(Boolean(getCachedDriveAccessToken()));
    });
  }, []);

  async function ensureToken(): Promise<string> {
    const existing = getCachedDriveAccessToken();
    if (existing) return existing;
    const { accessToken } = await connectGoogleDriveToken();
    setConnected(true);
    return accessToken;
  }

  async function handleConnect() {
    setBusy(true);
    setError("");
    setStatusLabel("Opening Google…");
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
      setStatusLabel("");
    }
  }

  async function handleQuickBackup() {
    setBusy(true);
    setError("");
    try {
      const token = await ensureToken();
      const { payload, description } = await buildFullIndexedDbExportPayload({
        datasets,
        storePresets: presets,
        storeFolders: folders,
        onProgress: setStatusLabel,
      });
      setStatusLabel("Uploading to Google Drive…");
      const filename = buildDriveBackupFilename();
      const uploaded = await uploadDriveBackup(token, payload, filename, { description });
      toast(`Backed up "${uploaded.name}" to Google Drive.`);
      onCloseDrawer();
    } catch (reason) {
      if (reason instanceof DriveAuthError) {
        setConnected(false);
      }
      const msg = reason instanceof Error ? reason.message : "Google Drive backup failed.";
      setError(msg);
      toast(msg, true);
    } finally {
      setBusy(false);
      setStatusLabel("");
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
              {connected ? "Connected · Single JSON backups" : "Save & restore JSON across browsers"}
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
          <span>{busy ? statusLabel || "Connecting…" : "Sign in with Google"}</span>
        </button>
      ) : (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleQuickBackup()}
            className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#0a84ff]/45 bg-[#0a84ff] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-60"
          >
            <Upload className="size-3.5 shrink-0" />
            <span className="truncate">{busy ? statusLabel || "Saving…" : "Back up JSON"}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onCloseDrawer();
              onOpenManager();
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

export function GoogleDriveBackupDialog({ onClose }: { onClose: () => void }) {
  const datasets = useVault((s) => s.datasets);
  const presets = useVault((s) => s.presets);
  const folders = useVault((s) => s.folders);
  const importBackup = useVault((s) => s.importBackup);
  const toast = useVault((s) => s.toast);

  const [token, setToken] = useState<string | null>(() => getCachedDriveAccessToken());
  const [files, setFiles] = useState<DriveBackupFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState("");
  const [skipExisting, setSkipExisting] = useState(true);
  const [error, setError] = useState("");
  const [confirmOverwrite, setConfirmOverwrite] = useState<DriveBackupFile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DriveBackupFile | null>(null);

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
    if (token) {
      void loadFiles(token);
    }
  }, [token, loadFiles]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyId) {
        if (confirmDelete) setConfirmDelete(null);
        else if (confirmOverwrite) setConfirmOverwrite(null);
        else onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busyId, confirmDelete, confirmOverwrite, onClose]);

  async function handleConnect() {
    setLoading(true);
    setError("");
    try {
      const { accessToken } = await connectGoogleDriveToken();
      setToken(accessToken);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not connect Google Drive.");
      setLoading(false);
    }
  }

  async function handleCreateBackup() {
    if (!token) return;
    setBusyId("__new__");
    setError("");
    try {
      const { payload, description } = await buildFullIndexedDbExportPayload({
        datasets,
        storePresets: presets,
        storeFolders: folders,
        onProgress: setBusyLabel,
      });
      setBusyLabel("Uploading…");
      const filename = buildDriveBackupFilename();
      const uploaded = await uploadDriveBackup(token, payload, filename, { description });
      setFiles((prev) => [uploaded, ...prev.filter((item) => item.id !== uploaded.id)]);
      toast(`Saved "${uploaded.name}" to Google Drive.`);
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
    if (!token) return;
    setConfirmOverwrite(null);
    setBusyId(target.id);
    setError("");
    try {
      const { payload, description } = await buildFullIndexedDbExportPayload({
        datasets,
        storePresets: presets,
        storeFolders: folders,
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
      toast(`Updated "${updated.name}" on Google Drive.`);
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
      await importBackup(file, { skipExisting });
      onClose();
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

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-backup-title"
      onClick={() => {
        if (!busyId) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(86dvh,42rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.14] bg-[#222224] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#0a84ff]/15 text-[#409cff]">
              <HardDrive className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 id="drive-backup-title" className="truncate text-[15px] font-semibold text-[#f5f5f7]">
                Google Drive Backups
              </h2>
              <p className="text-[11.5px] text-[#8e8e93]">Single JSON backup files in your Drive</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {token ? (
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
              onClick={onClose}
              className="grid size-8 place-items-center rounded-lg text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7] disabled:opacity-40"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
          {!token ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#19191b] p-5 text-center">
              <HardDrive className="mx-auto size-7 text-[#409cff]" />
              <p className="mt-3 text-sm font-semibold text-[#f5f5f7]">Connect Google Drive</p>
              <p className="mt-1 text-xs leading-relaxed text-[#98989f]">
                Sign in to view, save, and restore backup JSON files created by this app on any browser.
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
          ) : (
            <>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void handleCreateBackup()}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[#0a84ff]/45 bg-[#0a84ff] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#2994ff] disabled:opacity-60"
              >
                <Upload className="size-4" />
                <span>{busyId === "__new__" ? busyLabel || "Uploading…" : "Save new backup to Drive"}</span>
              </button>

              <label className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#19191b] px-3 py-2.5 text-xs text-[#d1d1d6]">
                <input
                  type="checkbox"
                  checked={skipExisting}
                  onChange={(event) => setSkipExisting(event.target.checked)}
                />
                <span>Skip cards and folders that already exist when restoring</span>
              </label>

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
                    Tap &ldquo;Save new backup to Drive&rdquo; to upload your first full JSON backup.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {files.map((file) => {
                    const rowBusy = busyId === file.id;
                    return (
                      <div
                        key={file.id}
                        className="rounded-xl border border-white/[0.09] bg-[#19191b] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-semibold text-[#f5f5f7]">{file.name}</p>
                            <p className="mt-0.5 text-[11px] tabular-nums text-[#8e8e93]">
                              {formatDriveDate(file.modifiedTime)} · {formatBytes(file.size)}
                            </p>
                            {file.description ? (
                              <p className="mt-1 truncate text-[11px] text-[#a1a1aa]">{file.description}</p>
                            ) : null}
                          </div>
                        </div>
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
                            disabled={Boolean(busyId)}
                            onClick={() => setConfirmOverwrite(file)}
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

        {/* Confirm Overwrite Dialog */}
        {confirmOverwrite ? (
          <div className="border-t border-white/[0.1] bg-[#1b1b1e] p-4">
            <p className="text-[13px] font-semibold text-[#f5f5f7]">
              Update &ldquo;{confirmOverwrite.name}&rdquo;?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#98989f]">
              This will replace the contents of that file on Google Drive with a fresh full JSON backup from this browser.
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
