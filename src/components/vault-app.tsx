import { useEffect, useRef, useState, type ReactNode } from "react";
import { getBlob } from "@/lib/vault/db";
import { allCards, useVault } from "@/lib/vault/store";
import type { VaultItem } from "@/lib/vault/types";
import { Copy, Image as ImageIcon, ImagePlus, Menu, X } from "lucide-react";
import { PresetDetailView } from "./preset-detail-view";
import { PresetsWorkspace } from "./presets-workspace";

const APP_VERSION = "1.0.0";

export function VaultApp() {
  const boot = useVault((state) => state.boot);
  const ready = useVault((state) => state.ready);
  const notice = useVault((state) => state.notice);
  const screen = useVault((state) => state.screen);

  useEffect(() => {
    void boot();
  }, [boot]);

  if (!ready) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg text-muted">
        <p>Opening the vault…</p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-fg">
      {screen.name === "card" ? <CardDetail id={screen.id} /> : null}
      {screen.name === "preset" ? <PresetDetailView id={screen.id} /> : null}
      {screen.name === "vault" || screen.name === "presets" ? <Library /> : null}
      {notice ? (
        <p
          role="status"
          className={`fixed left-1/2 z-50 w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-2xl border border-line px-4 py-3 text-sm ${
            screen.name === "preset" || screen.name === "presets" ? "bottom-20 lg:bottom-5" : "bottom-5"
          } ${notice.error ? "bg-danger text-paper" : "bg-paper text-ink"}`}
        >
          {notice.text}
        </p>
      ) : null}
      <footer
        aria-label="Application version"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 flex justify-center px-4"
      >
        <span className="rounded-full border border-line bg-bg/90 px-2.5 py-1 text-[10px] font-medium tracking-wide text-muted backdrop-blur-sm">
          Prompt Vault v{APP_VERSION}
        </span>
      </footer>
    </div>
  );
}

