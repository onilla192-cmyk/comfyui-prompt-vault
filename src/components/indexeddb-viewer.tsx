import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileJson,
  Folder as FolderIcon,
  HardDrive,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Search,
  Star,
  X,
} from "lucide-react";
import { BLOB_STORE, DATASET_KEY, DB_NAME, FOLDER_STORE, PRESET_STORE, type Dataset, type Folder, type Preset } from "@/lib/vault/types";

type ViewerTab = "app" | "localStorage" | "databases";
type BlobFilter = "all" | "local-media" | "cloud-media" | "mirror";
type AppStoreView = "blobs" | "presets" | "folders";

type MirrorSummary = {
  active: boolean;
  savedAt: number | null;
  lastSyncedAt: number | null;
  datasets: number;
  cards: number;
  favorites: number;
  presets: number;
  folders: number;
  favoriteTitles: string[];
};

type BlobEntry = {
  key: string;
  category: Exclude<BlobFilter, "all">;
  mimeType: string;
  size: number;
  mirrorSummary?: MirrorSummary;
  blob: Blob;
};

type LocalStorageEntry = {
  key: string;
  size: number;
  raw: string;
  datasets?: Dataset[];
};

type DbSummary = {
  name: string;
  version: number;
  stores: Array<{ name: string; count: number; keyPath: string }>;
};

type StorePreviewEntry = {
  key: string;
  preview: string;
  sizeApprox: number;
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(ts: number | string | null | undefined): string {
  if (!ts) return "—";
  const date = typeof ts === "number" ? new Date(ts) : new Date(ts);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sanitizeForJsonPreview(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[nested object]";
  if (typeof value === "string") {
    if (value.startsWith("data:") && value.length > 200) {
      return `[data URL · ${formatBytes(value.length)}]`;
    }
    if (value.length > 1500) {
      return `${value.slice(0, 1500)}… [${value.length} chars]`;
    }
    return value;
  }
  if (value instanceof Blob) {
    return `[Blob · ${value.type || "unknown"} · ${formatBytes(value.size)}]`;
  }
  if (value instanceof ArrayBuffer) {
    return `[ArrayBuffer · ${formatBytes(value.byteLength)}]`;
  }
  if (ArrayBuffer.isView(value)) {
    return `[TypedArray · ${formatBytes(value.byteLength)}]`;
  }
  if (Array.isArray(value)) {
    if (value.length > 50) {
      return [...value.slice(0, 50).map((item) => sanitizeForJsonPreview(item, depth + 1)), `… (${value.length - 50} more)`];
    }
    return value.map((item) => sanitizeForJsonPreview(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      out[k] = sanitizeForJsonPreview(v, depth + 1);
    }
    return out;
  }
  return value;
}

function safeOpenExistingDb(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let abortedCreate = false;
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(name);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      // Never create an empty database or modify schema while inspecting
      abortedCreate = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      if (abortedCreate) {
        request.result.close();
        resolve(null);
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function readAllWithKeys<T>(db: IDBDatabase, storeName: string): Promise<Array<{ key: string; value: T }>> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      let keys: IDBValidKey[] | null = null;
      let values: T[] | null = null;
      const done = () => {
        if (keys === null || values === null) return;
        resolve(
          keys.map((key, index) => ({
            key: String(key),
            value: values![index],
          })),
        );
      };
      keysReq.onsuccess = () => {
        keys = keysReq.result ?? [];
        done();
      };
      valsReq.onsuccess = () => {
        values = (valsReq.result as T[]) ?? [];
        done();
      };
      keysReq.onerror = () => resolve([]);
      valsReq.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function readFirstNWithKeys(db: IDBDatabase, storeName: string, maxRows = 100): Promise<StorePreviewEntry[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    const rows: StorePreviewEntry[] = [];
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || rows.length >= maxRows) {
          resolve(rows);
          return;
        }
        const safe = sanitizeForJsonPreview(cursor.value);
        let preview = "";
        try {
          preview = JSON.stringify(safe, null, 2);
        } catch {
          preview = String(cursor.value);
        }
        rows.push({
          key: String(cursor.key),
          preview,
          sizeApprox: preview.length,
        });
        cursor.continue();
      };
      req.onerror = () => resolve(rows);
    } catch {
      resolve(rows);
    }
  });
}

