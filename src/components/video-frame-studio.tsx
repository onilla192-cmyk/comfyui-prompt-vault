import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";

type OutputFormat = "jpeg" | "png";

interface GridPanel {
  id: string;
  blob: Blob;
  url: string;
  time: number;
  width: number;
  height: number;
}

const FRAME_STEP = 1 / 30;
const FILMSTRIP_COUNT = 9;
const MAX_GRID_PANELS = 4;

function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00.00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds - Math.floor(seconds)) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

function buildFrameFilename(
  originalName: string | undefined,
  suffix: string,
  format: OutputFormat,
): string {
  const base =
    (originalName || "video")
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "video";
  const ext = format === "png" ? "png" : "jpg";
  return `${base}-${suffix}.${ext}`;
}

function waitForEvent(target: EventTarget, eventName: string, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);
    const onDone = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Could not decode video frame."));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onDone);
      target.removeEventListener("error", onError);
    };
    target.addEventListener(eventName, onDone, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

function captureCanvasBlob(
  video: HTMLVideoElement,
  format: OutputFormat,
  quality = 0.92,
): Promise<{ blob: Blob; width: number; height: number }> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) {
    return Promise.reject(new Error("Video frame dimensions are unavailable."));
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("Could not initialize frame canvas."));
  }
  ctx.drawImage(video, 0, 0, width, height);
  const mime = format === "png" ? "image/png" : "image/jpeg";
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not export the selected frame."));
          return;
        }
        resolve({ blob, width, height });
      },
      mime,
      format === "png" ? undefined : quality,
    );
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load a captured panel image."));
    img.src = url;
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const imgRatio = iw / ih;
  const boxRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;
  if (imgRatio > boxRatio) {
    sw = ih * boxRatio;
    sx = (iw - sw) / 2;
  } else {
    sh = iw / boxRatio;
    sy = (ih - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

async function composeGridBlob(
  panels: GridPanel[],
  format: OutputFormat,
  quality = 0.92,
): Promise<Blob> {
  if (panels.length === 0) {
    throw new Error("Add at least one frame to the thumbnail grid.");
  }
  const refW = panels[0].width || 1280;
  const refH = panels[0].height || 720;
  const aspect = Math.max(0.5, Math.min(2.2, refW / refH));

  const maxSide = 1440;
  const gap = 6;
  let canvasW = maxSide;
  let canvasH = Math.round(maxSide / aspect);
  if (canvasH > maxSide) {
    canvasH = maxSide;
    canvasW = Math.round(maxSide * aspect);
  }

  if (panels.length === 2) {
    // Side-by-side 2 panels preserving balanced frame height
    const cellW = Math.round((maxSide - gap) / 2);
    const cellH = Math.min(1080, Math.max(360, Math.round(cellW / aspect)));
    canvasW = cellW * 2 + gap;
    canvasH = cellH;
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize thumbnail grid canvas.");
  }

  ctx.fillStyle = "#0b0b0d";
  ctx.fillRect(0, 0, canvasW, canvasH);

  const imgs = await Promise.all(panels.map((panel) => loadImage(panel.url)));

  if (imgs.length === 1) {
    drawCover(ctx, imgs[0], 0, 0, canvasW, canvasH);
  } else if (imgs.length === 2) {
    const cellW = (canvasW - gap) / 2;
    drawCover(ctx, imgs[0], 0, 0, cellW, canvasH);
    drawCover(ctx, imgs[1], cellW + gap, 0, cellW, canvasH);
  } else if (imgs.length === 3) {
    const halfW = (canvasW - gap) / 2;
    const halfH = (canvasH - gap) / 2;
    drawCover(ctx, imgs[0], 0, 0, halfW, halfH);
    drawCover(ctx, imgs[1], halfW + gap, 0, halfW, halfH);
    drawCover(ctx, imgs[2], 0, halfH + gap, canvasW, halfH);
  } else {
    const halfW = (canvasW - gap) / 2;
    const halfH = (canvasH - gap) / 2;
    drawCover(ctx, imgs[0], 0, 0, halfW, halfH);
    drawCover(ctx, imgs[1], halfW + gap, 0, halfW, halfH);
    drawCover(ctx, imgs[2], 0, halfH + gap, halfW, halfH);
    drawCover(ctx, imgs[3], halfW + gap, halfH + gap, halfW, halfH);
  }

  const mime = format === "png" ? "image/png" : "image/jpeg";
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not export the thumbnail grid."));
          return;
        }
        resolve(blob);
      },
      mime,
      format === "png" ? undefined : quality,
    );
  });
}