function Library() {
  const screen = useVault((s) => s.screen);
  const setScreen = useVault((s) => s.setScreen);
  const folderId = useVault((s) => s.folderId);
  const setFolderId = useVault((s) => s.setFolderId);
  const [navOpen, setNavOpen] = useState(false);
  const mode = screen.name === "presets" ? "presets" : "vault";

  useEffect(() => {
    if (!navOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpen]);

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.08] bg-[#1c1c1e]/95 backdrop-blur-md">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <button
            type="button"
            aria-label={navOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={navOpen}
            aria-controls="main-navigation"
            onClick={() => setNavOpen((open) => !open)}
            className="grid size-10 shrink-0 place-items-center rounded-xl text-[#f5f5f7] transition-colors hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a84ff]"
          >
            {navOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
          </button>
          <h1 className="font-display truncate text-xl leading-none">Prompt Vault</h1>
        </div>
      </header>

      {navOpen ? (
        <div className="fixed inset-0 z-30 bg-black/45" onClick={() => setNavOpen(false)}>
          <nav
            id="main-navigation"
            aria-label="Main navigation"
            onClick={(event) => event.stopPropagation()}
            className="fixed top-14 left-0 z-40 w-[min(20rem,88vw)] rounded-b-2xl border border-white/[0.1] bg-[#242426] p-2 shadow-2xl"
          >
            <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8e8e93]">Workspace</p>
            <button
              type="button"
              aria-current={mode === "vault" ? "page" : undefined}
              onClick={() => {
                setScreen({ name: "vault" });
                setNavOpen(false);
              }}
              className={`flex h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors hover:bg-white/[0.06] ${
                mode === "vault" ? "bg-white/[0.08] text-[#f5f5f7]" : "text-[#c7c7cc]"
              }`}
            >
              Library
              {mode === "vault" ? <span className="text-xs text-[#0a84ff]">Current</span> : null}
            </button>
            <button
              type="button"
              aria-current={mode === "presets" ? "page" : undefined}
              onClick={() => {
                setScreen({ name: "presets" });
                setNavOpen(false);
              }}
              className={`flex h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors hover:bg-white/[0.06] ${
                mode === "presets" ? "bg-white/[0.08] text-[#f5f5f7]" : "text-[#c7c7cc]"
              }`}
            >
              Presets
              {mode === "presets" ? <span className="text-xs text-[#0a84ff]">Current</span> : null}
            </button>
          </nav>
        </div>
      ) : null}

      <div
        className={`flex min-h-screen w-full flex-col ${
          mode === "presets"
            ? "px-3 pt-16 pb-0 lg:px-7 lg:pb-6"
            : "px-5 pt-16 pb-28 sm:px-7"
        }`}
      >
        {mode === "vault" ? <VaultGrid /> : <PresetsWorkspace folderId={folderId} setFolderId={setFolderId} />}
        {mode === "vault" ? <VaultDock /> : null}
      </div>
    </>
  );
}

function VaultGrid() {
  const datasets = useVault((s) => s.datasets);
  const grid = useVault((s) => !!s.layouts.library);
  const selectMode = useVault((s) => s.selectMode);
  const selected = useVault((s) => s.selected);
  const toggleSelected = useVault((s) => s.toggleSelected);
  const setScreen = useVault((s) => s.setScreen);
  const [creating, setCreating] = useState(false);
  const cards = allCards(datasets);

  return (
    <section className={`mt-2${grid ? " board is-grid" : ""}`}>
      <button type="button" onClick={() => setCreating(true)} className="row">
        <ImagePlus className="size-5 text-muted" />
        <span>
          <strong>New card</strong>
          <p>Add a prompt and an optional image.</p>
        </span>
      </button>
      {cards.map((item, index) => (
        <button
          key={item.id}
          type="button"
          onClick={() => (selectMode ? toggleSelected(item.id) : setScreen({ name: "card", id: item.id }))}
          className={`row ${selected.includes(item.id) ? "bg-surface" : ""}`}
        >
          <Thumb item={item} index={index + 1} />
        </button>
      ))}
      {!cards.length ? <p className="py-10 text-sm text-muted">No cards yet.</p> : null}
      {creating ? <CreateCard onClose={() => setCreating(false)} /> : null}
    </section>
  );
}

function Thumb({ item, index }: { item: VaultItem; index: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const key = item.images[0]?.cacheKey;
  useEffect(() => {
    if (!key) return;
    let alive = true;
    let objectUrl = "";
    void getBlob(key).then((blob) => {
      if (!blob || !alive) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [key]);
  return (
    <>
      <span className="thumb">
        {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <span className="preset-image-placeholder"><ImageIcon aria-hidden="true" /></span>}
      </span>
      <span className="min-w-0 text-left">
        <span className="text-xs tabular-nums text-muted">{String(index).padStart(2, "0")}</span>
        <strong className="mt-1 block">{item.name || "Untitled"}</strong>
        <p>{item.prompt || "No prompt yet"}</p>
      </span>
    </>
  );
}

function VaultDock() {
  const toggleSelect = useVault((s) => s.toggleSelect);
  const selectMode = useVault((s) => s.selectMode);
  const selected = useVault((s) => s.selected);
  const deleteCards = useVault((s) => s.deleteCards);
  const clearLibrary = useVault((s) => s.clearLibrary);
  const toggleGrid = useVault((s) => s.toggleLayout);
  const grid = useVault((s) => !!s.layouts.library);
  const [importing, setImporting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [menu, setMenu] = useState(false);
  const closeMenu = () => setMenu(false);

  return (
    <footer className="dock">
      <DockShell
        open={menu}
        onClose={closeMenu}
        menu={
          <>
            <p className="menu-label">Library</p>
            <button type="button" className="menu-item" onClick={() => { closeMenu(); setImporting(true); }}>Import</button>
            <button type="button" className="menu-item danger" onClick={() => { closeMenu(); setConfirmClear(true); }}>Clear library</button>
            <p className="menu-label">Choose</p>
            <button type="button" className={`menu-item${selectMode ? " on" : ""}`} onClick={toggleSelect}>{selectMode ? "Cancel select" : "Select"}</button>
            {selectMode ? (
              <button
                type="button"
                className="menu-item danger"
                onClick={() => {
                  closeMenu();
                  if (selected.length && confirm(`Delete ${selected.length} selected card${selected.length === 1 ? "" : "s"}?`)) void deleteCards(selected);
                }}
              >
                Delete {selected.length || "selected"}
              </button>
            ) : null}
            <p className="menu-label">View</p>
            <button type="button" className={`menu-item${grid ? " on" : ""}`} onClick={() => toggleGrid("library")}>Grid view</button>
          </>
        }
        bar={
          <button type="button" className={`btn${menu ? " btn-on" : ""}`} aria-expanded={menu} onClick={() => setMenu((open) => !open)}>
            Options
          </button>
        }
      />
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
      {confirmClear ? (
        <Confirm
          title="Clear the whole library?"
          body="Imported cards, handmade cards, and their images are removed from this browser. Created presets stay."
          confirmLabel="Clear library"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            void clearLibrary();
          }}
        />
      ) : null}
    </footer>
  );
}

function DockShell({ open, onClose, menu, bar }: { open: boolean; onClose: () => void; menu: ReactNode; bar: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (ref.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return (
    <div className="dock-anchor" ref={ref}>
      {open ? (
        <div className="menu-panel" role="menu">
          {menu}
        </div>
      ) : null}
      <div className="dock-bar">{bar}</div>
    </div>
  );
}

function DockButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="btn">
      {children}
    </button>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const importFile = useVault((s) => s.importFile);
  const toast = useVault((s) => s.toast);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ records: number; images: number } | null>(null);
  const [error, setError] = useState("");
  const [useImages, setUseImages] = useState(true);
  const [usePrompts, setUsePrompts] = useState(true);
  const [skip, setSkip] = useState(true);
  const [busy, setBusy] = useState(false);

  async function read(next: File) {
    setError("");
    setFile(next);
    try {
      const { validateDatasetFile } = await import("@/lib/vault/db");
      const records = validateDatasetFile(JSON.parse(await next.text()));
      setPreview({ records: records.length, images: records.reduce((sum, row) => sum + row.images.length, 0) });
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof Error ? reason.message : "Could not read that file.");
    }
  }

  return (
    <Modal title="Import dataset" onClose={onClose}>
      <p className="text-sm text-muted">JSON with an items array. Each item can include a prompt and data-URL images.</p>
      <label className="mt-3 flex h-28 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">
        {file ? file.name : "Choose a .json file"}
        <input
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) void read(next);
          }}
        />
      </label>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      {preview ? (
        <div className="mt-3 space-y-2 text-sm">
          <p>
            {preview.records} records, {preview.images} images
          </p>
          <label className="flex gap-2">
            <input type="checkbox" checked={usePrompts} onChange={(event) => setUsePrompts(event.target.checked)} /> Prompts
          </label>
          <label className="flex gap-2">
            <input type="checkbox" checked={useImages} onChange={(event) => setUseImages(event.target.checked)} /> Images
          </label>
          <label className="flex gap-2">
            <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} /> Skip duplicate prompts
          </label>
        </div>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="h-11 rounded-full px-4 text-sm" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={!file || !preview || busy}
          className="h-11 rounded-full bg-accent px-4 text-sm text-ink disabled:opacity-40"
          onClick={() => {
            if (!file) return;
            setBusy(true);
            void importFile(file, { useImages, usePrompts, skipDuplicates: skip })
              .then(() => onClose())
              .catch((reason: unknown) => {
                const message = reason instanceof SyntaxError ? "That file is not valid JSON." : reason instanceof Error ? reason.message : "Import failed.";
                setError(message);
                toast(message, true);
              })
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
    </Modal>
  );
}

function CreateCard({ onClose }: { onClose: () => void }) {
  const addCard = useVault((s) => s.addCard);
  const toast = useVault((s) => s.toast);
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  return (
    <Modal title="New card" onClose={onClose}>
      <label className="flex cursor-pointer items-center justify-center rounded-xl bg-bg text-sm text-muted">
        {preview ? <img src={preview} alt="" className="block h-auto w-full" /> : <span className="flex h-36 items-center">Optional image</span>}
        <input
          hidden
          type="file"
          accept="image/*"
          onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            setPreview(next ? URL.createObjectURL(next) : "");
          }}
        />
      </label>
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        rows={6}
        placeholder="Prompt"
        className="mt-3 w-full rounded-xl bg-bg p-3 text-sm outline-none ring-1 ring-line"
      />
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="h-11 px-4 text-sm" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || (!prompt.trim() && !file)}
          className="h-11 rounded-full bg-accent px-4 text-sm text-ink disabled:opacity-40"
          onClick={() => {
            setBusy(true);
            void addCard(prompt, file)
              .then(onClose)
              .catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not create the card.", true))
              .finally(() => setBusy(false));
          }}
        >
          Create card
        </button>
      </div>
    </Modal>
  );
}

