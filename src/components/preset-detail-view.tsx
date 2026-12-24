import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  Film,
  Folder as FolderIcon,
  FolderInput,
  ImagePlus,
  Layers,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  Tag,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { VideoFrameStudio } from "@/components/video-frame-studio";
import { blobToDataUrl, decodeDataUrl, downloadJson, fileToThumbnail, isVideoMime } from "@/lib/vault/db";
import { useFullscreenMediaCover, useMediaInView, usePageVisible, useVideoRelease } from "@/lib/vault/media-culling";
import { useVault } from "@/lib/vault/store";
import type { Folder, PresetTag } from "@/lib/vault/types";

function copyPromptText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => copyPromptTextFallback(text),
    );
  }
  return Promise.resolve(copyPromptTextFallback(text));
}

function copyPromptTextFallback(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function formatDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildFlattenedFolders(
  folders: Folder[],
  parentId: string | null = null,
  depth = 0,
  visited = new Set<string>(),
): Array<{ folder: Folder; depth: number }> {
  const children = folders
    .filter((f) => (f.parentId || null) === parentId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const result: Array<{ folder: Folder; depth: number }> = [];
  for (const child of children) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    result.push({ folder: child, depth });
    result.push(...buildFlattenedFolders(folders, child.id, depth + 1, visited));
  }
  return result;
}

export function PresetDetailView({ id }: { id: string }) {
  const preset = useVault((s) => s.presets.find((entry) => entry.id === id));
  const presets = useVault((s) => s.presets);
  const folders = useVault((s) => s.folders);
  const returnTo = useVault((s) => s.returnTo);
  const goBack = useVault((s) => s.goBack);
  const updatePreset = useVault((s) => s.updatePreset);
  const deletePreset = useVault((s) => s.deletePreset);
  const savePresetDraft = useVault((s) => s.savePresetDraft);
  const convertPreset = useVault((s) => s.convertPreset);
  const toast = useVault((s) => s.toast);

  const [prompt, setPrompt] = useState(preset?.prompt ?? "");
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [copied, setCopied] = useState(false);
  const [monoFont, setMonoFont] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [draggingMedia, setDraggingMedia] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [newTagInfo, setNewTagInfo] = useState("");
  const [frameStudio, setFrameStudio] = useState<{
    mode: "upload" | "existing";
    source: File | Blob;
    filename?: string;
  } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const mediaFrameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastMediaHeightRef = useRef<number>(220);

  const media = preset?.thumbnail;
  const poster = media?.posterDataUrl || (media?.type.startsWith("image/") ? media.dataUrl : "");
  const isVideo = isVideoMime(media?.type);
  const pageVisible = usePageVisible();
  useFullscreenMediaCover(lightboxOpen);
  const mediaInView = useMediaInView(mediaFrameRef, {
    enabled: Boolean(media || poster),
    allowOverFullscreen: lightboxOpen,
  });
  useVideoRelease(videoRef, mediaInView && isVideo && media ? media.dataUrl : null);
  useEffect(() => {
    if (!mediaInView) return;
    const el = mediaFrameRef.current;
    if (el && el.offsetHeight > 0) {
      lastMediaHeightRef.current = el.offsetHeight;
    }
  });

  useEffect(() => {
    setPrompt(preset?.prompt ?? "");
    setSaveState("saved");
  }, [preset?.id, preset?.prompt]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  // Auto-grow textarea on mobile so users scroll naturally without nested scroll traps
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (window.innerWidth < 1024) {
      el.style.height = "auto";
      el.style.height = `${Math.max(260, el.scrollHeight)}px`;
    } else {
      el.style.height = "";
    }
  }, [prompt, largeText, monoFont]);

  // Dismiss overflow menu on outside tap / Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current?.contains(event.target as Node)) return;
      setMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  const currentFolder = useMemo(
    () => (preset?.folderId ? folders.find((f) => f.id === preset.folderId) ?? null : null),
    [folders, preset?.folderId],
  );

  const backFolder =
    returnTo?.screen.name === "presets" && returnTo.folderId
      ? folders.find((folder) => folder.id === returnTo.folderId)
      : null;
  const backLabel =
    backFolder?.name ??
    (returnTo?.screen.name === "vault"
      ? "Library"
      : returnTo?.screen.name === "presets"
        ? "Presets"
        : "Back");

  const stats = useMemo(() => {
    const trimmed = prompt.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const lines = prompt ? prompt.split(/\r?\n/).length : 0;
    return { words, chars: prompt.length, lines };
  }, [prompt]);

  if (!preset) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-start justify-center px-5 py-12">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.12] bg-[#242426] px-3.5 text-sm font-medium text-[#f5f5f7] hover:bg-[#2c2c2e]"
        >
          <ArrowLeft className="size-4" />
          <span>Back</span>
        </button>
        <h1 className="mt-6 text-xl font-semibold text-[#f5f5f7]">Preset not found</h1>
        <p className="mt-1.5 text-sm text-[#98989f]">
          This preset may have been deleted or moved out of this browser vault.
        </p>
      </main>
    );
  }

  const activePreset = preset;

  function handlePromptChange(value: string) {
    setPrompt(value);
    setSaveState("saving");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void updatePreset(activePreset.id, { prompt: value }).then(() => {
        setSaveState("saved");
      });
    }, 260);
  }

  function handleCopy() {
    navigator.vibrate?.(15);
    setCopied(true);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    void copyPromptText(prompt).then((ok) => {
      if (!ok) {
        setCopied(false);
        toast("Could not copy the prompt.", true);
        return;
      }
      toast("Prompt copied.");
    });
  }

  async function handleMediaUpload(file: File) {
    if (isVideoMime(file.type)) {
      setFrameStudio({ mode: "upload", source: file, filename: file.name });
      return;
    }
    try {
      const thumbnail = await fileToThumbnail(file);
      await updatePreset(activePreset.id, { thumbnail });
      toast("Media updated.");
    } catch (reason: unknown) {
      toast(reason instanceof Error ? reason.message : "Could not read media.", true);
    }
  }

  function openExistingVideoStudio() {
    if (!media || !isVideoMime(media.type)) return;
    try {
      const blob = decodeDataUrl(media.dataUrl);
      setFrameStudio({ mode: "existing", source: blob, filename: activePreset.title || "video.mp4" });
    } catch (reason: unknown) {
      toast(reason instanceof Error ? reason.message : "Could not open video frames.", true);
    }
  }

  function handleMediaDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDraggingMedia(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleMediaUpload(file);
  }

  function handleDuplicate() {
    let candidate = `${activePreset.title} copy`;
    let n = 2;
    const titles = new Set(presets.map((p) => p.title.toLowerCase()));
    while (titles.has(candidate.toLowerCase())) {
      candidate = `${activePreset.title} copy ${n}`;
      n += 1;
    }
    void savePresetDraft({
      title: candidate,
      prompt,
      folderId: activePreset.folderId ?? null,
      thumbnail: activePreset.thumbnail ?? null,
      starred: activePreset.starred,
      tags: activePreset.tags,
    }).catch((reason: unknown) => {
      toast(reason instanceof Error ? reason.message : "Could not duplicate preset.", true);
    });
  }

  function handleExportSingle() {
    const slug =
      activePreset.title
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase() || "preset";
    downloadJson(
      {
        format: "comfyui-pwa-created-presets",
        version: 1,
        exportedAt: new Date().toISOString(),
        presets: [{ ...activePreset, prompt }],
        folders: [],
      },
      `${slug}.json`,
    );
    toast("Preset exported.");
  }

  function handleAddTag() {
    const name = newTagName.trim();
    if (!name) return;
    const nextTags: PresetTag[] = [
      ...(activePreset.tags ?? []),
      {
        id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        info: newTagInfo.trim(),
      },
    ];
    void updatePreset(activePreset.id, { tags: nextTags });
    setNewTagName("");
    setNewTagInfo("");
    setAddingTag(false);
  }

  function handleRemoveTag(tagId: string) {
    const nextTags = (activePreset.tags ?? []).filter((t) => t.id !== tagId);
    void updatePreset(activePreset.id, { tags: nextTags });
  }

  return (
    <div className="min-h-screen bg-[#161618] text-[#f5f5f7]">
      {/* Sticky Minimal Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#1c1c1e]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-2 px-3.5 sm:px-6 lg:px-8">
          {/* Left: Back Navigation */}
          <button
            type="button"
            onClick={() => goBack()}
            className="inline-flex h-10 min-w-0 max-w-[55vw] items-center gap-2 rounded-xl px-2 text-[14px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.06] hover:text-white active:bg-white/[0.08] sm:px-2.5"
          >
            <ArrowLeft className="size-4 shrink-0 text-[#0a84ff]" />
            <span className="truncate">{backLabel}</span>
          </button>

          {/* Right: Star + Desktop Copy CTA + Overflow Menu */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-pressed={!!activePreset.starred}
              aria-label={activePreset.starred ? "Remove star" : "Star preset"}
              onClick={() => void updatePreset(activePreset.id, { starred: !activePreset.starred })}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold transition-colors ${
                activePreset.starred
                  ? "border-[#f5c542]/45 bg-[#f5c542]/15 text-[#f5c542] hover:bg-[#f5c542]/22"
                  : "border-white/[0.11] bg-[#262629] text-[#d1d1d6] hover:border-white/[0.2] hover:text-white"
              }`}
            >
              <Star className={`size-4 ${activePreset.starred ? "fill-[#f5c542] text-[#f5c542]" : ""}`} />
              <span className="hidden sm:inline">{activePreset.starred ? "Starred" : "Star"}</span>
            </button>

            <button
              type="button"
              aria-label="Convert to prompt card"
              onClick={() => {
                void convertPreset(activePreset.id).catch((reason: unknown) =>
                  toast(reason instanceof Error ? reason.message : "Could not convert preset.", true),
                );
              }}
              className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.11] bg-[#262629] px-3 text-[13px] font-medium text-[#e5e5ea] transition-colors hover:border-white/[0.2] hover:bg-[#303034]"
            >
              <Layers className="size-4 text-[#98989f]" />
              <span className="hidden sm:inline">Make card</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className={`hidden h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-[13px] font-semibold text-white transition-colors sm:inline-flex ${
                copied ? "bg-[#30d158] text-[#0b1f10]" : "bg-[#0a84ff] hover:bg-[#2994ff]"
              }`}
            >
              {copied ? <Check className="size-4 stroke-[2.5]" /> : <Copy className="size-4" />}
              <span>{copied ? "Copied" : "Copy prompt"}</span>
            </button>

            {/* Overflow Actions Menu */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                aria-label="More preset actions"
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                onClick={() => setMoreMenuOpen((open) => !open)}
                className="grid size-10 place-items-center rounded-xl border border-white/[0.11] bg-[#262629] text-[#d1d1d6] transition-colors hover:border-white/[0.2] hover:text-white"
              >
                <MoreHorizontal className="size-4" />
              </button>
              {moreMenuOpen ? (
                <div
                  role="menu"
                  className="absolute top-full right-0 z-40 mt-1.5 w-48 rounded-xl border border-white/[0.12] bg-[#2a2a2d] p-1 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setMoveModalOpen(true);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[#e5e5ea] hover:bg-white/[0.08] sm:min-h-[34px] sm:text-xs"
                  >
                    <FolderInput className="size-4 text-[#0a84ff] sm:size-3.5" />
                    <span>Move to folder…</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleDuplicate();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[#e5e5ea] hover:bg-white/[0.08] sm:min-h-[34px] sm:text-xs"
                  >
                    <Layers className="size-4 text-[#98989f] sm:size-3.5" />
                    <span>Duplicate preset</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleExportSingle();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[#e5e5ea] hover:bg-white/[0.08] sm:min-h-[34px] sm:text-xs"
                  >
                    <Download className="size-4 text-[#98989f] sm:size-3.5" />
                    <span>Export JSON</span>
                  </button>
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDeleteOpen(true);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[#ff6961] hover:bg-[#ff453a]/15 sm:min-h-[34px] sm:text-xs"
                  >
                    <Trash2 className="size-4 sm:size-3.5" />
                    <span>Delete preset</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="mx-auto w-full max-w-[1400px] px-3.5 pt-4 pb-28 sm:px-6 sm:pt-6 sm:pb-12 lg:px-8">
        {/* Title & Quiet Metadata Band */}
        <div className="mb-5 sm:mb-6">
          <InlineTitleEditor
            title={activePreset.title}
            onSave={(title) => void updatePreset(activePreset.id, { title })}
          />

          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-[#8e8e93]">
            <button
              type="button"
              onClick={() => setMoveModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md py-0.5 text-[#c7c7cc] transition-colors hover:text-[#f5f5f7]"
              title="Change folder"
            >
              <FolderIcon className="size-3.5 text-[#f5c542]" />
              <span>{currentFolder ? currentFolder.name : "Main presets"}</span>
              <ChevronDown className="size-3 text-[#7c7c82]" />
            </button>
            <span aria-hidden="true">·</span>
            <span>{formatDate(activePreset.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {stats.words} words · {stats.chars} chars
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className={`hidden sm:inline ${saveState === "saving" ? "text-[#0a84ff]" : "text-[#8e8e93]"}`}>
              {saveState === "saving" ? "Saving…" : "Saved"}
            </span>
          </div>
        </div>

        {/* 2-Column Studio Grid: Media + Metadata (Left) | Prompt Canvas (Right) */}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(360px,0.85fr)_minmax(0,1.15fr)] lg:gap-7 xl:gap-8">
          {/* LEFT COLUMN: Reference Media Stage + Tags & Parameters */}
          <div className="space-y-4 lg:sticky lg:top-[76px]">
            {/* Visual Media Card */}
            <section
              aria-label="Reference media"
              onDragOver={(event) => {
                event.preventDefault();
                setDraggingMedia(true);
              }}
              onDragLeave={() => setDraggingMedia(false)}
              onDrop={handleMediaDrop}
              className={`overflow-hidden rounded-2xl border bg-[#1c1c1e] transition-colors ${
                draggingMedia ? "border-[#0a84ff] ring-2 ring-[#0a84ff]/30" : "border-white/[0.09]"
              }`}
            >
              <div ref={mediaFrameRef} className="relative flex min-h-[180px] items-center justify-center bg-[#121214]">
                {isVideo && media ? (
                  mediaInView ? (
                    <video
                      ref={videoRef}
                      src={media.dataUrl}
                      poster={poster || undefined}
                      controls
                      loop
                      playsInline
                      className="block max-h-[44vh] w-full object-contain lg:max-h-[64vh]"
                    />
                  ) : (
                    <div className="w-full" style={{ height: `${lastMediaHeightRef.current}px` }} aria-hidden="true" />
                  )
                ) : poster ? (
                  mediaInView ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="group relative block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff]"
                        aria-label="Inspect full-size image"
                      >
                        <img
                          src={poster}
                          alt={activePreset.title}
                          width={media?.width || undefined}
                          height={media?.height || undefined}
                          decoding="async"
                          className="mx-auto block max-h-[44vh] w-full object-contain lg:max-h-[64vh]"
                        />
                        <span className="absolute right-3 bottom-3 inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-black/70 px-2.5 text-xs font-medium text-[#f5f5f7] backdrop-blur-sm transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                          <Maximize2 className="size-3.5" />
                          <span>Inspect</span>
                        </span>
                      </button>
                    </>
                  ) : (
                    <div className="w-full" style={{ height: `${lastMediaHeightRef.current}px` }} aria-hidden="true" />
                  )
                ) : (
                  <label className="flex min-h-[180px] w-full cursor-pointer flex-col items-center justify-center gap-2 px-6 py-10 text-center transition-colors hover:bg-white/[0.02] lg:min-h-[280px]">
                    <div className="grid size-11 place-items-center rounded-xl border border-white/[0.08] bg-[#242426] text-[#8e8e93]">
                      <ImagePlus className="size-5" />
                    </div>
                    <p className="text-sm font-medium text-[#e5e5ea]">Add reference image or MP4</p>
                    <p className="text-xs text-[#7c7c82]">Tap to browse or drag & drop · up to 16 MB</p>
                    <input
                      hidden
                      type="file"
                      accept="image/*,video/mp4"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void handleMediaUpload(file);
                      }}
                    />
                  </label>
                )}
              </div>

              {/* Media Metadata & Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#202022] px-3.5 py-2.5">
                <p className="min-w-0 truncate text-xs tabular-nums text-[#8e8e93]">
                  {media ? (
                    <>
                      {media.width && media.height ? `${media.width} × ${media.height}` : "Media"}
                      {media.type ? ` · ${media.type.split("/")[1]?.toUpperCase()}` : ""}
                      {media.size ? ` · ${formatBytes(media.size)}` : ""}
                    </>
                  ) : (
                    "No reference media"
                  )}
                </p>
                <div className="flex shrink-0 items-center gap-1.5">
                  {isVideo ? (
                    <button
                      type="button"
                      onClick={openExistingVideoStudio}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.11] bg-[#2a2a2e] px-3 text-xs font-medium text-[#f5f5f7] transition-colors hover:bg-[#343438]"
                    >
                      <Film className="size-3.5 text-[#409cff]" />
                      <span>Frames</span>
                    </button>
                  ) : null}
                  <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.11] bg-[#2a2a2e] px-3 text-xs font-medium text-[#f5f5f7] transition-colors hover:bg-[#343438]">
                    <ImagePlus className="size-3.5 text-[#0a84ff]" />
                    <span>{media ? "Replace" : "Add media"}</span>
                    <input
                      hidden
                      type="file"
                      accept="image/*,video/mp4"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void handleMediaUpload(file);
                      }}
                    />
                  </label>
                  {media ? (
                    <button
                      type="button"
                      onClick={() => void updatePreset(activePreset.id, { thumbnail: undefined })}
                      className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#ff453a]/30 bg-[#ff453a]/10 px-2.5 text-xs font-medium text-[#ff6961] transition-colors hover:bg-[#ff453a]/18"
                    >
                      <Trash2 className="size-3.5" />
                      <span>Remove</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </section>

            {/* Tags & ComfyUI Parameters Section */}
            <section
              aria-label="Tags and parameters"
              className="rounded-2xl border border-white/[0.09] bg-[#1e1e20] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#98989f]">
                  <Tag className="size-3.5" />
                  <span>
                    Tags & parameters
                    {activePreset.tags?.length ? (
                      <span className="font-normal tabular-nums text-[#7c7c82]"> · {activePreset.tags.length}</span>
                    ) : null}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={() => setAddingTag((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#0a84ff] transition-colors hover:bg-[#0a84ff]/12"
                >
                  {addingTag ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
                  <span>{addingTag ? "Cancel" : "Add"}</span>
                </button>
              </div>

              {addingTag ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleAddTag();
                  }}
                  className="mt-3 space-y-2"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      placeholder="Label (e.g. LoRA, CFG)"
                      className="h-10 rounded-xl border border-white/[0.1] bg-[#161618] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-9 sm:rounded-lg sm:text-xs"
                    />
                    <input
                      value={newTagInfo}
                      onChange={(e) => setNewTagInfo(e.target.value)}
                      placeholder="Value / note (e.g. 0.75)"
                      className="h-10 rounded-xl border border-white/[0.1] bg-[#161618] px-3 text-base text-[#f5f5f7] placeholder:text-[#6e6e73] focus:border-[#0a84ff] focus:outline-none sm:h-9 sm:rounded-lg sm:text-xs"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!newTagName.trim()}
                      className="h-9 rounded-lg bg-[#0a84ff] px-3.5 text-xs font-semibold text-white hover:bg-[#2994ff] disabled:opacity-40"
                    >
                      Save tag
                    </button>
                  </div>
                </form>
              ) : null}

              {activePreset.tags && activePreset.tags.length > 0 ? (
                <ul className="mt-3 divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#18181a]">
                  {activePreset.tags.map((tag) => (
                    <li
                      key={tag.id}
                      className="flex min-h-[40px] items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    >
                      <span className="min-w-0 truncate text-[#e5e5ea]">
                        <strong className="font-medium text-[#f5f5f7]">{tag.name}</strong>
                        {tag.info ? <span className="text-[#98989f]"> · {tag.info}</span> : null}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${tag.name}`}
                        onClick={() => handleRemoveTag(tag.id)}
                        className="grid size-7 shrink-0 place-items-center rounded-md text-[#7c7c82] hover:bg-white/[0.08] hover:text-[#ff6961]"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : !addingTag ? (
                <p className="mt-2 text-xs leading-relaxed text-[#7c7c82]">
                  Store model names, LoRA weights, CFG, or sampler settings alongside this prompt.
                </p>
              ) : null}
            </section>
          </div>

          {/* RIGHT COLUMN: Primary Prompt Studio Editor */}
          <section
            aria-label="Prompt editor"
            className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#1e1e20]"
          >
            {/* Editor Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#232326] px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[13px] font-semibold text-[#f5f5f7]">Prompt</h2>
                <span
                  className={`text-xs ${saveState === "saving" ? "text-[#0a84ff]" : "text-[#8e8e93]"}`}
                >
                  {saveState === "saving" ? "Saving…" : "Saved"}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {/* Sans / Mono Toggle */}
                <div
                  className="inline-flex h-8 items-center rounded-lg border border-white/[0.09] bg-[#18181a] p-0.5"
                  role="group"
                  aria-label="Editor typeface"
                >
                  <button
                    type="button"
                    onClick={() => setMonoFont(false)}
                    className={`h-full rounded-md px-2 text-[11.5px] font-medium transition-colors ${
                      !monoFont ? "bg-[#303034] text-[#f5f5f7]" : "text-[#8e8e93] hover:text-[#f5f5f7]"
                    }`}
                  >
                    Sans
                  </button>
                  <button
                    type="button"
                    onClick={() => setMonoFont(true)}
                    className={`h-full rounded-md px-2 font-mono text-[11.5px] font-medium transition-colors ${
                      monoFont ? "bg-[#303034] text-[#f5f5f7]" : "text-[#8e8e93] hover:text-[#f5f5f7]"
                    }`}
                  >
                    Mono
                  </button>
                </div>

                {/* Text Size Toggle */}
                <button
                  type="button"
                  aria-label={largeText ? "Use standard text size" : "Use larger text size"}
                  aria-pressed={largeText}
                  onClick={() => setLargeText((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors ${
                    largeText
                      ? "border-[#0a84ff]/50 bg-[#0a84ff]/15 text-[#409cff]"
                      : "border-white/[0.09] bg-[#18181a] text-[#98989f] hover:text-[#f5f5f7]"
                  }`}
                  title="Toggle larger text"
                >
                  <Type className="size-3.5" />
                  <span>{largeText ? "Large" : "Normal"}</span>
                </button>
              </div>
            </div>

            {/* Prompt Textarea */}
            <textarea
              ref={textareaRef}
              value={prompt}
              aria-label="Preset prompt"
              placeholder="Write or paste your ComfyUI prompt here…"
              onChange={(event) => handlePromptChange(event.target.value)}
              className={`w-full resize-none bg-[#1a1a1c] p-4 leading-[1.7] text-[#f5f5f7] placeholder:text-[#6e6e73] focus:outline-none sm:p-5 lg:min-h-[calc(100dvh-250px)] lg:resize-y ${
                monoFont ? "font-mono" : "font-sans"
              } ${
                largeText
                  ? "text-[17px] sm:text-[17px]"
                  : "text-base sm:text-[15px]"
              }`}
            />

            {/* Prompt Footer Stats */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#202022] px-4 py-2.5 text-xs tabular-nums text-[#8e8e93]">
              <span>
                {stats.words} words · {stats.chars} chars · {stats.lines} lines
              </span>
              <span>Auto-saves as you type</span>
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Thumb-Zone Sticky Copy Bar (< sm) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.1] bg-[#1c1c1e]/92 px-3.5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:hidden">
        <button
          type="button"
          onClick={handleCopy}
          className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-semibold transition-colors active:scale-[0.99] ${
            copied ? "bg-[#30d158] text-[#0b1f10]" : "bg-[#0a84ff] text-white active:bg-[#2994ff]"
          }`}
        >
          {copied ? <Check className="size-5 stroke-[2.5]" /> : <Copy className="size-4" />}
          <span>{copied ? "Prompt copied" : "Copy prompt"}</span>
        </button>
      </div>

      {/* Fullscreen Image Lightbox */}
      {lightboxOpen && poster && !isVideo ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-size reference image"
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/92 p-4 backdrop-blur-md"
        >
          <div className="absolute top-4 right-4 flex items-center gap-2">
            {media?.width && media?.height ? (
              <span className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs tabular-nums text-[#e5e5ea]">
                {media.width} × {media.height}
              </span>
            ) : null}
            <button
              type="button"
              aria-label="Close fullscreen preview"
              onClick={() => setLightboxOpen(false)}
              className="grid size-11 place-items-center rounded-xl bg-white/12 text-white hover:bg-white/20"
            >
              <X className="size-5" />
            </button>
          </div>
          {pageVisible ? (
            <img
              src={poster}
              alt={activePreset.title}
              decoding="async"
              onClick={(event) => event.stopPropagation()}
              className="max-h-[86dvh] max-w-[94vw] rounded-xl object-contain shadow-2xl"
            />
          ) : null}
        </div>
      ) : null}

      {/* Move to Folder Modal */}
      {moveModalOpen ? (
        <DetailModal title="Move preset to folder" onClose={() => setMoveModalOpen(false)}>
          <FolderPickerBody
            folders={folders}
            currentFolderId={activePreset.folderId ?? null}
            onCancel={() => setMoveModalOpen(false)}
            onSelect={(destinationId) => {
              setMoveModalOpen(false);
              void updatePreset(activePreset.id, { folderId: destinationId ?? undefined }).then(() => {
                toast("Preset moved.");
              });
            }}
          />
        </DetailModal>
      ) : null}

      {/* Safe Delete Confirmation Modal */}
      {confirmDeleteOpen ? (
        <DetailModal title={`Delete "${activePreset.title}"?`} onClose={() => setConfirmDeleteOpen(false)}>
          <p className="text-sm leading-relaxed text-[#a1a1aa]">
            This preset and its reference media will be permanently removed from your vault.
          </p>
          <div className="mt-5 flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] sm:h-10 sm:text-[13px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteOpen(false);
                void deletePreset(activePreset.id);
              }}
              className="h-11 rounded-xl bg-[#ff453a] px-4 text-[14px] font-semibold text-white hover:bg-[#ff5c52] sm:h-10 sm:text-[13px]"
            >
              Delete preset
            </button>
          </div>
        </DetailModal>
      ) : null}

      {frameStudio ? (
        <VideoFrameStudio
          source={frameStudio.source}
          filename={frameStudio.filename}
          mode={frameStudio.mode}
          onCancel={() => setFrameStudio(null)}
          onKeepVideo={async (posterBlob) => {
            try {
              if (frameStudio.mode === "upload" && frameStudio.source instanceof File) {
                const thumbnail = await fileToThumbnail(frameStudio.source);
                if (posterBlob) {
                  thumbnail.posterDataUrl = await blobToDataUrl(posterBlob);
                }
                await updatePreset(activePreset.id, { thumbnail });
                toast(posterBlob ? "MP4 uploaded with custom thumbnail." : "MP4 uploaded.");
              } else if (frameStudio.mode === "existing" && media && posterBlob) {
                const posterDataUrl = await blobToDataUrl(posterBlob);
                await updatePreset(activePreset.id, { thumbnail: { ...media, posterDataUrl } });
                toast("Thumbnail updated.");
              }
            } catch (reason: unknown) {
              toast(reason instanceof Error ? reason.message : "Could not save video.", true);
            } finally {
              setFrameStudio(null);
            }
          }}
          onUseFrame={async (frameFile) => {
            try {
              const thumbnail = await fileToThumbnail(frameFile);
              await updatePreset(activePreset.id, { thumbnail });
              toast("Frame saved as image thumbnail.");
            } catch (reason: unknown) {
              toast(reason instanceof Error ? reason.message : "Could not save frame.", true);
            } finally {
              setFrameStudio(null);
            }
          }}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Inline Editable Title with Clear Affordance                                */
/* -------------------------------------------------------------------------- */

function InlineTitleEditor({ title, onSave }: { title: string; onSave: (title: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);

  useEffect(() => setValue(title), [title]);

  if (!editing) {
    return (
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="group inline-flex min-w-0 items-center gap-2.5 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-[#0a84ff]"
          title="Click to rename preset"
        >
          <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f7] sm:text-3xl">
            {title}
          </h1>
          <span className="grid size-8 shrink-0 place-items-center rounded-lg text-[#7c7c82] transition-colors group-hover:bg-white/[0.07] group-hover:text-[#f5f5f7]">
            <Pencil className="size-4" />
          </span>
        </button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onSave(value.trim());
        setEditing(false);
      }}
    >
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setValue(title);
            setEditing(false);
          }
        }}
        autoFocus
        aria-label="Preset title"
        className="h-11 min-w-[200px] flex-1 rounded-xl border border-[#0a84ff] bg-[#1e1e20] px-3.5 text-base font-semibold text-[#f5f5f7] focus:outline-none sm:max-w-lg sm:text-lg"
      />
      <button
        type="submit"
        disabled={!value.trim()}
        className="h-11 rounded-xl bg-[#0a84ff] px-4 text-[14px] font-semibold text-white hover:bg-[#2994ff] disabled:opacity-40 sm:h-10 sm:text-[13px]"
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => {
          setValue(title);
          setEditing(false);
        }}
        className="h-11 rounded-xl px-3.5 text-[14px] font-medium text-[#98989f] hover:bg-white/[0.06] hover:text-[#f5f5f7] sm:h-10 sm:text-[13px]"
      >
        Cancel
      </button>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Folder Picker & Bottom-Sheet / Centered Modal                              */