export interface VideoFrameStudioProps {
  source: File | Blob;
  filename?: string;
  mode: "upload" | "existing";
  onCancel: () => void;
  onUseFrame: (file: File) => void | Promise<void>;
  onKeepVideo?: (posterBlob?: Blob) => void | Promise<void>;
}

export function VideoFrameStudio({
  source,
  filename,
  mode,
  onCancel,
  onUseFrame,
  onKeepVideo,
}: VideoFrameStudioProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const livePanelUrlsRef = useRef<Set<string>>(new Set());

  const [objectUrl, setObjectUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [filmstrip, setFilmstrip] = useState<string[]>([]);
  const [filmstripLoading, setFilmstripLoading] = useState(false);
  const [format, setFormat] = useState<OutputFormat>("jpeg");
  const [gridMode, setGridMode] = useState(false);
  const [gridPanels, setGridPanels] = useState<GridPanel[]>([]);
  const [busyAction, setBusyAction] = useState<
    "frame" | "grid" | "keep-plain" | "keep-frame" | "panel" | null
  >(null);

  const displayName = filename || (source instanceof File ? source.name : "video.mp4");
  const isImageSource = source.type.startsWith("image/");
  const gridFull = gridPanels.length >= MAX_GRID_PANELS;

  useEffect(() => {
    const urls = livePanelUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    const url = URL.createObjectURL(source);
    setObjectUrl(url);
    setReady(false);
    setDuration(0);
    setCurrentTime(0);
    setDimensions(null);
    setPlaying(false);
    setVideoError("");
    setFilmstrip([]);
    livePanelUrlsRef.current.forEach((panelUrl) => URL.revokeObjectURL(panelUrl));
    livePanelUrlsRef.current.clear();
    setGridPanels([]);
    setGridMode(false);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [source]);

  // Generate evenly spaced filmstrip thumbnails using an offscreen video element
  useEffect(() => {
    if (isImageSource || !objectUrl || duration <= 0) return;
    let cancelled = false;
    setFilmstripLoading(true);

    const offVideo = document.createElement("video");
    offVideo.muted = true;
    offVideo.playsInline = true;
    offVideo.preload = "auto";
    offVideo.src = objectUrl;

    const run = async () => {
      try {
        if (offVideo.readyState < 1) {
          await waitForEvent(offVideo, "loadedmetadata");
        }
        if (cancelled) return;
        const vw = offVideo.videoWidth || 320;
        const vh = offVideo.videoHeight || 180;
        const thumbH = 64;
        const thumbW = Math.max(40, Math.round((vw / vh) * thumbH));
        const canvas = document.createElement("canvas");
        canvas.width = thumbW;
        canvas.height = thumbH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const maxTime = Math.max(0, duration - 0.05);
        const collected: string[] = [];
        for (let i = 0; i < FILMSTRIP_COUNT; i += 1) {
          if (cancelled) return;
          const ratio = i / Math.max(1, FILMSTRIP_COUNT - 1);
          const targetTime = maxTime * ratio;
          offVideo.currentTime = targetTime;
          try {
            await waitForEvent(offVideo, "seeked", 4000);
          } catch {
            // Keep generating remaining frames even if one seek times out.
            continue;
          }
          if (cancelled) return;
          ctx.drawImage(offVideo, 0, 0, thumbW, thumbH);
          collected.push(canvas.toDataURL("image/jpeg", 0.62));
          setFilmstrip([...collected]);
        }
      } catch {
        // Filmstrip is a visual enhancement; scrubber still works without it.
      } finally {
        offVideo.pause();
        offVideo.removeAttribute("src");
        offVideo.load();
        if (!cancelled) setFilmstripLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [isImageSource, objectUrl, duration]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (busyAction) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (gridMode) {
          cancelGridMode();
        } else {
          onCancel();
        }
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "BUTTON") {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : FRAME_STEP);
          nudgeTime(delta);
        }
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : FRAME_STEP);
        nudgeTime(delta);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function seekTo(nextTime: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(duration) || duration <= 0) return;
    const clamped = Math.max(0, Math.min(duration, nextTime));
    if (!video.paused) {
      video.pause();
      setPlaying(false);
    }
    video.currentTime = clamped;
    setCurrentTime(clamped);
  }

  function nudgeTime(delta: number) {
    seekTo(currentTime + delta);
  }

  function togglePlay() {
    const video = videoRef.current;
    if (!video || !ready) return;
    if (video.paused) {
      if (duration > 0 && video.currentTime >= duration - 0.05) {
        video.currentTime = 0;
      }
      void video.play().catch(() => setPlaying(false));
    } else {
      video.pause();
    }
  }

  function clearGridPanels() {
    setGridPanels((prev) => {
      for (const panel of prev) {
        URL.revokeObjectURL(panel.url);
        livePanelUrlsRef.current.delete(panel.url);
      }
      return [];
    });
  }

  function cancelGridMode() {
    clearGridPanels();
    setGridMode(false);
    setVideoError("");
  }

  function toggleGridMode() {
    if (busyAction) return;
    if (gridMode) {
      cancelGridMode();
    } else {
      setGridMode(true);
      setVideoError("");
    }
  }

  async function handleSetGridPanel() {
    const video = videoRef.current;
    if (!video || !ready || busyAction || gridPanels.length >= MAX_GRID_PANELS) return;
    setBusyAction("panel");
    setVideoError("");
    try {
      if (!video.paused) {
        video.pause();
        setPlaying(false);
      }
      const { blob, width, height } = await captureCanvasBlob(video, "jpeg", 0.9);
      const url = URL.createObjectURL(blob);
      livePanelUrlsRef.current.add(url);
      const panel: GridPanel = {
        id: `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        blob,
        url,
        time: video.currentTime,
        width,
        height,
      };
      setGridPanels((prev) => (prev.length >= MAX_GRID_PANELS ? prev : [...prev, panel]));
    } catch (reason: unknown) {
      setVideoError(reason instanceof Error ? reason.message : "Could not capture this panel.");
    } finally {
      setBusyAction(null);
    }
  }

  function handleRemoveGridPanel(panelId: string) {
    if (busyAction) return;
    setGridPanels((prev) => {
      const target = prev.find((panel) => panel.id === panelId);
      if (target) {
        URL.revokeObjectURL(target.url);
        livePanelUrlsRef.current.delete(target.url);
      }
      return prev.filter((panel) => panel.id !== panelId);
    });
  }

  async function handleUseGrid() {
    if (!gridPanels.length || busyAction) return;
    setBusyAction("grid");
    setVideoError("");
    try {
      const blob = await composeGridBlob(gridPanels, format, format === "jpeg" ? 0.92 : 1);
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const file = new File(
        [blob],
        buildFrameFilename(displayName, `grid-${gridPanels.length}`, format),
        { type: mime },
      );
      await onUseFrame(file);
    } catch (reason: unknown) {
      setVideoError(reason instanceof Error ? reason.message : "Could not build the thumbnail grid.");
      setBusyAction(null);
    }
  }

  async function handleSaveStillImage() {
    if (!objectUrl || !ready || busyAction) return;
    setBusyAction("frame");
    setVideoError("");
    try {
      const img = await loadImage(objectUrl);
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not initialize image canvas.");
      ctx.drawImage(img, 0, 0, width, height);
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Could not save thumbnail."))),
          mime,
          format === "png" ? undefined : 0.92,
        );
      });
      const file = new File([blob], buildFrameFilename(displayName, "thumbnail", format), {
        type: mime,
      });
      await onUseFrame(file);
    } catch (reason: unknown) {
      setVideoError(reason instanceof Error ? reason.message : "Could not save thumbnail.");
      setBusyAction(null);
    }
  }

  async function handleUseFrame() {
    if (isImageSource) {
      await handleSaveStillImage();
      return;
    }
    const video = videoRef.current;
    if (!video || !ready || busyAction) return;
    setBusyAction("frame");
    setVideoError("");
    try {
      if (!video.paused) {
        video.pause();
        setPlaying(false);
      }
      const { blob } = await captureCanvasBlob(video, format, format === "jpeg" ? 0.92 : 1);
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const stamp = Math.max(0, video.currentTime).toFixed(2).replace(".", "s");
      const file = new File([blob], buildFrameFilename(displayName, `frame-${stamp}`, format), {
        type: mime,
      });
      await onUseFrame(file);
    } catch (reason: unknown) {
      setVideoError(reason instanceof Error ? reason.message : "Could not capture this frame.");
      setBusyAction(null);
    }
  }

  async function handleKeepVideo(attachFrozenFrame: boolean) {
    if (!onKeepVideo || busyAction) return;
    setBusyAction(attachFrozenFrame ? "keep-frame" : "keep-plain");
    setVideoError("");
    try {
      let posterBlob: Blob | undefined;
      if (attachFrozenFrame) {
        const video = videoRef.current;
        if (!video || !ready || !video.videoWidth) {
          throw new Error("Wait for the video frame to finish loading first.");
        }
        if (!video.paused) {
          video.pause();
          setPlaying(false);
        }
        const captured = await captureCanvasBlob(video, "jpeg", 0.9);
        posterBlob = captured.blob;
      }
      await onKeepVideo(posterBlob);
    } catch (reason: unknown) {
      setVideoError(reason instanceof Error ? reason.message : "Could not save video.");
      setBusyAction(null);
    }
  }

  if (typeof document === "undefined") return null;

  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Video to Frame Studio"
      className="fixed inset-0 z-[70] flex flex-col bg-[#0e0e11]/95 text-[#f5f5f7] backdrop-blur-md"
      onClick={() => {
        if (!busyAction) onCancel();
      }}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Top Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.1] bg-[#161619]/95 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/[0.1] bg-[#222226] text-[#409cff]">
              <Film className="size-4" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[16px] font-semibold tracking-[-0.02em] text-white sm:text-[18px]">
                Video to Frame Studio
              </h1>
              <p className="truncate text-[12px] text-[#98989f]">
                {displayName}
                {dimensions ? ` · ${dimensions.width} × ${dimensions.height}` : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close Video to Frame Studio"
            disabled={Boolean(busyAction)}
            onClick={onCancel}
            className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/[0.1] bg-[#242428] text-[#c7c7cc] transition-colors hover:bg-[#2f2f35] hover:text-white disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </header>

        {/* Video Stage & Controls */}
        <main className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          <div
            className={`relative flex w-full max-w-4xl items-center justify-center overflow-hidden rounded-2xl border border-white/[0.1] bg-[#070709] shadow-[0_24px_64px_rgba(0,0,0,0.75)] ${
              gridMode ? "max-h-[min(42dvh,24rem)]" : "max-h-[min(56dvh,32rem)]"
            }`}
          >
            {objectUrl && isImageSource ? (
              <img
                src={objectUrl}
                alt={displayName}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  if (img.naturalWidth && img.naturalHeight) {
                    setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                  setReady(true);
                }}
                onError={() => setVideoError("Could not read this image in the browser.")}
                className="block max-h-[min(56dvh,32rem)] w-full object-contain"
              />
            ) : objectUrl ? (
              <video
                ref={videoRef}
                src={objectUrl}
                muted
                playsInline
                preload="auto"
                onClick={togglePlay}
                onLoadedMetadata={(event) => {
                  const vid = event.currentTarget;
                  if (Number.isFinite(vid.duration)) setDuration(vid.duration);
                  if (vid.videoWidth && vid.videoHeight) {
                    setDimensions({ width: vid.videoWidth, height: vid.videoHeight });
                  }
                }}
                onLoadedData={(event) => {
                  const vid = event.currentTarget;
                  if (vid.videoWidth && vid.videoHeight) {
                    setDimensions({ width: vid.videoWidth, height: vid.videoHeight });
                  }
                  setReady(true);
                }}
                onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onError={() => setVideoError("Could not read this MP4 video in the browser.")}
                className={`block w-full cursor-pointer object-contain ${
                  gridMode ? "max-h-[min(42dvh,24rem)]" : "max-h-[min(56dvh,32rem)]"
                }`}
              />
            ) : null}

            {!ready && !videoError ? (
              <div className="absolute inset-0 grid place-items-center bg-[#0b0b0d]/85 text-sm text-[#98989f]">
                {isImageSource ? "Loading thumbnail…" : "Loading video…"}
              </div>
            ) : null}

            {!isImageSource && ready && !playing ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.15] bg-black/70 px-2.5 py-1 text-[11.5px] font-medium tabular-nums text-white backdrop-blur-sm"
              >
                {formatTimecode(currentTime)}
              </span>
            ) : null}
          </div>

          {videoError ? (
            <p className="mt-3 max-w-2xl text-center text-sm text-[#ff857e]" role="alert">
              {videoError}
            </p>
          ) : null}

          {isImageSource ? (
            <div className="mt-5 flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.1] bg-[#161619] px-4 py-3">
              <p className="text-[12.5px] text-[#98989f]">
                Showing this card&apos;s current thumbnail. No source MP4 is attached to scrub.
              </p>
              <div
                role="tablist"
                aria-label="Thumbnail image format"
                className="inline-flex items-center rounded-xl border border-white/[0.1] bg-[#1b1b1f] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={format === "jpeg"}
                  onClick={() => setFormat("jpeg")}
                  className={`h-8 rounded-[9px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-colors ${
                    format === "jpeg" ? "bg-[#303036] text-white" : "text-[#8e8e93] hover:text-white"
                  }`}
                >
                  JPG
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={format === "png"}
                  onClick={() => setFormat("png")}
                  className={`h-8 rounded-[9px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-colors ${
                    format === "png" ? "bg-[#303036] text-white" : "text-[#8e8e93] hover:text-white"
                  }`}
                >
                  PNG
                </button>
              </div>
            </div>
          ) : (
          <div className="mt-4 w-full max-w-4xl space-y-3.5 sm:mt-5 sm:space-y-4">
            {/* Controls & Filmstrip Timeline */}
            {/* Transport bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-label="Back 1 second"
                  title="Back 1 second (Shift + Left)"
                  onClick={() => nudgeTime(-1)}
                  className="grid size-10 place-items-center rounded-xl border border-white/[0.1] bg-[#202024] text-[#e5e5ea] transition-colors hover:bg-[#2a2a30] disabled:opacity-40"
                >
                  <SkipBack className="size-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-label="Previous frame"
                  title="Previous frame (Left arrow)"
                  onClick={() => nudgeTime(-FRAME_STEP)}
                  className="grid size-10 place-items-center rounded-xl border border-white/[0.1] bg-[#202024] text-[#e5e5ea] transition-colors hover:bg-[#2a2a30] disabled:opacity-40"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-label={playing ? "Pause video" : "Play video"}
                  onClick={togglePlay}
                  className="grid size-11 place-items-center rounded-xl border border-white/[0.16] bg-[#2c2c32] text-white transition-colors hover:bg-[#383840] disabled:opacity-40"
                >
                  {playing ? (
                    <Pause className="size-4 fill-current" />
                  ) : (
                    <Play className="size-4 translate-x-[1px] fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-label="Next frame"
                  title="Next frame (Right arrow)"
                  onClick={() => nudgeTime(FRAME_STEP)}
                  className="grid size-10 place-items-center rounded-xl border border-white/[0.1] bg-[#202024] text-[#e5e5ea] transition-colors hover:bg-[#2a2a30] disabled:opacity-40"
                >
                  <ChevronRight className="size-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-label="Forward 1 second"
                  title="Forward 1 second (Shift + Right)"
                  onClick={() => nudgeTime(1)}
                  className="grid size-10 place-items-center rounded-xl border border-white/[0.1] bg-[#202024] text-[#e5e5ea] transition-colors hover:bg-[#2a2a30] disabled:opacity-40"
                >
                  <SkipForward className="size-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono text-[13px] tabular-nums text-[#d1d1d6]">
                  {formatTimecode(currentTime)}{" "}
                  <span className="text-[#6e6e73]">/ {formatTimecode(duration)}</span>
                </span>

                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  aria-pressed={gridMode}
                  onClick={toggleGridMode}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-[12px] font-semibold transition-colors disabled:opacity-40 ${
                    gridMode
                      ? "border-[#0a84ff]/60 bg-[#0a84ff]/20 text-[#8ac4ff] hover:bg-[#0a84ff]/28"
                      : "border-white/[0.12] bg-[#1f1f24] text-[#e5e5ea] hover:bg-[#292930] hover:text-white"
                  }`}
                >
                  <LayoutGrid className="size-3.5 shrink-0" />
                  <span>Thumbnail Grid</span>
                </button>

                <div
                  role="tablist"
                  aria-label="Frame image format"
                  className="inline-flex items-center rounded-xl border border-white/[0.1] bg-[#1b1b1f] p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={format === "jpeg"}
                    onClick={() => setFormat("jpeg")}
                    className={`h-8 rounded-[9px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-colors ${
                      format === "jpeg" ? "bg-[#303036] text-white" : "text-[#8e8e93] hover:text-white"
                    }`}
                  >
                    JPG
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={format === "png"}
                    onClick={() => setFormat("png")}
                    className={`h-8 rounded-[9px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-colors ${
                      format === "png" ? "bg-[#303036] text-white" : "text-[#8e8e93] hover:text-white"
                    }`}
                  >
                    PNG
                  </button>
                </div>
              </div>
            </div>

            {/* Filmstrip Timeline Scrubber */}
            <div className="relative h-16 w-full select-none overflow-hidden rounded-xl border border-white/[0.14] bg-[#161619]">
              <div className="grid h-full w-full grid-cols-9 gap-px bg-black/50">
                {Array.from({ length: FILMSTRIP_COUNT }).map((_, index) => {
                  const thumbSrc = filmstrip[index];
                  return (
                    <div key={index} className="relative h-full w-full overflow-hidden bg-[#1e1e22]">
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt=""
                          draggable={false}
                          className="block h-full w-full object-cover opacity-90"
                        />
                      ) : (
                        <div className="h-full w-full bg-[linear-gradient(145deg,#25252a,#19191d)]" />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Active playhead line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 z-10 w-[3px] -translate-x-1/2 bg-[#0a84ff] shadow-[0_0_0_1px_rgba(255,255,255,0.9),0_0_12px_rgba(10,132,255,0.75)]"
                style={{ left: `${progressPct}%` }}
              >
                <span className="absolute -top-0.5 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-white bg-[#0a84ff]" />
                <span className="absolute -bottom-0.5 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-white bg-[#0a84ff]" />
              </div>

              {/* Interactive accessible range slider covering the entire filmstrip */}
              <input
                type="range"
                aria-label="Scrub video timeline"
                min={0}
                max={duration > 0 ? duration : 1}
                step={0.01}
                value={Math.min(currentTime, duration > 0 ? duration : 1)}
                disabled={!ready || duration <= 0 || Boolean(busyAction)}
                onChange={(event) => seekTo(Number(event.target.value))}
                className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
              />

              {filmstripLoading && filmstrip.length === 0 ? (
                <span className="pointer-events-none absolute right-2 bottom-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-[#c7c7cc]">
                  Building strip…
                </span>
              ) : null}
            </div>

            {/* Thumbnail Grid Composer Tray */}
            {gridMode ? (
              <section
                aria-label="Thumbnail Grid panels"
                className="rounded-2xl border border-[#0a84ff]/35 bg-[#15171d] p-3 sm:p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <LayoutGrid className="size-4 shrink-0 text-[#409cff]" />
                    <span className="text-[13px] font-semibold text-white">Thumbnail Grid</span>
                    <span className="text-[12px] tabular-nums text-[#8e8e93]">
                      {gridPanels.length} / {MAX_GRID_PANELS} panels
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {gridPanels.length > 0 ? (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={clearGridPanels}
                        className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                      >
                        Clear
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={!ready || gridFull || Boolean(busyAction)}
                      onClick={() => void handleSetGridPanel()}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#0a84ff]/50 bg-[#0a84ff]/20 px-3 text-[12.5px] font-semibold text-[#e5f1ff] transition-colors hover:bg-[#0a84ff]/30 disabled:opacity-40"
                    >
                      <Plus className="size-3.5 shrink-0" />
                      <span>
                        {busyAction === "panel"
                          ? "Capturing…"
                          : gridFull
                            ? "Grid full (4/4)"
                            : `Set panel ${gridPanels.length + 1}`}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {Array.from({ length: MAX_GRID_PANELS }).map((_, index) => {
                    const panel = gridPanels[index];
                    if (!panel) {
                      return (
                        <div
                          key={`empty-${index}`}
                          className="flex aspect-video flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/[0.14] bg-[#101217] text-[#6e6e73]"
                        >
                          <span className="text-[13px] font-semibold tabular-nums">{index + 1}</span>
                          <span className="text-[10.5px]">Empty panel</span>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={panel.id}
                        className="group relative aspect-video overflow-hidden rounded-xl border border-[#0a84ff]/45 bg-[#0b0b0d]"
                      >
                        <img
                          src={panel.url}
                          alt={`Grid panel ${index + 1}`}
                          className="block h-full w-full object-cover"
                        />
                        <span
                          aria-label={`Panel order ${index + 1}`}
                          className="absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-md border border-white/25 bg-[#0a84ff] text-[12px] font-bold tabular-nums text-white shadow-[0_2px_8px_rgba(0,0,0,0.5)]"
                        >
                          {index + 1}
                        </span>
                        <span className="absolute bottom-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#e5e5ea]">
                          {formatTimecode(panel.time)}
                        </span>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          aria-label={`Remove panel ${index + 1}`}
                          onClick={() => handleRemoveGridPanel(panel.id)}
                          className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md border border-white/20 bg-black/75 text-[#e5e5ea] transition-colors hover:bg-[#ff453a] hover:text-white disabled:opacity-40"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : (
              <p className="text-center text-[12px] text-[#8e8e93]">
                Scrub to any frame to use it as an image, attach it with Frame &amp; MP4, or build a Thumbnail Grid.
              </p>
            )}
          </div>
          )}
        </main>

        {/* Bottom Decision Bar */}
        <footer className="flex shrink-0 flex-col-reverse gap-2.5 border-t border-white/[0.1] bg-[#161619]/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {isImageSource ? (
            <>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={onCancel}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-[13.5px] font-medium whitespace-nowrap text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
              >
                Close
              </button>

              <button
                type="button"
                disabled={!ready || Boolean(busyAction)}
                onClick={() => void handleUseFrame()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-5 text-[13.5px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40"
              >
                <ImageIcon className="size-4 shrink-0" />
                <span>{busyAction === "frame" ? "Saving…" : "Save thumbnail"}</span>
              </button>
            </>
          ) : gridMode ? (
            <>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={cancelGridMode}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/[0.12] bg-[#242428] px-4 text-[13.5px] font-medium whitespace-nowrap text-[#e5e5ea] transition-colors hover:bg-[#2f2f36] hover:text-white disabled:opacity-40"
              >
                Cancel grid
              </button>

              <button
                type="button"
                disabled={gridPanels.length === 0 || Boolean(busyAction)}
                onClick={() => void handleUseGrid()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-5 text-[13.5px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40"
              >
                <LayoutGrid className="size-4 shrink-0" />
                <span>
                  {busyAction === "grid"
                    ? "Building grid…"
                    : gridPanels.length > 0
                      ? `Use grid (${gridPanels.length}) as image`
                      : "Use grid as image"}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={onCancel}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-[13.5px] font-medium whitespace-nowrap text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
              >
                Cancel
              </button>

              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                {onKeepVideo && mode === "upload" ? (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleKeepVideo(false)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/[0.14] bg-[#242428] px-4 text-[13.5px] font-semibold whitespace-nowrap text-[#f5f5f7] transition-colors hover:bg-[#2f2f36] disabled:opacity-40"
                  >
                    <Film className="size-4 shrink-0 text-[#98989f]" />
                    <span>{busyAction === "keep-plain" ? "Saving…" : "Upload MP4 as is"}</span>
                  </button>
                ) : null}

                {onKeepVideo ? (
                  <button
                    type="button"
                    disabled={!ready || Boolean(busyAction)}
                    onClick={() => void handleKeepVideo(true)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#0a84ff]/45 bg-[#0a84ff]/15 px-4 text-[13.5px] font-semibold whitespace-nowrap text-[#8ac4ff] transition-colors hover:bg-[#0a84ff]/25 disabled:opacity-40"
                  >
                    <ImagePlus className="size-4 shrink-0 text-[#409cff]" />
                    <span>{busyAction === "keep-frame" ? "Attaching…" : "Frame & MP4"}</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={!ready || Boolean(busyAction)}
                  onClick={() => void handleUseFrame()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-5 text-[13.5px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#2994ff] disabled:opacity-40"
                >
                  <ImageIcon className="size-4 shrink-0" />
                  <span>{busyAction === "frame" ? "Extracting…" : "Use frame as image"}</span>
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
