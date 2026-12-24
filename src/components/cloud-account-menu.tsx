import { useState } from "react";
import { AlertCircle, Check, Cloud, LogOut, RefreshCw, Trash2, X } from "lucide-react";
import { safeAvatarUrl } from "@/lib/firebase";
import { CulledImage } from "@/lib/vault/media-culling";
import { useVault } from "@/lib/vault/store";

function formatSyncTime(timestamp: number | null): string {
  if (!timestamp) return "Not synced yet";
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 10) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function CloudAvatar({
  photoURL,
  name,
  size = "sm",
}: {
  photoURL?: string;
  name?: string;
  size?: "xs" | "sm" | "md";
}) {
  const [broken, setBroken] = useState(false);
  const safeUrl = safeAvatarUrl(photoURL);
  const initial = (name?.trim()[0] || "G").toUpperCase();
  const sizeClass =
    size === "xs"
      ? "size-5 text-[10px]"
      : size === "md"
        ? "size-9 text-sm"
        : "size-7 text-xs";

  if (safeUrl && !broken) {
    return (
      <CulledImage
        src={safeUrl}
        alt={name || "Google account"}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        wrapperClassName={`${sizeClass} shrink-0 overflow-hidden rounded-full border border-white/15`}
        className="h-full w-full object-cover"
        fallback={
          <span
            aria-hidden="true"
            className="grid h-full w-full place-items-center bg-[#0a84ff]/25 font-semibold text-[#e5e5ea]"
          >
            {initial}
          </span>
        }
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} grid shrink-0 place-items-center rounded-full border border-white/15 bg-[#0a84ff]/25 font-semibold text-[#e5e5ea]`}
    >
      {initial}
    </span>
  );
}

export function CloudAccountMenuSection({
  onActionDone,
  compact = false,
}: {
  onActionDone?: () => void;
  compact?: boolean;
}) {
  const authReady = useVault((s) => s.authReady);
  const cloudUser = useVault((s) => s.cloudUser);
  const syncStatus = useVault((s) => s.syncStatus);
  const syncProgress = useVault((s) => s.syncProgress);
  const lastSyncedAt = useVault((s) => s.lastSyncedAt);
  const syncError = useVault((s) => s.syncError);
  const autoSyncEnabled = useVault((s) => s.autoSyncEnabled);
  const toggleAutoSync = useVault((s) => s.toggleAutoSync);
  const signInGoogle = useVault((s) => s.signInGoogle);
  const signOutGoogle = useVault((s) => s.signOutGoogle);
  const syncNow = useVault((s) => s.syncNow);
  const cancelSync = useVault((s) => s.cancelSync);
  const openDeleteCloudConfirm = useVault((s) => s.openDeleteCloudConfirm);
  const [authBusy, setAuthBusy] = useState(false);

  const isBusy = syncStatus === "syncing" || syncStatus === "loading" || syncStatus === "deleting";
  const isDeleting = syncStatus === "deleting" || syncProgress?.phase === "deleting";
  const percent =
    syncProgress && syncProgress.total > 0
      ? Math.min(100, Math.round((syncProgress.completed / syncProgress.total) * 100))
      : 0;

  async function handleSignIn() {
    setAuthBusy(true);
    try {
      await signInGoogle();
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    setAuthBusy(true);
    try {
      await signOutGoogle();
      onActionDone?.();
    } finally {
      setAuthBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className={compact ? "px-1.5 py-2" : "px-2 py-2.5"}>
        <p className="text-[11px] font-medium tracking-wide text-[#8e8e93]">Google Sync</p>
        <p className="mt-1 text-xs text-[#7c7c82]">Checking account…</p>
      </div>
    );
  }

  if (!cloudUser) {
    return (
      <div className={compact ? "px-1.5 py-1.5" : "px-1 py-1"}>
        <p className="px-1.5 pb-1 text-[11px] font-medium tracking-wide text-[#8e8e93]">
          Google Sync
        </p>
        <button
          type="button"
          disabled={authBusy}
          onClick={() => void handleSignIn()}
          className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#2a2a2e] px-3 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:border-white/[0.22] hover:bg-[#343438] disabled:opacity-60"
        >
          <Cloud className="size-4 shrink-0 text-[#409cff]" />
          <span>{authBusy ? "Opening Google…" : "Sign in with Google"}</span>
        </button>
        <p className="mt-1.5 px-1.5 text-[11px] leading-snug text-[#7c7c82]">
          Sync privately to your Gmail account. Local data stays untouched.
        </p>
        {syncError ? (
          <p
            role="alert"
            className="mt-2 rounded-lg border border-[#ff453a]/30 bg-[#ff453a]/10 px-2.5 py-2 text-[11px] leading-snug text-[#ff857e]"
          >
            {syncError}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className={compact ? "px-1.5 py-1.5" : "px-1 py-1"}>
      <div className="flex items-center gap-2.5 px-1.5 pb-2">
        <CloudAvatar photoURL={cloudUser.photoURL} name={cloudUser.displayName || cloudUser.email} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#f5f5f7]">
            {cloudUser.displayName || "Google account"}
          </p>
          <p className="truncate text-[11px] text-[#8e8e93]" title={cloudUser.email}>
            {cloudUser.email}
          </p>
        </div>
      </div>

      <div className="space-y-1.5 px-1">
        <button
          type="button"
          disabled={isBusy || authBusy}
          onClick={() => void syncNow()}
          className={`flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border px-3 text-[13px] font-semibold transition-colors disabled:opacity-70 ${
            isDeleting
              ? "border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff857e]"
              : syncStatus === "synced"
                ? "border-[#30d158]/40 bg-[#30d158]/15 text-[#70e68f] hover:bg-[#30d158]/22"
                : syncStatus === "error"
                  ? "border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff857e] hover:bg-[#ff453a]/22"
                  : "border-[#0a84ff]/45 bg-[#0a84ff] text-white hover:bg-[#2994ff]"
          }`}
        >
          {isBusy ? (
            <RefreshCw className="size-3.5 shrink-0 animate-spin" />
          ) : syncStatus === "synced" ? (
            <Check className="size-3.5 shrink-0 stroke-[2.5]" />
          ) : syncStatus === "error" ? (
            <AlertCircle className="size-3.5 shrink-0" />
          ) : (
            <RefreshCw className="size-3.5 shrink-0" />
          )}
          <span>
            {syncStatus === "loading"
              ? "Loading cloud…"
              : syncStatus === "deleting"
                ? "Deleting…"
                : syncStatus === "syncing"
                  ? "Syncing…"
                  : syncStatus === "synced"
                    ? "Synced"
                    : syncStatus === "error"
                      ? "Retry sync"
                      : "Sync now"}
          </span>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={autoSyncEnabled}
          disabled={authBusy || isDeleting}
          onClick={() => toggleAutoSync()}
          className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.08] disabled:opacity-60"
        >
          <span>Auto-sync</span>
          <span className="inline-flex items-center gap-2">
            <span className={`text-[11px] font-semibold ${autoSyncEnabled ? "text-[#409cff]" : "text-[#8e8e93]"}`}>
              {autoSyncEnabled ? "On" : "Off"}
            </span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                autoSyncEnabled ? "bg-[#0a84ff]" : "bg-white/[0.16]"
              }`}
            >
              <span
                className={`size-3.5 rounded-full bg-white shadow-sm transition-transform ${
                  autoSyncEnabled ? "translate-x-[18px]" : "translate-x-[3px]"
                }`}
              />
            </span>
          </span>
        </button>

        {isBusy ? (
          <div className="rounded-xl border border-white/[0.1] bg-white/[0.04] p-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-medium text-[#e5e5ea]">
                {syncProgress?.label || (isDeleting ? "Deleting synced data…" : "Working…")}
              </span>
              <span className="shrink-0 tabular-nums text-[#a1a1a6]">{percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-150 ${
                  isDeleting ? "bg-[#ff453a]" : "bg-[#0a84ff]"
                }`}
                style={{ width: `${Math.max(4, percent)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[10px] tabular-nums text-[#8e8e93]">
                {syncProgress ? `${syncProgress.completed} / ${syncProgress.total}` : "Starting…"}
              </span>
              <button
                type="button"
                onClick={() => cancelSync()}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.14]"
              >
                <X className="size-3 shrink-0" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[#8e8e93]">
            <span>{autoSyncEnabled ? "Syncs automatically" : "Manual sync only"}</span>
            <span className="truncate tabular-nums">{formatSyncTime(lastSyncedAt)}</span>
          </div>
        )}

        {syncError ? (
          <p className="rounded-lg border border-[#ff453a]/25 bg-[#ff453a]/10 px-2 py-1.5 text-[11px] leading-snug text-[#ff857e]">
            {syncError}
          </p>
        ) : null}

        <button
          type="button"
          disabled={authBusy}
          onClick={() => void handleSignOut()}
          className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-transparent px-2.5 text-xs font-medium text-[#c7c7cc] transition-colors hover:bg-white/[0.06] hover:text-[#f5f5f7] disabled:opacity-60"
        >
          <LogOut className="size-3.5 shrink-0 text-[#8e8e93]" />
          <span>{authBusy ? "Signing out…" : "Sign out"}</span>
        </button>

        {!isBusy ? (
          <button
            type="button"
            disabled={authBusy}
            onClick={() => {
              onActionDone?.();
              openDeleteCloudConfirm();
            }}
            className="flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-[#ff857e]/85 transition-colors hover:bg-[#ff453a]/12 hover:text-[#ff857e] disabled:opacity-50"
          >
            <Trash2 className="size-3 shrink-0" />
            <span>Delete synced data</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
