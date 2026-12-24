import { useEffect, useRef, useState, useSyncExternalStore, type ImgHTMLAttributes, type ReactNode, type RefObject } from "react";
import { getBlob } from "./db";

/**
 * Global viewport & lifecycle media culling.
 *
 * Keeps decoded images, videos, and temporary blob: URLs strictly scoped to
 * media that are actively visible inside the current screen frame while the
 * page is foregrounded and not covered by a fullscreen overlay.
 *
 * NEVER deletes, clears, or modifies IndexedDB, localStorage, or cloud data.
 */

type Listener = () => void;

const visibilityListeners = new Set<Listener>();
let pageVisible = typeof document === "undefined" ? true : document.visibilityState !== "hidden";
let visibilityBound = false;

function ensureVisibilityListener() {
  if (visibilityBound || typeof document === "undefined") return;
  visibilityBound = true;
  const notify = (next: boolean) => {
    if (next === pageVisible) return;
    pageVisible = next;
    for (const listener of visibilityListeners) listener();
  };
  document.addEventListener("visibilitychange", () => {
    notify(document.visibilityState !== "hidden");
  });
  window.addEventListener("pagehide", () => notify(false));
  window.addEventListener("pageshow", () => notify(document.visibilityState !== "hidden"));
}

function subscribeVisibility(listener: Listener): () => void {
  ensureVisibilityListener();
  visibilityListeners.add(listener);
  return () => {
    visibilityListeners.delete(listener);
  };
}

function getVisibilitySnapshot(): boolean {
  ensureVisibilityListener();
  return pageVisible;
}

export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, getVisibilitySnapshot, () => true);
}

// Tracks fullscreen overlays (lightbox, full-page storage viewer) so covered
// background lists unload all decoded media until the overlay closes.
let fullscreenCoverCount = 0;
const coverListeners = new Set<Listener>();

function emitCoverChange() {
  for (const listener of coverListeners) listener();
}

function subscribeCover(listener: Listener): () => void {
  coverListeners.add(listener);
  return () => {
    coverListeners.delete(listener);
  };
}

function getCoverSnapshot(): boolean {
  return fullscreenCoverCount > 0;
}

export function useFullscreenMediaCover(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    fullscreenCoverCount += 1;
    emitCoverChange();
    return () => {
      fullscreenCoverCount = Math.max(0, fullscreenCoverCount - 1);
      emitCoverChange();
    };
  }, [active]);
}

function useIsCoveredByFullscreen(): boolean {
  return useSyncExternalStore(subscribeCover, getCoverSnapshot, () => false);
}

// Shared zero-margin IntersectionObserver so only elements intersecting the
// active viewport frame stay loaded.
type ObserverCallback = (intersecting: boolean) => void;
const observerCallbacks = new WeakMap<Element, ObserverCallback>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver | null {
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return null;
  if (sharedObserver) return sharedObserver;
  sharedObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const cb = observerCallbacks.get(entry.target);
        if (cb) cb(entry.isIntersecting && entry.intersectionRatio > 0);
      }
    },
    {
      root: null,
      rootMargin: "0px",
      threshold: 0,
    },
  );
  return sharedObserver;
}

/**
 * Returns whether the referenced DOM element is currently visible inside the
 * active screen frame, while the page is foregrounded (and optionally uncovered
 * by a fullscreen overlay).
 */
export function useMediaInView(
  ref: RefObject<Element | null>,
  options?: { enabled?: boolean; allowOverFullscreen?: boolean },
): boolean {
  const enabled = options?.enabled ?? true;
  const allowOverFullscreen = options?.allowOverFullscreen ?? false;
  const [inView, setInView] = useState(false);
  const foreground = usePageVisible();
  const covered = useIsCoveredByFullscreen();

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) {
      setInView(false);
      return;
    }

    const observer = getSharedObserver();
    if (!observer) {
      setInView(true);
      return;
    }

    // Immediate synchronous check so already-visible items mount without waiting
    // an extra frame while off-screen items stay completely unloaded.
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const initiallyVisible =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < vh &&
      rect.left < vw;
    setInView(initiallyVisible);

    observerCallbacks.set(el, (next) => {
      setInView(next);
    });
    observer.observe(el);

    return () => {
      observerCallbacks.delete(el);
      observer.unobserve(el);
      setInView(false);
    };
  }, [ref, enabled]);

  if (!enabled || !foreground) return false;
  if (covered && !allowOverFullscreen) return false;
  return inView;
}

/**
 * Reads an IndexedDB blob into a temporary object URL ONLY while `active` is
 * true, and immediately revokes the object URL the instant `active` turns false
 * or the component unmounts. Does not delete or alter IndexedDB.
 */
export function useCulledBlobUrl(cacheKey: string | undefined, active: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!cacheKey || !active) {
      setUrl(null);
      return;
    }

    let alive = true;
    let objectUrl = "";

    void getBlob(cacheKey).then((blob) => {
      if (!blob || !alive) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });

    return () => {
      alive = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setUrl(null);
    };
  }, [cacheKey, active]);

  return active ? url : null;
}

/**
 * Renders an <img> strictly while its container is inside the viewport frame.
 * When scrolled off-frame, hidden, or covered by a fullscreen overlay, the
 * <img> element is completely unmounted to release decoded image memory.
 */
export function CulledImage({
  src,
  alt = "",
  fallback = null,
  className,
  allowOverFullscreen = false,
  wrapperClassName,
  ...imgProps
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string | null | undefined;
  fallback?: ReactNode;
  allowOverFullscreen?: boolean;
  wrapperClassName?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const active = useMediaInView(ref, { enabled: Boolean(src), allowOverFullscreen });

  return (
    <span ref={ref} className={wrapperClassName ?? "block h-full w-full"}>
      {active && src ? (
        <img
          src={src}
          alt={alt}
          decoding="async"
          className={className}
          {...imgProps}
        />
      ) : (
        fallback
      )}
    </span>
  );
}

/**
 * Releases HTMLVideoElement decoder buffers immediately when unmounted or
 * culled off-screen. Never touches underlying storage.
 */
export function useVideoRelease(videoRef: RefObject<HTMLVideoElement | null>, src: string | null): void {
  useEffect(() => {
    const el = videoRef.current;
    return () => {
      if (!el) return;
      try {
        el.pause();
        el.removeAttribute("src");
        el.removeAttribute("poster");
        el.load();
      } catch {
        // Safe cleanup fallback
      }
    };
  }, [videoRef, src]);
}