function CardDetail({ id }: { id: string }) {
  const datasets = useVault((s) => s.datasets);
  const goBack = useVault((s) => s.goBack);
  const updateCardPrompt = useVault((s) => s.updateCardPrompt);
  const deleteCards = useVault((s) => s.deleteCards);
  const convertCard = useVault((s) => s.convertCard);
  const toast = useVault((s) => s.toast);
  const item = allCards(datasets).find((entry) => entry.id === id);
  const [prompt, setPrompt] = useState(item?.prompt ?? "");
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setPrompt(item?.prompt ?? "");
  }, [item?.prompt, item?.id]);

  useEffect(() => {
    const key = item?.images[0]?.cacheKey;
    if (!key) return;
    let objectUrl = "";
    let alive = true;
    void getBlob(key).then((blob) => {
      if (!blob || !alive) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item?.images]);

  if (!item) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-8">
        <button type="button" className="text-sm text-accent" onClick={() => goBack()}>
          Back
        </button>
        <p className="mt-6">This card is no longer in the library.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-5xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <button type="button" className="text-sm text-accent" onClick={() => goBack()}>
          ← Library
        </button>
        <h1 className="mt-3 font-display text-3xl">{item.name}</h1>
        <div className="mt-4 overflow-hidden rounded-2xl bg-surface ring-1 ring-line">
          {url ? <img src={url} alt="" className="block h-auto w-full" /> : <p className="p-8 text-sm text-muted">No image on this card.</p>}
        </div>
      </div>
      <div className="flex flex-col">
        <div className="mb-3 flex flex-wrap gap-2">
          <DockButton
            onClick={() => {
              void navigator.clipboard.writeText(prompt).then(() => toast("Prompt copied."));
            }}
          >
            <Copy className="size-4" /> Copy
          </DockButton>
          <DockButton
            onClick={() => {
              void convertCard(id).catch((reason: unknown) => toast(reason instanceof Error ? reason.message : "Could not convert.", true));
            }}
          >
            Make preset
          </DockButton>
          <DockButton
            onClick={() => {
              if (confirm("Delete this card?")) void deleteCards([id]);
            }}
          >
            Delete
          </DockButton>
        </div>
        <textarea
          value={prompt}
          aria-label="Prompt"
          onChange={(event) => {
            setPrompt(event.target.value);
            updateCardPrompt(id, event.target.value);
          }}
          className="min-h-80 flex-1 rounded-2xl bg-surface p-4 text-sm leading-relaxed ring-1 ring-line outline-none"
        />
        <p className="mt-2 text-xs text-muted">Edits save as you type.</p>
      </div>
    </main>
  );
}





function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-end bg-ink/70 p-3 sm:place-items-center" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-3xl bg-surface p-5 text-fg ring-1 ring-line"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-2xl">{title}</h2>
          <button type="button" aria-label="Close" className="grid size-10 place-items-center text-xl" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

function Confirm({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p className="text-sm text-muted">{body}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="h-11 px-4 text-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="h-11 rounded-full bg-danger px-4 text-sm text-paper" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