function countStoreRows(db: IDBDatabase, storeName: string): Promise<number> {
  return new Promise((resolve) => {
    try {
      const req = db.transaction(storeName, "readonly").objectStore(storeName).count();
      req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
      req.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  }
  return Promise.resolve(false);
}

function BlobThumbnailPreview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.type.startsWith("image/")) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  if (!blob.type.startsWith("image/") || !url) return null;
  return (
    <div className="mb-2.5 overflow-hidden rounded-lg border border-white/[0.1] bg-[#111113] p-2">
      <img src={url} alt="" className="max-h-44 w-auto rounded object-contain" />
    </div>
  );
}

function CopyButton({ text, label = "Copy JSON" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          if (timer.current) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1400);
        });
      }}
      className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 text-[11px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.12]"
    >
      {copied ? <Check className="size-3 text-[#30d158]" /> : <Copy className="size-3" />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function IndexedDbViewerDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<ViewerTab>("app");
  const [appStore, setAppStore] = useState<AppStoreView>("blobs");
  const [blobFilter, setBlobFilter] = useState<BlobFilter>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [blobs, setBlobs] = useState<BlobEntry[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [localEntries, setLocalEntries] = useState<LocalStorageEntry[]>([]);
  const [dbSummaries, setDbSummaries] = useState<DbSummary[]>([]);
  const [databasesApiSupported, setDatabasesApiSupported] = useState(true);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [activeStoreRef, setActiveStoreRef] = useState<{ dbName: string; storeName: string } | null>(null);
  const [storePreviewRows, setStorePreviewRows] = useState<StorePreviewEntry[]>([]);
  const [loadingStorePreview, setLoadingStorePreview] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setExpandedKey(null);
    setActiveStoreRef(null);
    setStorePreviewRows([]);

    // 1. Read localStorage
    const nextLocal: LocalStorageEntry[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const raw = localStorage.getItem(key) ?? "";
        let datasets: Dataset[] | undefined;
        if (key === DATASET_KEY) {
          try {
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) datasets = parsed as Dataset[];
          } catch {
            datasets = undefined;
          }
        }
        nextLocal.push({ key, size: new Blob([raw]).size, raw, datasets });
      }
      nextLocal.sort((a, b) => a.key.localeCompare(b.key));
    } catch {
      // Ignore restricted storage access
    }
    setLocalEntries(nextLocal);

    // 2. Discover IndexedDB databases without creating empty ones
    let dbNames: string[] = [];
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      try {
        const list = await indexedDB.databases();
        dbNames = list.map((d) => d.name).filter((n): n is string => typeof n === "string" && n.length > 0);
        setDatabasesApiSupported(true);
      } catch {
        setDatabasesApiSupported(false);
        dbNames = [DB_NAME];
      }
    } else {
      setDatabasesApiSupported(false);
      dbNames = [DB_NAME];
    }

    const summaries: DbSummary[] = [];
    for (const name of dbNames) {
      const db = await safeOpenExistingDb(name);
      if (!db) continue;
      const storeNames = Array.from(db.objectStoreNames);
      const stores: DbSummary["stores"] = [];
      for (const storeName of storeNames) {
        const count = await countStoreRows(db, storeName);
        let keyPath = "(out-of-line)";
        try {
          const kp = db.transaction(storeName, "readonly").objectStore(storeName).keyPath;
          if (typeof kp === "string" && kp) keyPath = kp;
          else if (Array.isArray(kp) && kp.length) keyPath = kp.join(", ");
        } catch {
          keyPath = "—";
        }
        stores.push({ name: storeName, count, keyPath });
      }
      summaries.push({ name, version: db.version, stores });
      db.close();
    }
    summaries.sort((a, b) => (a.name === DB_NAME ? -1 : b.name === DB_NAME ? 1 : a.name.localeCompare(b.name)));
    setDbSummaries(summaries);

    // 3. Read main app DB read-only
    const appDb = await safeOpenExistingDb(DB_NAME);
    if (appDb) {
      const [rawBlobs, rawPresets, rawFolders] = await Promise.all([
        readAllWithKeys<unknown>(appDb, BLOB_STORE),
        readAllWithKeys<Preset>(appDb, PRESET_STORE),
        readAllWithKeys<Folder>(appDb, FOLDER_STORE),
      ]);
      appDb.close();

      const parsedBlobs: BlobEntry[] = [];
      for (const { key, value } of rawBlobs) {
        if (!(value instanceof Blob)) continue;
        const category: BlobEntry["category"] = key.startsWith("cloud-mirror-")
          ? "mirror"
          : key.startsWith("cloud-")
            ? "cloud-media"
            : "local-media";
        let mirrorSummary: MirrorSummary | undefined;
        if (category === "mirror") {
          try {
            const parsed = JSON.parse(await value.text()) as {
              active?: boolean;
              savedAt?: number;
              lastSyncedAt?: number | null;
              datasets?: Dataset[];
              presets?: Preset[];
              folders?: Folder[];
            };
            const allItems = Array.isArray(parsed.datasets)
              ? parsed.datasets.flatMap((ds) => (Array.isArray(ds.items) ? ds.items : []))
              : [];
            const favItems = allItems.filter((item) => !!item.favorited);
            mirrorSummary = {
              active: parsed.active !== false,
              savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : null,
              lastSyncedAt: typeof parsed.lastSyncedAt === "number" ? parsed.lastSyncedAt : null,
              datasets: Array.isArray(parsed.datasets) ? parsed.datasets.length : 0,
              cards: allItems.length,
              favorites: favItems.length,
              presets: Array.isArray(parsed.presets) ? parsed.presets.length : 0,
              folders: Array.isArray(parsed.folders) ? parsed.folders.length : 0,
              favoriteTitles: favItems.map((item) => item.name || "Untitled card"),
            };
          } catch {
            mirrorSummary = undefined;
          }
        }
        parsedBlobs.push({
          key,
          category,
          mimeType: value.type || "application/octet-stream",
          size: value.size,
          ...(mirrorSummary ? { mirrorSummary } : {}),
          blob: value,
        });
      }
      parsedBlobs.sort((a, b) => {
        const order = { mirror: 0, "local-media": 1, "cloud-media": 2 };
        if (order[a.category] !== order[b.category]) return order[a.category] - order[b.category];
        return b.size - a.size;
      });
      setBlobs(parsedBlobs);
      setPresets(rawPresets.map((row) => row.value).filter((row) => row && typeof row.id === "string"));
      setFolders(rawFolders.map((row) => row.value).filter((row) => row && typeof row.id === "string"));
    } else {
      setBlobs([]);
      setPresets([]);
      setFolders([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function openRawStore(dbName: string, storeName: string) {
    setActiveStoreRef({ dbName, storeName });
    setLoadingStorePreview(true);
    setStorePreviewRows([]);
    setExpandedKey(null);
    const db = await safeOpenExistingDb(dbName);
    if (!db) {
      setLoadingStorePreview(false);
      return;
    }
    const rows = await readFirstNWithKeys(db, storeName, 100);
    db.close();
    setStorePreviewRows(rows);
    setLoadingStorePreview(false);
  }

  const totalBlobBytes = useMemo(() => blobs.reduce((sum, entry) => sum + entry.size, 0), [blobs]);
  const totalLocalStorageBytes = useMemo(() => localEntries.reduce((sum, entry) => sum + entry.size, 0), [localEntries]);
  const localDatasetSummary = useMemo(() => {
    const dsEntry = localEntries.find((entry) => entry.key === DATASET_KEY);
    const items = dsEntry?.datasets?.flatMap((ds) => (Array.isArray(ds.items) ? ds.items : [])) ?? [];
    return {
      datasets: dsEntry?.datasets?.length ?? 0,
      cards: items.length,
      favorites: items.filter((item) => !!item.favorited).length,
    };
  }, [localEntries]);
  const mirrorBlobs = useMemo(() => blobs.filter((b) => b.category === "mirror"), [blobs]);
  const activeMirror = mirrorBlobs.find((b) => b.mirrorSummary?.active);

  const q = search.trim().toLowerCase();
  const filteredBlobs = useMemo(() => {
    return blobs.filter((entry) => {
      if (blobFilter !== "all" && entry.category !== blobFilter) return false;
      if (!q) return true;
      return (
        entry.key.toLowerCase().includes(q) ||
        entry.mimeType.toLowerCase().includes(q) ||
        entry.category.includes(q)
      );
    });
  }, [blobs, blobFilter, q]);

  const filteredPresets = useMemo(() => {
    if (!q) return presets;
    return presets.filter(
      (preset) =>
        preset.id.toLowerCase().includes(q) ||
        preset.title.toLowerCase().includes(q) ||
        preset.prompt.toLowerCase().includes(q),
    );
  }, [presets, q]);

  const filteredFolders = useMemo(() => {
    if (!q) return folders;
    return folders.filter(
      (folder) => folder.id.toLowerCase().includes(q) || folder.name.toLowerCase().includes(q),
    );
  }, [folders, q]);

  const filteredLocalEntries = useMemo(() => {
    if (!q) return localEntries;
    return localEntries.filter(
      (entry) =>
        entry.key.toLowerCase().includes(q) ||
        entry.raw.toLowerCase().includes(q),
    );
  }, [localEntries, q]);

  const filteredStoreRows = useMemo(() => {
    if (!q) return storePreviewRows;
    return storePreviewRows.filter(
      (row) => row.key.toLowerCase().includes(q) || row.preview.toLowerCase().includes(q),
    );
  }, [storePreviewRows, q]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="idb-viewer-title"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[min(88dvh,780px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#1e1e21] text-[#f5f5f7] shadow-2xl"
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-[#0a84ff]/30 bg-[#0a84ff]/15 text-[#409cff]">
              <Database className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 id="idb-viewer-title" className="truncate text-[16px] font-semibold leading-tight text-[#f5f5f7]">
                IndexedDB Viewer
              </h2>
              <p className="mt-0.5 truncate text-[11.5px] text-[#98989f]">
                {loading
                  ? "Scanning local browser storage…"
                  : `${dbSummaries.length} database${dbSummaries.length === 1 ? "" : "s"} · ${formatBytes(totalBlobBytes)} blobs · ${formatBytes(totalLocalStorageBytes)} localStorage`}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading}
              aria-label="Refresh storage snapshot"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#2a2a2e] px-3 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-[#343438] disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close IndexedDB viewer"
              className="grid size-9 place-items-center rounded-xl border border-white/[0.08] bg-transparent text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-[#f5f5f7]"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        {/* Summary strip */}
        <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-white/[0.08] bg-[#18181b] px-4 py-3 sm:grid-cols-4 sm:px-5">
          <div className="rounded-xl border border-white/[0.08] bg-[#222225] px-3 py-2">
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#8e8e93]">Local Cards</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#f5f5f7]">
              {localDatasetSummary.cards}
              <span className="ml-1.5 text-[11px] font-normal text-[#f5c542]">
                ({localDatasetSummary.favorites} fav)
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#222225] px-3 py-2">
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#8e8e93]">Local Presets</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#f5f5f7]">
              {presets.length}
              <span className="ml-1.5 text-[11px] font-normal text-[#98989f]">
                ({folders.length} fold)
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#222225] px-3 py-2">
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#8e8e93]">Blobs Store</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#f5f5f7]">
              {blobs.length}
              <span className="ml-1.5 text-[11px] font-normal text-[#98989f]">{formatBytes(totalBlobBytes)}</span>
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#222225] px-3 py-2">
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#8e8e93]">Account Copy</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-[#f5f5f7]">
              {activeMirror?.mirrorSummary ? (
                <span className="tabular-nums text-[#70e68f]">
                  {activeMirror.mirrorSummary.cards} cards · {activeMirror.mirrorSummary.favorites} fav
                </span>
              ) : (
                <span className="text-[#8e8e93]">None saved</span>
              )}
            </p>
          </div>
        </div>

        {/* Tabs & Search */}
        <div className="flex shrink-0 flex-col gap-2 border-b border-white/[0.08] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex gap-1" role="tablist">
            {(
              [
                { id: "app", label: "App Data", icon: Layers },
                { id: "localStorage", label: "localStorage", icon: FileJson },
                { id: "databases", label: "All Databases", icon: HardDrive },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setExpandedKey(null);
                  setActiveStoreRef(null);
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                  tab === id
                    ? "border-[#0a84ff]/45 bg-[#0a84ff]/16 text-white"
                    : "border-transparent text-[#98989f] hover:bg-white/[0.06] hover:text-[#e5e5ea]"
                }`}
              >
                <Icon className="size-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <label className="relative flex items-center sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-[#8e8e93]" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter keys or text…"
              className="h-8 w-full rounded-lg border border-white/[0.1] bg-[#141416] pr-2.5 pl-8 text-xs text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none"
            />
          </label>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 [touch-action:pan-y] sm:px-5">
          {loading ? (
            <div className="grid min-h-[200px] place-items-center text-xs text-[#98989f]">
              Reading local browser databases…
            </div>
          ) : tab === "app" ? (
            <div className="space-y-3">
              {/* Store selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(
                    [
                      { id: "blobs", label: `blobs (${blobs.length})`, icon: ImageIcon },
                      { id: "presets", label: `presets (${presets.length})`, icon: Layers },
                      { id: "folders", label: `folders (${folders.length})`, icon: FolderIcon },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setAppStore(id);
                        setExpandedKey(null);
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                        appStore === id
                          ? "border-white/[0.2] bg-[#2e2e32] text-[#f5f5f7]"
                          : "border-white/[0.06] bg-[#18181b] text-[#98989f] hover:text-[#e5e5ea]"
                      }`}
                    >
                      <Icon className="size-3 shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {appStore === "blobs" ? (
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: "all", label: "All" },
                        { id: "mirror", label: "Account Copy" },
                        { id: "local-media", label: "Local Media" },
                        { id: "cloud-media", label: "Cloud Cache" },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setBlobFilter(id)}
                        className={`h-7 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                          blobFilter === id
                            ? "border-[#0a84ff]/45 bg-[#0a84ff]/15 text-[#70b8ff]"
                            : "border-white/[0.08] bg-transparent text-[#8e8e93] hover:text-[#e5e5ea]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {appStore === "blobs" ? (
                filteredBlobs.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                    No blobs match this filter.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {filteredBlobs.map((entry) => {
                      const isOpen = expandedKey === `blob:${entry.key}`;
                      return (
                        <div key={entry.key} className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#242427]">
                          <button
                            type="button"
                            onClick={() => setExpandedKey(isOpen ? null : `blob:${entry.key}`)}
                            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                          >
                            {isOpen ? (
                              <ChevronDown className="size-3.5 shrink-0 text-[#8e8e93]" />
                            ) : (
                              <ChevronRight className="size-3.5 shrink-0 text-[#8e8e93]" />
                            )}
                            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#f5f5f7]">
                              {entry.key}
                            </span>
                            <span
                              className={`hidden shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold sm:inline ${
                                entry.category === "mirror"
                                  ? "bg-[#30d158]/15 text-[#70e68f]"
                                  : entry.category === "cloud-media"
                                    ? "bg-[#0a84ff]/15 text-[#66b2ff]"
                                    : "bg-white/[0.08] text-[#c7c7cc]"
                              }`}
                            >
                              {entry.category === "mirror"
                                ? "Account copy"
                                : entry.category === "cloud-media"
                                  ? "Cloud cache"
                                  : "Local media"}
                            </span>
                            <span className="shrink-0 tabular-nums text-[11px] text-[#98989f]">
                              {formatBytes(entry.size)}
                            </span>
                          </button>

                          {isOpen ? (
                            <div className="border-t border-white/[0.06] bg-[#18181b] px-3.5 py-3 text-xs">
                              <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#98989f]">
                                <span>
                                  Type: <strong className="font-medium text-[#e5e5ea]">{entry.mimeType}</strong>
                                </span>
                                <span>
                                  Size: <strong className="font-medium text-[#e5e5ea]">{formatBytes(entry.size)}</strong>
                                </span>
                              </div>
                              {entry.mirrorSummary ? (
                                <div className="space-y-2 rounded-lg border border-white/[0.08] bg-[#202023] p-3">
                                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#e5e5ea]">
                                    <span>Active: {entry.mirrorSummary.active ? "Yes" : "No (cleared)"}</span>
                                    <span>Datasets: {entry.mirrorSummary.datasets}</span>
                                    <span>Cards: {entry.mirrorSummary.cards}</span>
                                    <span className="text-[#f5c542]">Favorites: {entry.mirrorSummary.favorites}</span>
                                    <span>Presets: {entry.mirrorSummary.presets}</span>
                                    <span>Folders: {entry.mirrorSummary.folders}</span>
                                  </div>
                                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#8e8e93]">
                                    <span>Saved: {formatDateTime(entry.mirrorSummary.savedAt)}</span>
                                    <span>Last cloud sync: {formatDateTime(entry.mirrorSummary.lastSyncedAt)}</span>
                                  </div>
                                  {entry.mirrorSummary.favoriteTitles.length > 0 ? (
                                    <div className="pt-1">
                                      <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#8e8e93]">
                                        Favorited cards in this copy
                                      </p>
                                      <ul className="mt-1 space-y-0.5 text-[11.5px] text-[#e5e5ea]">
                                        {entry.mirrorSummary.favoriteTitles.slice(0, 30).map((title, idx) => (
                                          <li key={`${title}-${idx}`} className="flex items-center gap-1.5">
                                            <Star className="size-3 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                                            <span className="truncate">{title}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-[#8e8e93]">No favorited cards inside this copy.</p>
                                  )}
                                </div>
                              ) : (
                                <BlobThumbnailPreview blob={entry.blob} />
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : appStore === "presets" ? (
                filteredPresets.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                    No local presets stored in IndexedDB.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {filteredPresets.map((preset) => {
                      const isOpen = expandedKey === `preset:${preset.id}`;
                      const json = JSON.stringify(sanitizeForJsonPreview(preset), null, 2);
                      return (
                        <div key={preset.id} className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#242427]">
                          <button
                            type="button"
                            onClick={() => setExpandedKey(isOpen ? null : `preset:${preset.id}`)}
                            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                          >
                            {isOpen ? (
                              <ChevronDown className="size-3.5 shrink-0 text-[#8e8e93]" />
                            ) : (
                              <ChevronRight className="size-3.5 shrink-0 text-[#8e8e93]" />
                            )}
                            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#f5f5f7]">
                              {preset.title}
                            </span>
                            {preset.starred ? <Star className="size-3 shrink-0 fill-[#f5c542] text-[#f5c542]" /> : null}
                            <span className="hidden shrink-0 font-mono text-[10.5px] text-[#8e8e93] sm:inline">
                              {preset.id}
                            </span>
                            <span className="shrink-0 text-[11px] text-[#98989f]">
                              {preset.thumbnail ? formatBytes(preset.thumbnail.size || preset.thumbnail.dataUrl.length) : "Text"}
                            </span>
                          </button>
                          {isOpen ? (
                            <div className="border-t border-white/[0.06] bg-[#18181b] px-3.5 py-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <span className="text-[11px] text-[#8e8e93]">
                                  Created {formatDateTime(preset.createdAt)}
                                  {preset.folderId ? ` · Folder: ${preset.folderId}` : ""}
                                </span>
                                <CopyButton text={json} />
                              </div>
                              <pre className="max-h-60 overflow-auto rounded-lg border border-white/[0.08] bg-[#111113] p-2.5 font-mono text-[11px] leading-relaxed text-[#d1d1d6]">
                                {json}
                              </pre>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : filteredFolders.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                  No local folders stored in IndexedDB.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {filteredFolders.map((folder) => (
                    <div
                      key={folder.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#242427] px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#f5f5f7]">{folder.name}</p>
                        <p className="truncate font-mono text-[10.5px] text-[#8e8e93]">
                          {folder.id}
                          {folder.parentId ? ` · parent: ${folder.parentId}` : ""}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#98989f]">{formatDateTime(folder.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === "localStorage" ? (
            filteredLocalEntries.length === 0 ? (
              <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                No localStorage keys match this filter.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredLocalEntries.map((entry) => {
                  const isOpen = expandedKey === `ls:${entry.key}`;
                  const pretty = (() => {
                    try {
                      return JSON.stringify(sanitizeForJsonPreview(JSON.parse(entry.raw)), null, 2);
                    } catch {
                      return entry.raw;
                    }
                  })();
                  return (
                    <div key={entry.key} className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#242427]">
                      <button
                        type="button"
                        onClick={() => setExpandedKey(isOpen ? null : `ls:${entry.key}`)}
                        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                      >
                        {isOpen ? (
                          <ChevronDown className="size-3.5 shrink-0 text-[#8e8e93]" />
                        ) : (
                          <ChevronRight className="size-3.5 shrink-0 text-[#8e8e93]" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-medium text-[#f5f5f7]">
                          {entry.key}
                        </span>
                        {entry.datasets ? (
                          <span className="hidden shrink-0 rounded-md bg-[#0a84ff]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#66b2ff] sm:inline">
                            {entry.datasets.length} dataset{entry.datasets.length === 1 ? "" : "s"} ·{" "}
                            {entry.datasets.reduce((sum, d) => sum + (d.items?.length ?? 0), 0)} cards
                          </span>
                        ) : null}
                        <span className="shrink-0 tabular-nums text-[11px] text-[#98989f]">
                          {formatBytes(entry.size)}
                        </span>
                      </button>

                      {isOpen ? (
                        <div className="space-y-2.5 border-t border-white/[0.06] bg-[#18181b] px-3.5 py-3">
                          {entry.datasets ? (
                            <div className="space-y-2">
                              {entry.datasets.map((ds) => (
                                <div key={ds.id} className="rounded-lg border border-white/[0.08] bg-[#202023] p-2.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold text-[#f5f5f7]">{ds.name}</span>
                                    <span className="text-[10.5px] text-[#8e8e93]">
                                      {ds.items?.length ?? 0} card{ds.items?.length === 1 ? "" : "s"}
                                    </span>
                                  </div>
                                  {ds.items?.length ? (
                                    <ul className="mt-1.5 space-y-1 text-[11.5px] text-[#d1d1d6]">
                                      {ds.items.map((item) => (
                                        <li key={item.id} className="flex items-center justify-between gap-2">
                                          <span className="flex min-w-0 items-center gap-1.5">
                                            {item.favorited ? (
                                              <Star className="size-3 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                                            ) : null}
                                            <span className="truncate">{item.name || "Untitled card"}</span>
                                            {item.fromPreset ? (
                                              <span className="shrink-0 rounded bg-[#0a84ff]/20 px-1 py-px text-[9.5px] font-medium text-[#66b2ff]">
                                                Preset
                                              </span>
                                            ) : null}
                                          </span>
                                          <span className="shrink-0 text-[10.5px] text-[#8e8e93]">
                                            {item.images?.length ?? 0} media
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : null}
                          <div className="flex justify-end">
                            <CopyButton text={entry.raw} />
                          </div>
                          <pre className="max-h-56 overflow-auto rounded-lg border border-white/[0.08] bg-[#111113] p-2.5 font-mono text-[11px] leading-relaxed text-[#d1d1d6]">
                            {pretty}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )
          ) : activeStoreRef ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveStoreRef(null);
                    setStorePreviewRows([]);
                    setExpandedKey(null);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#2a2a2e] px-2.5 text-xs font-medium text-[#f5f5f7] hover:bg-[#343438]"
                >
                  <ChevronRight className="size-3.5 rotate-180" />
                  <span>All databases</span>
                </button>
                <span className="truncate font-mono text-[11px] text-[#98989f]">
                  {activeStoreRef.dbName} / {activeStoreRef.storeName}
                </span>
              </div>

              {loadingStorePreview ? (
                <p className="py-8 text-center text-xs text-[#98989f]">Reading records…</p>
              ) : filteredStoreRows.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                  No records found in this store.
                </p>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-[11px] text-[#8e8e93]">Showing up to first 100 entries (read-only).</p>
                  {filteredStoreRows.map((row) => {
                    const isOpen = expandedKey === `raw:${row.key}`;
                    return (
                      <div key={row.key} className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#242427]">
                        <button
                          type="button"
                          onClick={() => setExpandedKey(isOpen ? null : `raw:${row.key}`)}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-white/[0.04]"
                        >
                          {isOpen ? (
                            <ChevronDown className="size-3.5 shrink-0 text-[#8e8e93]" />
                          ) : (
                            <ChevronRight className="size-3.5 shrink-0 text-[#8e8e93]" />
                          )}
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#f5f5f7]">
                            {row.key}
                          </span>
                          <span className="shrink-0 tabular-nums text-[10.5px] text-[#8e8e93]">
                            {formatBytes(row.sizeApprox)}
                          </span>
                        </button>
                        {isOpen ? (
                          <div className="border-t border-white/[0.06] bg-[#18181b] px-3.5 py-2.5">
                            <div className="mb-2 flex justify-end">
                              <CopyButton text={row.preview} />
                            </div>
                            <pre className="max-h-60 overflow-auto rounded-lg border border-white/[0.08] bg-[#111113] p-2.5 font-mono text-[11px] leading-relaxed text-[#d1d1d6]">
                              {row.preview}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {!databasesApiSupported ? (
                <p className="rounded-lg border border-white/[0.1] bg-[#242427] px-3 py-2 text-[11.5px] text-[#a1a1a6]">
                  Your browser doesn&apos;t allow listing all IndexedDB databases — showing the main Prompt Vault database only.
                </p>
              ) : null}
              {dbSummaries.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#18181b] px-4 py-8 text-center text-xs text-[#8e8e93]">
                  No IndexedDB databases found on this origin yet.
                </p>
              ) : (
                dbSummaries.map((db) => (
                  <div key={db.name} className="overflow-hidden rounded-xl border border-white/[0.1] bg-[#242427]">
                    <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2.5">
                      <span className="truncate font-mono text-xs font-semibold text-[#f5f5f7]">{db.name}</span>
                      <span className="shrink-0 text-[11px] text-[#8e8e93]">v{db.version}</span>
                    </div>
                    <div className="divide-y divide-white/[0.05]">
                      {db.stores.length === 0 ? (
                        <p className="px-3.5 py-2.5 text-[11.5px] text-[#8e8e93]">No object stores</p>
                      ) : (
                        db.stores.map((store) => (
                          <button
                            key={store.name}
                            type="button"
                            onClick={() => void openRawStore(db.name, store.name)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-[11.5px] text-[#e5e5ea]">{store.name}</p>
                              <p className="truncate text-[10.5px] text-[#8e8e93]">keyPath: {store.keyPath}</p>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-[#409cff]">
                              <span>{store.count} row{store.count === 1 ? "" : "s"}</span>
                              <ChevronRight className="size-3.5" />
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.08] bg-[#18181b] px-4 py-2.5 text-[11px] text-[#8e8e93] sm:px-5">
          <span>Read-only view — nothing here is modified or deleted.</span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-white/[0.12] bg-[#2a2a2e] px-3 text-xs font-medium text-[#e5e5ea] hover:bg-[#343438]"
          >
            Done
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
