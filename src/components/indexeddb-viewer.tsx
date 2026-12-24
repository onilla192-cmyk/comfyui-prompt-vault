import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  RefreshCw,
  Search,
  Star,
} from "lucide-react";
import { useFullscreenMediaCover, useMediaInView } from "@/lib/vault/media-culling";
import {
  BLOB_STORE,
  DATASET_KEY,
  DB_NAME,
  FOLDER_STORE,
  PRESET_STORE,
  type Dataset,
  type Folder,
  type Preset,
} from "@/lib/vault/types";

type ViewerTab = "cards" | "media" | "presets" | "raw";

type MirrorSummary = {
  active: boolean;
  savedAt: number | null;
  lastSyncedAt: number | null;
  cards: number;
  favorites: number;
  presets: number;
  folders: number;
  favoriteTitles: string[];
};

type BlobEntry = {
  key: string;
  kind: "Account copy" | "Cloud cache" | "Local media";
  mimeType: string;
  size: number;
  mirrorSummary?: MirrorSummary;
  blob: Blob;
};

type LocalStorageEntry = {
  key: string;
  size: number;
  raw: string;
};

type DbSummary = {
  name: string;
  version: number;
  stores: Array<{ name: string; count: number; keyPath: string }>;
};

type RawPreviewTarget =
  | { type: "idb"; dbName: string; storeName: string }
  | { type: "ls"; key: string };