/* -------------------------------------------------------------------------- */

function FolderPickerBody({
  folders,
  currentFolderId,
  onCancel,
  onSelect,
}: {
  folders: Folder[];
  currentFolderId: string | null;
  onCancel: () => void;
  onSelect: (folderId: string | null) => void;
}) {
  const [selected, setSelected] = useState<string>(currentFolderId ?? "");
  const flattened = useMemo(() => buildFlattenedFolders(folders), [folders]);

  return (
    <>
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#18181a] p-1.5">
        <button
          type="button"
          onClick={() => setSelected("")}
          className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-[14px] font-medium transition-colors sm:min-h-[38px] sm:text-[13px] ${
            selected === ""
              ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/45"
              : "text-[#c7c7cc] hover:bg-white/[0.05]"
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Layers className="size-4 text-[#0a84ff]" />
            <span>Main presets (root)</span>
          </span>
          {selected === "" ? <Check className="size-4 text-[#0a84ff]" /> : null}
        </button>

        {flattened.map(({ folder, depth }) => (
          <button
            key={folder.id}
            type="button"
            onClick={() => setSelected(folder.id)}
            style={{ paddingLeft: `${12 + Math.min(depth, 4) * 16}px` }}
            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg pr-3 text-left text-[14px] font-medium transition-colors sm:min-h-[38px] sm:text-[13px] ${
              selected === folder.id
                ? "bg-[#0a84ff]/15 text-[#f5f5f7] ring-1 ring-inset ring-[#0a84ff]/45"
                : "text-[#c7c7cc] hover:bg-white/[0.05]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <FolderIcon className="size-4 shrink-0 text-[#f5c542]" />
              <span className="truncate">{folder.name}</span>
            </span>
            {selected === folder.id ? <Check className="size-4 shrink-0 text-[#0a84ff]" /> : null}
          </button>
        ))}
      </div>

      <div className="mt-5 flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-xl px-4 text-[14px] font-medium text-[#c7c7cc] hover:bg-white/[0.06] sm:h-10 sm:text-[13px]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSelect(selected || null)}
          className="h-11 rounded-xl bg-[#0a84ff] px-5 text-[14px] font-semibold text-white hover:bg-[#2994ff] sm:h-10 sm:text-[13px]"
        >
          Move here
        </button>
      </div>
    </>
  );
}

function DetailModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-white/[0.12] bg-[#242426] px-4 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#f5f5f7] shadow-2xl sm:rounded-2xl sm:border sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden="true" />
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight text-[#f5f5f7]">{title}</h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl text-[#98989f] hover:bg-white/[0.08] hover:text-[#f5f5f7] sm:size-8 sm:rounded-lg"
          >
            <X className="size-5 sm:size-4" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
