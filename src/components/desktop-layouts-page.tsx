import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Monitor, Pin } from "lucide-react";
import {
  DESKTOP_LAYOUTS,
  getDesktopLayoutDefinition,
  setDesktopLayout,
  useDesktopLayoutState,
  useIsDesktop,
  type DesktopLayoutDefinition,
  type DesktopLayoutId,
} from "@/lib/vault/desktop-layout";
import { allCards, useVault, visibleVaultCards } from "@/lib/vault/store";
import { LIBRARY_FOLDERS_KEY } from "@/lib/vault/types";

function readFolderCountSafe(): number {
  try {
    const raw = window.localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function MiniCardGrid({
  cols = 4,
  rows = 2,
  accent = false,
}: {
  cols?: 2 | 3 | 4;
  rows?: 1 | 2;
  accent?: boolean;
}) {
  const count = cols * rows;
  const gridClass =
    cols === 4
      ? "grid-cols-4"
      : cols === 3
        ? "grid-cols-3"
        : "grid-cols-2";

  return (
    <div className={`grid ${gridClass} gap-1.5`}>
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className={`flex flex-col gap-1 rounded-[5px] border p-1 ${
            index === 0 && accent
              ? "border-[#0a84ff]/55 bg-[#0a84ff]/12"
              : "border-white/[0.08] bg-[#232327]"
          }`}
        >
          <div
            className={`aspect-[4/3] w-full rounded-[3px] ${
              index % 3 === 0
                ? "bg-[linear-gradient(145deg,#3e4c63,#1f2633)]"
                : index % 3 === 1
                  ? "bg-[linear-gradient(145deg,#5a3d34,#261c1a)]"
                  : "bg-[linear-gradient(145deg,#2f4a41,#182421)]"
            }`}
          />
          <div className="h-1 w-3/4 rounded-full bg-white/25" />
        </div>
      ))}
    </div>
  );
}