type RawRow = {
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

function sanitizeForJson(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[nested]";
  if (typeof value === "string") {
    if (value.startsWith("data:") && value.length > 200) {
      return `[data URL · ${formatBytes(value.length)}]`;
    }
    if (value.length > 1600) {
      return `${value.slice(0, 1600)}… (${value.length} chars)`;
    }
    return value;
  }
  if (value instanceof Blob) {
    return `[Blob · ${value.type || "unknown"} · ${formatBytes(value.size)}]`;
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return `[Binary · ${formatBytes(value.byteLength)}]`;
  }
  if (Array.isArray(value)) {
    const slice = value.slice(0, 50).map((item) => sanitizeForJson(item, depth + 1));
    return value.length > 50 ? [...slice, `… (${value.length - 50} more)`] : slice;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      out[k] = sanitizeForJson(v, depth + 1);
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
      const store = db.transaction(storeName, "readonly").objectStore(storeName);
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      let keys: IDBValidKey[] | null = null;
      let values: T[] | null = null;
      const done = () => {
        if (keys === null || values === null) return;
        resolve(keys.map((key, idx) => ({ key: String(key), value: values![idx] })));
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

function readFirstNRows(db: IDBDatabase, storeName: string, maxRows = 100): Promise<RawRow[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    const rows: RawRow[] = [];
    try {
      const req = db.transaction(storeName, "readonly").objectStore(storeName).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || rows.length >= maxRows) {
          resolve(rows);
          return;
        }
        let preview = "";
        try {
          preview = JSON.stringify(sanitizeForJson(cursor.value), null, 2);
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
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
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
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.08] whitespace-nowrap"
    >
      {copied ? <Check className="size-3.5 text-[#30d158]" /> : <Copy className="size-3.5" />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

function BlobPreview({ blob }: { blob: Blob }) {
  const ref = useRef<HTMLDivElement>(null);
  const isImage = blob.type.startsWith("image/");
  const inView = useMediaInView(ref, { enabled: isImage, allowOverFullscreen: true });
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage || !inView) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [blob, isImage, inView]);

  if (!isImage) {
    return (
      <p className="text-xs text-[#98989f]">
        Binary data ({blob.type || "unknown type"} · {formatBytes(blob.size)})
      </p>
    );
  }
  return (
    <div ref={ref} className="relative h-48 w-full overflow-hidden rounded-lg bg-[#111113] [contain:layout_paint]">
      {url ? (
        <img
          src={url}
          alt="Stored media preview"
          decoding="async"
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : null}
    </div>
  );
}

export function IndexedDbViewerDialog({ onClose }: { onClose: () => void }) {
  useFullscreenMediaCover(true);
  const [tab, setTab] = useState<ViewerTab>("cards");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [blobs, setBlobs] = useState<BlobEntry[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [localEntries, setLocalEntries] = useState<LocalStorageEntry[]>([]);
  const [dbSummaries, setDbSummaries] = useState<DbSummary[]>([]);
  const [databasesApiSupported, setDatabasesApiSupported] = useState(true);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [rawTarget, setRawTarget] = useState<RawPreviewTarget | null>(null);
  const [rawRows, setRawRows] = useState<RawRow[]>([]);
  const [loadingRaw, setLoadingRaw] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setExpandedKey(null);
    setRawTarget(null);
    setRawRows([]);

    // 1. Read localStorage (read-only)
    const nextLocal: LocalStorageEntry[] = [];
    let nextDatasets: Dataset[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const raw = localStorage.getItem(key) ?? "";
        nextLocal.push({ key, size: new Blob([raw]).size, raw });
        if (key === DATASET_KEY) {
          try {
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) nextDatasets = parsed as Dataset[];
          } catch {
            nextDatasets = [];
          }
        }
      }
      nextLocal.sort((a, b) => a.key.localeCompare(b.key));
    } catch {
      // Restricted browser storage
    }
    setLocalEntries(nextLocal);
    setDatasets(nextDatasets);

    // 2. List IndexedDB databases without creating empty ones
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
        let keyPath = "out-of-line";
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

    // 3. Read main app IndexedDB stores (read-only)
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
        const kind: BlobEntry["kind"] = key.startsWith("cloud-mirror-")
          ? "Account copy"
          : key.startsWith("cloud-")
            ? "Cloud cache"
            : "Local media";
        let mirrorSummary: MirrorSummary | undefined;
        if (kind === "Account copy") {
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
          kind,
          mimeType: value.type || "application/octet-stream",
          size: value.size,
          ...(mirrorSummary ? { mirrorSummary } : {}),
          blob: value,
        });
      }
      parsedBlobs.sort((a, b) => {
        const order = { "Account copy": 0, "Local media": 1, "Cloud cache": 2 };
        if (order[a.kind] !== order[b.kind]) return order[a.kind] - order[b.kind];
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

  async function openIdbStore(dbName: string, storeName: string) {
    setRawTarget({ type: "idb", dbName, storeName });
    setLoadingRaw(true);
    setRawRows([]);
    setExpandedKey(null);
    const db = await safeOpenExistingDb(dbName);
    if (!db) {
      setLoadingRaw(false);
      return;
    }
    const rows = await readFirstNRows(db, storeName, 100);
    db.close();
    setRawRows(rows);
    setLoadingRaw(false);
  }

  function openLocalStorageKey(entry: LocalStorageEntry) {
    setRawTarget({ type: "ls", key: entry.key });
    setExpandedKey(`raw:${entry.key}`);
    let preview = entry.raw;
    try {
      preview = JSON.stringify(sanitizeForJson(JSON.parse(entry.raw)), null, 2);
    } catch {
      preview = entry.raw;
    }
    setRawRows([{ key: entry.key, preview, sizeApprox: entry.size }]);
  }

  const allLocalCards = useMemo(() => {
    return datasets.flatMap((ds) =>
      (Array.isArray(ds.items) ? ds.items : []).map((item) => ({
        datasetName: ds.name,
        item,
      })),
    );
  }, [datasets]);

  const localFavoriteCount = useMemo(
    () => allLocalCards.filter((row) => !!row.item.favorited).length,
    [allLocalCards],
  );
  const totalBlobBytes = useMemo(() => blobs.reduce((sum, entry) => sum + entry.size, 0), [blobs]);
  const activeMirror = useMemo(
    () => blobs.find((entry) => entry.kind === "Account copy" && entry.mirrorSummary?.active),
    [blobs],
  );
  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) map.set(folder.id, folder.name);
    return map;
  }, [folders]);

  const q = search.trim().toLowerCase();

  const filteredCards = useMemo(() => {
    if (!q) return allLocalCards;
    return allLocalCards.filter(
      ({ datasetName, item }) =>
        (item.name || "").toLowerCase().includes(q) ||
        datasetName.toLowerCase().includes(q) ||
        (item.prompt || "").toLowerCase().includes(q),
    );
  }, [allLocalCards, q]);

  const filteredBlobs = useMemo(() => {
    if (!q) return blobs;
    return blobs.filter(
      (entry) =>
        entry.key.toLowerCase().includes(q) ||
        entry.kind.toLowerCase().includes(q) ||
        entry.mimeType.toLowerCase().includes(q),
    );
  }, [blobs, q]);

  const filteredPresets = useMemo(() => {
    if (!q) return presets;
    return presets.filter((preset) => {
      const folderName = preset.folderId ? folderNameById.get(preset.folderId) ?? "" : "";
      return (
        preset.title.toLowerCase().includes(q) ||
        preset.prompt.toLowerCase().includes(q) ||
        folderName.toLowerCase().includes(q)
      );
    });
  }, [presets, folderNameById, q]);

  const filteredRawRows = useMemo(() => {
    if (!q) return rawRows;
    return rawRows.filter(
      (row) => row.key.toLowerCase().includes(q) || row.preview.toLowerCase().includes(q),
    );
  }, [rawRows, q]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-viewer-title"
      className="fixed inset-0 z-50 flex flex-col bg-[#1c1c1e] text-[#f5f5f7]"
    >
      {/* Top Bar */}
      <header className="shrink-0 border-b border-white/[0.08] bg-[#1c1c1e]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to library"
              className="-ml-2 inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[#409cff] transition-colors hover:bg-white/[0.06] whitespace-nowrap"
            >
              <ChevronLeft className="size-4" />
              <span>Back</span>
            </button>
            <h1
              id="storage-viewer-title"
              className="truncate text-[17px] font-semibold tracking-tight text-[#f5f5f7]"
            >
              Local Storage
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-xs font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.08] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain [touch-action:pan-y]">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 pb-16 sm:px-8 sm:py-8">
          {/* Quiet unboxed summary line */}
          <p className="text-sm leading-relaxed text-[#a1a1a6] tabular-nums">
            {loading ? (
              "Reading browser storage…"
            ) : (
              <>
                <span className="text-[#f5f5f7]">{allLocalCards.length} cards</span>
                <span className="mx-2 text-[#5c5c63]">·</span>
                <span>{localFavoriteCount} favorites</span>
                <span className="mx-2 text-[#5c5c63]">·</span>
                <span>{presets.length} presets</span>
                <span className="mx-2 text-[#5c5c63]">·</span>
                <span>{formatBytes(totalBlobBytes)} media</span>
                {activeMirror?.mirrorSummary ? (
                  <>
                    <span className="mx-2 text-[#5c5c63]">·</span>
                    <span className="text-[#70e68f]">
                      Account copy saved ({activeMirror.mirrorSummary.cards} cards)
                    </span>
                  </>
                ) : null}
              </>
            )}
          </p>

          {/* Flat tabs + inline search */}
          <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:border-b sm:border-white/[0.1]">
            <nav
              aria-label="Storage sections"
              className="flex gap-6 overflow-x-auto border-b border-white/[0.1] sm:border-b-0"
              role="tablist"
            >
              {(
                [
                  { id: "cards", label: `Cards (${allLocalCards.length})` },
                  { id: "media", label: `Media (${blobs.length})` },
                  { id: "presets", label: `Presets (${presets.length})` },
                  { id: "raw", label: "Raw DB" },
                ] as const
              ).map(({ id, label }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(id);
                      setExpandedKey(null);
                      setRawTarget(null);
                    }}
                    className={`shrink-0 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap sm:-mb-px ${
                      active
                        ? "border-[#0a84ff] text-[#f5f5f7]"
                        : "border-transparent text-[#8e8e93] hover:text-[#e5e5ea]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </nav>

            <label className="relative flex w-full items-center sm:mb-2 sm:w-64">
              <Search className="pointer-events-none absolute left-3 size-4 text-[#8e8e93]" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search…"
                className="h-9 w-full rounded-lg border border-white/[0.1] bg-white/[0.04] pr-3 pl-9 text-sm text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none"
              />
            </label>
          </div>

          {/* Content */}
          <div className="mt-2">
            {loading ? (
              <div className="py-16 text-center text-sm text-[#8e8e93]">Loading local storage…</div>
            ) : tab === "cards" ? (
              filteredCards.length === 0 ? (
                <p className="py-16 text-center text-sm text-[#8e8e93]">
                  {allLocalCards.length === 0
                    ? "No cards are saved in local browser storage yet."
                    : "No cards match your search."}
                </p>
              ) : (
                <div className="divide-y divide-white/[0.08]">
                  {filteredCards.map(({ datasetName, item }) => {
                    const rowKey = `card:${item.id}`;
                    const isOpen = expandedKey === rowKey;
                    const json = JSON.stringify(sanitizeForJson(item), null, 2);
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                          className="flex min-h-[52px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            {isOpen ? (
                              <ChevronDown className="size-4 shrink-0 text-[#8e8e93]" />
                            ) : (
                              <ChevronRight className="size-4 shrink-0 text-[#8e8e93]" />
                            )}
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 truncate text-sm font-medium text-[#f5f5f7]">
                                {item.favorited ? (
                                  <Star className="size-3.5 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                                ) : null}
                                <span className="truncate">{item.name || "Untitled card"}</span>
                              </p>
                              <p className="mt-0.5 truncate text-xs text-[#8e8e93]">
                                {datasetName}
                                <span className="mx-1.5">·</span>
                                <span className="tabular-nums">{item.images?.length ?? 0} media</span>
                                {item.fromPreset ? (
                                  <>
                                    <span className="mx-1.5">·</span>
                                    <span>From preset</span>
                                  </>
                                ) : null}
                              </p>
                            </div>
                          </div>
                        </button>
                        {isOpen ? (
                          <div className="space-y-3 pb-5 pl-7">
                            {item.prompt ? (
                              <div>
                                <p className="text-xs text-[#8e8e93]">Prompt</p>
                                <p className="mt-1 max-w-3xl whitespace-pre-wrap text-sm leading-relaxed text-[#e5e5ea]">
                                  {item.prompt}
                                </p>
                              </div>
                            ) : null}
                            <div className="flex justify-end">
                              <CopyButton text={json} />
                            </div>
                            <pre className="max-h-72 overflow-auto rounded-lg bg-[#141416] p-4 font-mono text-xs leading-relaxed text-[#d1d1d6]">
                              {json}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )
            ) : tab === "media" ? (
              filteredBlobs.length === 0 ? (
                <p className="py-16 text-center text-sm text-[#8e8e93]">
                  {blobs.length === 0
                    ? "No media blobs are stored in IndexedDB yet."
                    : "No media entries match your search."}
                </p>
              ) : (
                <div className="divide-y divide-white/[0.08]">
                  {filteredBlobs.map((entry) => {
                    const rowKey = `blob:${entry.key}`;
                    const isOpen = expandedKey === rowKey;
                    return (
                      <div key={entry.key}>
                        <button
                          type="button"
                          onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                          className="flex min-h-[52px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            {isOpen ? (
                              <ChevronDown className="size-4 shrink-0 text-[#8e8e93]" />
                            ) : (
                              <ChevronRight className="size-4 shrink-0 text-[#8e8e93]" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-medium text-[#f5f5f7]">
                                {entry.key}
                              </p>
                              <p className="mt-0.5 truncate text-xs text-[#8e8e93]">
                                <span
                                  className={
                                    entry.kind === "Account copy" ? "text-[#70e68f]" : undefined
                                  }
                                >
                                  {entry.kind}
                                </span>
                                <span className="mx-1.5">·</span>
                                <span>{entry.mimeType}</span>
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 text-xs text-[#a1a1a6] tabular-nums">
                            {formatBytes(entry.size)}
                          </span>
                        </button>
                        {isOpen ? (
                          <div className="pb-5 pl-7">
                            {entry.mirrorSummary ? (
                              <div className="space-y-3 text-sm text-[#e5e5ea]">
                                <p className="text-xs text-[#a1a1a6] tabular-nums">
                                  {entry.mirrorSummary.active ? "Active" : "Cleared"}
                                  <span className="mx-1.5">·</span>
                                  {entry.mirrorSummary.cards} cards
                                  <span className="mx-1.5">·</span>
                                  <span className="text-[#f5c542]">
                                    {entry.mirrorSummary.favorites} favorites
                                  </span>
                                  <span className="mx-1.5">·</span>
                                  {entry.mirrorSummary.presets} presets
                                  <span className="mx-1.5">·</span>
                                  {entry.mirrorSummary.folders} folders
                                </p>
                                <p className="text-xs text-[#8e8e93]">
                                  Saved {formatDateTime(entry.mirrorSummary.savedAt)}
                                  <span className="mx-1.5">·</span>
                                  Last sync {formatDateTime(entry.mirrorSummary.lastSyncedAt)}
                                </p>
                                {entry.mirrorSummary.favoriteTitles.length > 0 ? (
                                  <div className="pt-1">
                                    <p className="text-xs text-[#8e8e93]">Favorited cards</p>
                                    <ul className="mt-1.5 space-y-1 text-sm text-[#e5e5ea]">
                                      {entry.mirrorSummary.favoriteTitles.slice(0, 30).map((title, idx) => (
                                        <li key={`${title}-${idx}`} className="flex items-center gap-2">
                                          <Star className="size-3.5 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                                          <span className="truncate">{title}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                ) : null}
                              </div>
                            ) : (
                              <BlobPreview blob={entry.blob} />
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )
            ) : tab === "presets" ? (
              filteredPresets.length === 0 ? (
                <p className="py-16 text-center text-sm text-[#8e8e93]">
                  {presets.length === 0
                    ? "No presets are stored in IndexedDB yet."
                    : "No presets match your search."}
                </p>
              ) : (
                <div className="divide-y divide-white/[0.08]">
                  {filteredPresets.map((preset) => {
                    const rowKey = `preset:${preset.id}`;
                    const isOpen = expandedKey === rowKey;
                    const folderName = preset.folderId ? folderNameById.get(preset.folderId) : undefined;
                    const json = JSON.stringify(sanitizeForJson(preset), null, 2);
                    return (
                      <div key={preset.id}>
                        <button
                          type="button"
                          onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                          className="flex min-h-[52px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            {isOpen ? (
                              <ChevronDown className="size-4 shrink-0 text-[#8e8e93]" />
                            ) : (
                              <ChevronRight className="size-4 shrink-0 text-[#8e8e93]" />
                            )}
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 truncate text-sm font-medium text-[#f5f5f7]">
                                {preset.starred ? (
                                  <Star className="size-3.5 shrink-0 fill-[#f5c542] text-[#f5c542]" />
                                ) : null}
                                <span className="truncate">{preset.title}</span>
                              </p>
                              <p className="mt-0.5 truncate text-xs text-[#8e8e93]">
                                {folderName || "Unfiled"}
                                <span className="mx-1.5">·</span>
                                <span>{formatDateTime(preset.createdAt)}</span>
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 text-xs text-[#a1a1a6] tabular-nums">
                            {preset.thumbnail
                              ? formatBytes(preset.thumbnail.size || preset.thumbnail.dataUrl.length)
                              : "Text"}
                          </span>
                        </button>
                        {isOpen ? (
                          <div className="space-y-3 pb-5 pl-7">
                            {preset.prompt ? (
                              <p className="max-w-3xl whitespace-pre-wrap text-sm leading-relaxed text-[#e5e5ea]">
                                {preset.prompt}
                              </p>
                            ) : null}
                            <div className="flex justify-end">
                              <CopyButton text={json} />
                            </div>
                            <pre className="max-h-72 overflow-auto rounded-lg bg-[#141416] p-4 font-mono text-xs leading-relaxed text-[#d1d1d6]">
                              {json}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )
            ) : rawTarget ? (
              <div className="pt-4">
                <div className="mb-4 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      setRawTarget(null);
                      setRawRows([]);
                      setExpandedKey(null);
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[#409cff] transition-colors hover:bg-white/[0.06]"
                  >
                    <ChevronLeft className="size-4" />
                    <span>All stores</span>
                  </button>
                  <span className="truncate font-mono text-xs text-[#98989f]">
                    {rawTarget.type === "idb"
                      ? `${rawTarget.dbName} / ${rawTarget.storeName}`
                      : `localStorage / ${rawTarget.key}`}
                  </span>
                </div>

                {loadingRaw ? (
                  <p className="py-12 text-center text-sm text-[#8e8e93]">Reading records…</p>
                ) : filteredRawRows.length === 0 ? (
                  <p className="py-12 text-center text-sm text-[#8e8e93]">No records found.</p>
                ) : (
                  <div className="divide-y divide-white/[0.08]">
                    {filteredRawRows.map((row) => {
                      const rowKey = `raw:${row.key}`;
                      const isOpen = expandedKey === rowKey;
                      return (
                        <div key={row.key}>
                          <button
                            type="button"
                            onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                            className="flex min-h-[48px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              {isOpen ? (
                                <ChevronDown className="size-4 shrink-0 text-[#8e8e93]" />
                              ) : (
                                <ChevronRight className="size-4 shrink-0 text-[#8e8e93]" />
                              )}
                              <span className="truncate font-mono text-xs text-[#f5f5f7]">
                                {row.key}
                              </span>
                            </div>
                            <span className="shrink-0 text-xs text-[#a1a1a6] tabular-nums">
                              {formatBytes(row.sizeApprox)}
                            </span>
                          </button>
                          {isOpen ? (
                            <div className="space-y-2 pb-5 pl-7">
                              <div className="flex justify-end">
                                <CopyButton text={row.preview} />
                              </div>
                              <pre className="max-h-96 overflow-auto rounded-lg bg-[#141416] p-4 font-mono text-xs leading-relaxed text-[#d1d1d6]">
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
              <div className="space-y-10 pt-6">
                {!databasesApiSupported ? (
                  <p className="text-xs text-[#a1a1a6]">
                    Your browser only allows reading the main Prompt Vault database here.
                  </p>
                ) : null}

                {/* IndexedDB Databases */}
                <section>
                  <h2 className="mb-2 text-xs font-semibold text-[#8e8e93]">IndexedDB</h2>
                  {dbSummaries.length === 0 ? (
                    <p className="py-6 text-sm text-[#8e8e93]">No IndexedDB databases found.</p>
                  ) : (
                    <div className="space-y-6">
                      {dbSummaries.map((db) => (
                        <div key={db.name}>
                          <p className="mb-1 flex items-center justify-between gap-4 font-mono text-xs text-[#d1d1d6]">
                            <span className="truncate">{db.name}</span>
                            <span className="shrink-0 text-[#8e8e93]">v{db.version}</span>
                          </p>
                          <div className="divide-y divide-white/[0.08] border-t border-white/[0.08]">
                            {db.stores.length === 0 ? (
                              <p className="py-3 text-sm text-[#8e8e93]">No object stores</p>
                            ) : (
                              db.stores.map((store) => (
                                <button
                                  key={store.name}
                                  type="button"
                                  onClick={() => void openIdbStore(db.name, store.name)}
                                  className="flex min-h-[48px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-mono text-sm text-[#f5f5f7]">
                                      {store.name}
                                    </p>
                                    <p className="mt-0.5 text-xs text-[#8e8e93]">
                                      Key: {store.keyPath}
                                    </p>
                                  </div>
                                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[#409cff] tabular-nums">
                                    <span>
                                      {store.count} row{store.count === 1 ? "" : "s"}
                                    </span>
                                    <ChevronRight className="size-4" />
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* localStorage Keys */}
                <section>
                  <h2 className="mb-2 text-xs font-semibold text-[#8e8e93]">localStorage</h2>
                  {localEntries.length === 0 ? (
                    <p className="py-6 text-sm text-[#8e8e93]">No localStorage keys saved.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.08] border-t border-white/[0.08]">
                      {localEntries.map((entry) => (
                        <button
                          key={entry.key}
                          type="button"
                          onClick={() => openLocalStorageKey(entry)}
                          className="flex min-h-[48px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-white/[0.025]"
                        >
                          <span className="min-w-0 truncate font-mono text-sm text-[#f5f5f7]">
                            {entry.key}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[#409cff] tabular-nums">
                            <span>{formatBytes(entry.size)}</span>
                            <ChevronRight className="size-4" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>,
    document.body,
  );
}