function DesktopLayoutWireframe({
  layoutId,
  active,
}: {
  layoutId: DesktopLayoutId;
  active: boolean;
}) {
  const frameClass =
    "relative flex aspect-[16/10] w-full flex-col overflow-hidden rounded-xl border border-white/[0.1] bg-[#141417] shadow-[0_10px_24px_-14px_rgba(0,0,0,0.85)]";

  if (layoutId === "sidebar") {
    return (
      <div className={frameClass} aria-hidden="true">
        <div className="flex min-h-0 flex-1">
          {/* Persistent left sidebar */}
          <div className="flex w-[26%] shrink-0 flex-col justify-between border-r border-white/[0.09] bg-[#1b1b1f] p-2">
            <div className="space-y-1.5">
              <div className="h-1.5 w-3/4 rounded-full bg-white/65" />
              <div className="mt-2 space-y-1">
                <div className="h-3 rounded-[4px] bg-[#0a84ff]/28 ring-1 ring-inset ring-[#0a84ff]/50" />
                <div className="h-2.5 rounded-[4px] bg-white/[0.07]" />
                <div className="h-2.5 rounded-[4px] bg-white/[0.07]" />
                <div className="h-2.5 rounded-[4px] bg-white/[0.07]" />
              </div>
            </div>
            <div className="space-y-1 border-t border-white/[0.08] pt-1.5">
              <div className="h-2 rounded-[3px] bg-white/[0.07]" />
              <div className="h-2 w-4/5 rounded-[3px] bg-white/[0.06]" />
            </div>
          </div>

          {/* Right main canvas */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-6 shrink-0 items-center justify-between border-b border-white/[0.08] px-2.5">
              <div className="h-1.5 w-14 rounded-full bg-white/50" />
              <div className="flex items-center gap-1">
                <div className="h-2.5 w-6 rounded-[3px] bg-white/[0.1]" />
                <div className="h-2.5 w-8 rounded-[3px] bg-[#0a84ff]/65" />
              </div>
            </div>
            <div className="flex-1 overflow-hidden p-2.5">
              <MiniCardGrid cols={3} rows={2} accent={active} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (layoutId === "topbar") {
    return (
      <div className={frameClass} aria-hidden="true">
        {/* Top horizontal command bar */}
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-white/[0.1] bg-[#1b1b1f] px-3">
          <div className="h-1.5 w-12 rounded-full bg-white/70" />
          <div className="flex items-center gap-2.5">
            <div className="h-1.5 w-7 rounded-full bg-[#0a84ff]" />
            <div className="h-1.5 w-7 rounded-full bg-white/25" />
            <div className="h-1.5 w-7 rounded-full bg-white/25" />
            <div className="h-1.5 w-7 rounded-full bg-white/25" />
          </div>
          <div className="h-3 w-8 rounded-[4px] border border-white/[0.14] bg-white/[0.08]" />
        </div>
        {/* Centered spacious gallery */}
        <div className="mx-auto flex w-[88%] flex-1 flex-col justify-center p-2.5">
          <MiniCardGrid cols={4} rows={2} accent={active} />
        </div>
      </div>
    );
  }

  if (layoutId === "split") {
    return (
      <div className={frameClass} aria-hidden="true">
        <div className="flex min-h-0 flex-1">
          {/* Slim icon rail */}
          <div className="flex w-[10%] shrink-0 flex-col items-center gap-1.5 border-r border-white/[0.09] bg-[#1b1b1f] py-2">
            <div className="size-3 rounded-[4px] bg-[#0a84ff]/70" />
            <div className="size-2.5 rounded-[3px] bg-white/20" />
            <div className="size-2.5 rounded-[3px] bg-white/20" />
            <div className="size-2.5 rounded-[3px] bg-white/20" />
            <div className="mt-auto size-2.5 rounded-[3px] bg-white/15" />
          </div>
          {/* Center grid */}
          <div className="flex min-w-0 flex-1 flex-col p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="h-1.5 w-12 rounded-full bg-white/50" />
              <div className="h-2 w-8 rounded-[3px] bg-white/[0.09]" />
            </div>
            <MiniCardGrid cols={2} rows={2} accent={true} />
          </div>
          {/* Right live inspector pane */}
          <div className="flex w-[33%] shrink-0 flex-col border-l border-white/[0.09] bg-[#19191d] p-2">
            <div className="aspect-[4/3] w-full rounded-[5px] bg-[linear-gradient(145deg,#3e4c63,#1f2633)] ring-1 ring-white/10" />
            <div className="mt-2 h-1.5 w-4/5 rounded-full bg-white/65" />
            <div className="mt-1.5 space-y-1">
              <div className="h-1 w-full rounded-full bg-white/20" />
              <div className="h-1 w-5/6 rounded-full bg-white/20" />
              <div className="h-1 w-3/5 rounded-full bg-white/15" />
            </div>
            <div className="mt-auto flex gap-1 pt-2">
              <div className="h-3 flex-1 rounded-[4px] bg-[#0a84ff]/70" />
              <div className="size-3 rounded-[4px] bg-white/[0.12]" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (layoutId === "rail") {
    return (
      <div className={frameClass} aria-hidden="true">
        <div className="flex-1 overflow-hidden p-2.5 pb-6">
          <MiniCardGrid cols={4} rows={2} accent={active} />
        </div>
        {/* Floating capsule dock */}
        <div className="absolute bottom-2 left-1/2 flex h-5 -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.18] bg-[#242429]/95 px-2.5 shadow-[0_6px_16px_rgba(0,0,0,0.75)] backdrop-blur-md">
          <div className="h-1.5 w-5 rounded-full bg-[#0a84ff]" />
          <div className="h-1.5 w-4 rounded-full bg-white/35" />
          <div className="h-1.5 w-4 rounded-full bg-white/35" />
          <div className="h-1.5 w-4 rounded-full bg-white/35" />
          <span className="h-2.5 w-px bg-white/15" />
          <div className="size-2 rounded-full bg-white/50" />
        </div>
      </div>
    );
  }

  // Default: Bottom Dock
  return (
    <div className={frameClass} aria-hidden="true">
      <div className="flex-1 overflow-hidden p-2.5 pb-2">
        <MiniCardGrid cols={4} rows={2} accent={active} />
      </div>
      <div className="px-2.5 pb-1">
        <div className="h-1 w-10 rounded-full bg-white/30" />
      </div>
      {/* Permanent 3-segment bottom dock */}
      <div className="grid h-6 shrink-0 grid-cols-3 divide-x divide-white/[0.1] border-t border-white/[0.12] bg-[#1d1d21]">
        <div className="grid place-items-center">
          <div className="size-1.5 rounded-full bg-white/30" />
        </div>
        <div className="grid place-items-center">
          <div className="h-1 w-4 rounded-full bg-white/65" />
        </div>
        <div className="grid place-items-center">
          <div className="size-1.5 rounded-full bg-white/30" />
        </div>
      </div>
    </div>
  );
}

export function DesktopLayoutsPage({ onClose }: { onClose: () => void }) {
  const activeLayout = useDesktopLayoutState();
  const isDesktop = useIsDesktop();
  const datasets = useVault((s) => s.datasets);
  const toast = useVault((s) => s.toast);
  const [folderCount, setFolderCount] = useState(0);
  const scrollRef = useRef<HTMLElement>(null);

  const totalCards = useMemo(() => allCards(datasets).length, [datasets]);
  const favoriteCards = useMemo(() => visibleVaultCards(datasets, true).length, [datasets]);
  const activeDef = getDesktopLayoutDefinition(activeLayout);
  const otherLayouts = useMemo(
    () => DESKTOP_LAYOUTS.filter((layout) => layout.id !== activeLayout),
    [activeLayout],
  );

  useEffect(() => {
    setFolderCount(readFolderCountSafe());
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function handleSelectLayout(layout: DesktopLayoutDefinition) {
    const isChanging = layout.id !== activeLayout;
    setDesktopLayout(layout.id);
    if (isChanging) {
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    toast(
      isDesktop
        ? `Desktop layout switched to "${layout.name}".`
        : `Saved "${layout.name}" for desktop. Mobile stays on Bottom Dock.`,
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Desktop Layouts"
      className="fixed inset-0 z-50 flex flex-col bg-[#111113] text-[#f5f5f7]"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.1] bg-[#161619]/95 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#242428] px-3 text-[13px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-[#2e2e33]"
          >
            <ArrowLeft className="size-4 shrink-0" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.025em] text-white sm:text-[20px]">
              Desktop Layouts
            </h1>
            <p className="truncate text-[12px] text-[#98989f]">
              {activeDef.name} · {DESKTOP_LAYOUTS.length} layouts · Desktop only
            </p>
          </div>
        </div>

        <div className="hidden items-center gap-2 text-[12px] tabular-nums text-[#8e8e93] sm:flex">
          <Monitor className="size-3.5 shrink-0 text-[#409cff]" />
          <span>{totalCards} cards</span>
          <span aria-hidden="true">·</span>
          <span>{favoriteCards} favorites</span>
          <span aria-hidden="true">·</span>
          <span>{folderCount} folders</span>
        </div>
      </header>

      <main
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-12 sm:px-6 lg:px-8"
      >
        <div className="mx-auto max-w-5xl">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <p className="max-w-2xl text-[14px] leading-relaxed text-[#b4b4bc]">
              Choose how your workspace is arranged on desktop screens (1024px and wider). Changing desktop layouts never changes the mobile layout—phones always stay on Bottom Dock.
            </p>
          </div>

          {!isDesktop ? (
            <div className="mb-6 rounded-xl border border-[#0a84ff]/30 bg-[#0a84ff]/10 px-4 py-3 text-[13px] leading-relaxed text-[#c9e2ff]">
              You are currently viewing a smaller screen. Mobile stays locked to <strong>Bottom Dock</strong>, and any layout you pick here will apply automatically on desktop.
            </div>
          ) : null}

          {/* Pinned Active Desktop Layout */}
          <section aria-label="Pinned desktop layout" className="mb-7">
            <div className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
              <Pin className="size-3.5 shrink-0 fill-current" />
              <span>Pinned</span>
            </div>
            <article className="flex flex-col overflow-hidden rounded-2xl border border-[#0a84ff] bg-[#181c22] shadow-[0_0_0_1px_rgba(10,132,255,0.4),0_18px_36px_-18px_rgba(10,132,255,0.35)] md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <div className="w-full border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5 md:border-r md:border-b-0">
                <DesktopLayoutWireframe layoutId={activeDef.id} active={true} />
              </div>

              <div className="flex min-w-0 flex-col justify-between p-4 sm:p-5">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-white">
                        {activeDef.name}
                      </h2>
                      <p className="mt-0.5 text-[12px] text-[#98a6ba]">
                        {activeDef.tagline} · {activeDef.structureNote}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold whitespace-nowrap text-[#409cff]">
                      <Pin className="size-3.5 shrink-0 fill-current" />
                      <span>Active</span>
                    </span>
                  </div>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-[#c3cbd8]">
                    {activeDef.description}
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-white/[0.08] pt-3.5 text-[12px] text-[#9fb2cb]">
                  {activeDef.highlights.map((item, idx) => (
                    <span key={item} className="inline-flex items-center gap-2">
                      {idx > 0 ? <span aria-hidden="true" className="text-white/25">·</span> : null}
                      <span>{item}</span>
                    </span>
                  ))}
                </div>
              </div>
            </article>
          </section>

          {/* Other Desktop Layouts */}
          <section aria-label="Other desktop layouts">
            <p className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#8e8e93]">
              Other layouts · {otherLayouts.length}
            </p>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:gap-6">
              {otherLayouts.map((layout) => (
                <article
                  key={layout.id}
                  className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#17171a] transition-all hover:border-white/[0.24] hover:bg-[#1c1c20]"
                >
                  <button
                    type="button"
                    aria-pressed={false}
                    onClick={() => handleSelectLayout(layout)}
                    className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff]"
                  >
                    <div className="w-full border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5">
                      <DesktopLayoutWireframe layoutId={layout.id} active={false} />
                    </div>
                    <div className="flex w-full flex-1 flex-col justify-between p-4 sm:p-5">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                              {layout.name}
                            </h2>
                            <p className="mt-0.5 text-[12px] text-[#8e8e93]">
                              {layout.tagline} · {layout.structureNote}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center text-[12px] font-semibold whitespace-nowrap text-[#787880] group-hover:text-[#c7c7cc]">
                            Apply
                          </span>
                        </div>
                        <p className="mt-2.5 text-[13px] leading-relaxed text-[#b4b4bc]">
                          {layout.description}
                        </p>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-white/[0.07] pt-3 text-[11.5px] text-[#8e8e93]">
                        {layout.highlights.map((item, idx) => (
                          <span key={item} className="inline-flex items-center gap-2">
                            {idx > 0 ? <span aria-hidden="true" className="text-white/20">·</span> : null}
                            <span>{item}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>,
    document.body,
  );
}
