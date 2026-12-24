import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Film,
  Folder as FolderIcon,
  Layers,
  LayoutGrid,
  List,
  Pin,
} from "lucide-react";
import { isVideoMime } from "@/lib/vault/db";
import { useCulledBlobUrl, useMediaInView } from "@/lib/vault/media-culling";
import {
  CARD_THEMES,
  cycleCardThemeColor,
  getCardThemeDefinition,
  getThemePalette,
  setCardTheme,
  setCardThemeColor,
  useCardThemeState,
  type CardThemeDefinition,
  type CardThemeId,
  type CardThemePalette,
} from "@/lib/vault/card-theme";
import {
  FOLDER_THEMES,
  cycleFolderThemeColor,
  getFolderThemeDefinition,
  getFolderThemePalette,
  setFolderTheme,
  setFolderThemeColor,
  useFolderThemeState,
  type FolderThemeDefinition,
  type FolderThemeId,
  type FolderThemePalette,
} from "@/lib/vault/folder-theme";
import { allCards, useVault } from "@/lib/vault/store";
import { LIBRARY_FOLDERS_KEY, type VaultItem } from "@/lib/vault/types";

interface SampleCard {
  id: string;
  title: string;
  mediaKey: string | null;
  isVideo: boolean;
  fallbackVariant: "terracotta" | "twilight";
}

const FALLBACK_SAMPLES: readonly SampleCard[] = [
  {
    id: "__sample_1__",
    title: "Warm Courtyard",
    mediaKey: null,
    isVideo: false,
    fallbackVariant: "terracotta",
  },
  {
    id: "__sample_2__",
    title: "Coastal Horizon",
    mediaKey: null,
    isVideo: false,
    fallbackVariant: "twilight",
  },
];

interface SampleFolder {
  id: string;
  name: string;
  meta: string;
  thumbnailKey: string | null;
}

const FALLBACK_FOLDERS: readonly SampleFolder[] = [
  {
    id: "__sample_folder_1__",
    name: "Editorial Shots",
    meta: "4 cards",
    thumbnailKey: null,
  },
  {
    id: "__sample_folder_2__",
    name: "Lighting Studies",
    meta: "2 folders",
    thumbnailKey: null,
  },
];

function readSampleFoldersFromStorage(): SampleFolder[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_FOLDERS_KEY);
    if (!raw) return [...FALLBACK_FOLDERS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...FALLBACK_FOLDERS];
    const valid = parsed.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
    );
    const subfolderCounts = new Map<string, number>();
    for (const entry of valid) {
      if (typeof entry.parentId === "string" && entry.parentId) {
        subfolderCounts.set(entry.parentId, (subfolderCounts.get(entry.parentId) ?? 0) + 1);
      }
    }
    const mapped: SampleFolder[] = valid.map((entry, idx) => {
      const id = typeof entry.id === "string" && entry.id ? entry.id : `__folder_${idx}__`;
      const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Untitled folder";
      const cardCount = Array.isArray(entry.cardIds) ? entry.cardIds.length : 0;
      const subCount = subfolderCounts.get(id) ?? 0;
      const parts: string[] = [];
      if (cardCount > 0) parts.push(`${cardCount} card${cardCount === 1 ? "" : "s"}`);
      if (subCount > 0) parts.push(`${subCount} folder${subCount === 1 ? "" : "s"}`);
      return {
        id,
        name,
        meta: parts.length > 0 ? parts.join(" · ") : "Empty",
        thumbnailKey: typeof entry.thumbnailKey === "string" && entry.thumbnailKey ? entry.thumbnailKey : null,
      };
    });
    const withThumb = mapped.filter((f) => f.thumbnailKey);
    const withoutThumb = mapped.filter((f) => !f.thumbnailKey);
    const combined = [...withThumb, ...withoutThumb].slice(0, 2);
    while (combined.length < 2) {
      combined.push(FALLBACK_FOLDERS[combined.length]);
    }
    return combined;
  } catch {
    return [...FALLBACK_FOLDERS];
  }
}

function extractSampleCards(items: VaultItem[]): SampleCard[] {
  const withMedia: SampleCard[] = [];
  const withoutMedia: SampleCard[] = [];

  for (const item of items) {
    const media = item.images[0];
    const isVideo = isVideoMime(media?.mimeType);
    const key = isVideo ? (media?.posterKey ?? null) : (media?.cacheKey ?? null);
    const entry: SampleCard = {
      id: item.id,
      title: item.name || "Untitled",
      mediaKey: key,
      isVideo,
      fallbackVariant: (withMedia.length + withoutMedia.length) % 2 === 0 ? "terracotta" : "twilight",
    };
    if (key) {
      withMedia.push(entry);
    } else {
      withoutMedia.push(entry);
    }
    if (withMedia.length >= 2) break;
  }

  const combined = [...withMedia, ...withoutMedia].slice(0, 2);
  while (combined.length < 2) {
    combined.push(FALLBACK_SAMPLES[combined.length]);
  }
  return combined;
}

function SampleArtwork({ sample }: { sample: SampleCard }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useMediaInView(ref, { enabled: Boolean(sample.mediaKey) });
  const url = useCulledBlobUrl(sample.mediaKey ?? undefined, inView);

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden">
      {url ? (
        <img
          src={url}
          alt=""
          decoding="async"
          className="block h-full w-full object-cover"
        />
      ) : sample.fallbackVariant === "terracotta" ? (
        <div
          aria-hidden="true"
          className="h-full w-full bg-[radial-gradient(circle_at_72%_24%,rgba(255,216,170,0.92),transparent_44%),linear-gradient(155deg,#b45d3c_0%,#6e3429_48%,#2b1b1c_100%)]"
        >
          <div className="absolute inset-x-[14%] bottom-0 h-[56%] rounded-t-full bg-[linear-gradient(180deg,rgba(24,14,15,0.45)_0%,rgba(14,10,12,0.88)_100%)]" />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="h-full w-full bg-[radial-gradient(circle_at_30%_28%,rgba(164,205,255,0.82),transparent_46%),linear-gradient(165deg,#315c8a_0%,#19304d_52%,#0c1420_100%)]"
        >
          <div className="absolute inset-x-0 bottom-0 h-[36%] bg-[linear-gradient(180deg,rgba(20,42,68,0.4)_0%,rgba(7,12,20,0.92)_100%)]" />
        </div>
      )}
      {sample.isVideo && url ? (
        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[9.5px] font-medium text-[#f5f5f7]">
          <Film className="size-2.5" />
          <span>MP4</span>
        </span>
      ) : null}
    </div>
  );
}

function ThemePreviewCard({
  themeId,
  palette,
  sample,
  previewMode,
}: {
  themeId: CardThemeId;
  palette: CardThemePalette;
  sample: SampleCard;
  previewMode: "grid" | "list";
}) {
  const surfaceStyle: CSSProperties = {
    backgroundColor: palette.surface,
    borderColor: palette.border,
  };
  const thumbStyle: CSSProperties = {
    backgroundColor: palette.thumbBg,
  };
  const titleStyle: CSSProperties = {
    color: palette.fg,
  };

  if (previewMode === "list") {
    if (themeId === "cinema") {
      return (
        <div
          className="flex w-full items-center gap-3 overflow-hidden rounded-[0.65rem] pr-3 transition-colors duration-200"
          style={{
            backgroundColor: palette.surface,
            boxShadow: `inset 0 0 0 1px ${palette.border}`,
          }}
        >
          <div className="aspect-square w-14 shrink-0 overflow-hidden" style={thumbStyle}>
            <SampleArtwork sample={sample} />
          </div>
          <span className="truncate text-[13px] font-semibold tracking-[-0.02em]" style={titleStyle}>
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "polaroid") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.28rem] p-1.5 pr-3 shadow-[0_8px_18px_-12px_rgba(0,0,0,0.7)] transition-colors duration-200"
          style={{ backgroundColor: palette.surface }}
        >
          <div className="aspect-square w-12 shrink-0 overflow-hidden rounded-[0.14rem]" style={thumbStyle}>
            <SampleArtwork sample={sample} />
          </div>
          <span className="truncate text-[13px] font-semibold tracking-[-0.015em]" style={titleStyle}>
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "editorial") {
      return (
        <div
          className="flex w-full items-center gap-3 border-b py-2 transition-colors duration-200"
          style={{ borderBottomColor: palette.rule }}
        >
          <div className="aspect-square w-12 shrink-0 overflow-hidden" style={thumbStyle}>
            <SampleArtwork sample={sample} />
          </div>
          <span
            className="truncate font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[14px]"
            style={titleStyle}
          >
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "obsidian") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.42rem] border p-1.5 pr-3 transition-colors duration-200"
          style={{
            ...surfaceStyle,
            boxShadow: `inset 0 1px 0 ${palette.mat}`,
          }}
        >
          <div
            className="aspect-square w-12 shrink-0 overflow-hidden rounded-[0.24rem]"
            style={thumbStyle}
          >
            <SampleArtwork sample={sample} />
          </div>
          <span
            className="truncate text-[10.5px] font-semibold tracking-[0.08em] uppercase"
            style={titleStyle}
          >
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "linen") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.48rem] border p-1.5 pr-3 transition-colors duration-200"
          style={surfaceStyle}
        >
          <div
            className="aspect-square w-12 shrink-0 overflow-hidden rounded-[0.14rem]"
            style={{
              ...thumbStyle,
              boxShadow: `0 0 0 1px ${palette.mat}`,
            }}
          >
            <SampleArtwork sample={sample} />
          </div>
          <span
            className="truncate font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[13.5px]"
            style={titleStyle}
          >
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "blueprint") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.2rem] border p-1.5 pr-3 transition-colors duration-200"
          style={surfaceStyle}
        >
          <div
            className="aspect-square w-12 shrink-0 overflow-hidden rounded-[0.1rem]"
            style={{
              ...thumbStyle,
              boxShadow: `0 0 0 1px ${palette.mat}`,
            }}
          >
            <SampleArtwork sample={sample} />
          </div>
          <span className="truncate font-mono text-[11.5px] font-medium" style={titleStyle}>
            {sample.title}
          </span>
        </div>
      );
    }
    if (themeId === "vinyl") {
      return (
        <div
          className="flex w-full items-stretch overflow-hidden rounded-[0.42rem] border transition-colors duration-200"
          style={surfaceStyle}
        >
          <div className="aspect-square w-14 shrink-0 overflow-hidden" style={thumbStyle}>
            <SampleArtwork sample={sample} />
          </div>
          <div
            className="flex min-w-0 flex-1 items-center border-l-2 px-3"
            style={{ borderLeftColor: palette.rule }}
          >
            <span className="truncate text-[12.5px] font-bold tracking-[-0.025em]" style={titleStyle}>
              {sample.title}
            </span>
          </div>
        </div>
      );
    }
    return (
      <div
        className="flex w-full items-center gap-3 rounded-[0.65rem] border p-1.5 pr-3 transition-colors duration-200"
        style={surfaceStyle}
      >
        <div className="aspect-square w-12 shrink-0 overflow-hidden rounded-[0.45rem]" style={thumbStyle}>
          <SampleArtwork sample={sample} />
        </div>
        <span className="truncate text-[13px] font-semibold" style={titleStyle}>
          {sample.title}
        </span>
      </div>
    );
  }

  if (themeId === "cinema") {
    return (
      <div
        className="relative overflow-hidden rounded-[0.7rem] transition-colors duration-200"
        style={{
          backgroundColor: palette.thumbBg,
          boxShadow: `inset 0 0 0 1px ${palette.border}, 0 10px 22px -12px rgba(0,0,0,0.78)`,
        }}
      >
        <div className="aspect-square w-full overflow-hidden" style={thumbStyle}>
          <SampleArtwork sample={sample} />
        </div>
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 px-2.5 pt-9 pb-2.5"
          style={{
            background: `linear-gradient(to top, ${palette.scrimStrong} 0%, ${palette.scrimMid} 48%, transparent 100%)`,
          }}
        >
          <span
            className="block truncate text-[12.5px] font-semibold tracking-[-0.02em]"
            style={{
              ...titleStyle,
              textShadow: palette.isLight
                ? "0 1px 4px rgba(255,255,255,0.52)"
                : "0 1px 6px rgba(0,0,0,0.75)",
            }}
          >
            {sample.title}
          </span>
        </div>
      </div>
    );
  }

  if (themeId === "polaroid") {
    return (
      <div
        className="flex flex-col gap-2 rounded-[0.28rem] border p-1.5 pb-3.5 shadow-[0_12px_24px_-14px_rgba(0,0,0,0.82)] transition-colors duration-200"
        style={surfaceStyle}
      >
        <div className="aspect-square w-full overflow-hidden rounded-[0.14rem]" style={thumbStyle}>
          <SampleArtwork sample={sample} />
        </div>
        <span className="block truncate px-0.5 text-[12.5px] font-semibold tracking-[-0.015em]" style={titleStyle}>
          {sample.title}
        </span>
      </div>
    );
  }

  if (themeId === "editorial") {
    return (
      <div className="flex flex-col gap-2">
        <div className="aspect-square w-full overflow-hidden" style={thumbStyle}>
          <SampleArtwork sample={sample} />
        </div>
        <div className="border-t pt-1.5 transition-colors duration-200" style={{ borderTopColor: palette.rule }}>
          <span
            className="block truncate font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[13px] leading-snug"
            style={titleStyle}
          >
            {sample.title}
          </span>
        </div>
      </div>
    );
  }

  if (themeId === "obsidian") {
    return (
      <div
        className="flex flex-col gap-2 rounded-[0.45rem] border p-1.5 pb-2.5 transition-colors duration-200"
        style={{
          ...surfaceStyle,
          boxShadow: `inset 0 1px 0 ${palette.mat}, 0 10px 20px -12px rgba(0,0,0,0.9)`,
        }}
      >
        <div
          className="aspect-square w-full overflow-hidden rounded-[0.26rem]"
          style={{
            ...thumbStyle,
            boxShadow: `inset 0 0 0 1px ${palette.mat}`,
          }}
        >
          <SampleArtwork sample={sample} />
        </div>
        <span
          className="block truncate px-0.5 text-[10.5px] font-semibold tracking-[0.08em] uppercase"
          style={titleStyle}
        >
          {sample.title}
        </span>
      </div>
    );
  }

  if (themeId === "linen") {
    return (
      <div
        className="flex flex-col gap-2 rounded-[0.5rem] border p-2 pb-2.5 shadow-[0_10px_20px_-12px_rgba(0,0,0,0.72)] transition-colors duration-200"
        style={surfaceStyle}
      >
        <div
          className="aspect-square w-full overflow-hidden rounded-[0.16rem]"
          style={{
            ...thumbStyle,
            boxShadow: `0 0 0 1px ${palette.mat}`,
          }}
        >
          <SampleArtwork sample={sample} />
        </div>
        <span
          className="block truncate px-0.5 font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[12.5px] leading-snug"
          style={titleStyle}
        >
          {sample.title}
        </span>
      </div>
    );
  }

  if (themeId === "blueprint") {
    return (
      <div
        className="flex flex-col gap-1.5 rounded-[0.2rem] border p-1.5 pb-2 transition-colors duration-200"
        style={surfaceStyle}
      >
        <div
          className="aspect-square w-full overflow-hidden rounded-[0.1rem]"
          style={{
            ...thumbStyle,
            boxShadow: `0 0 0 1px ${palette.mat}`,
          }}
        >
          <SampleArtwork sample={sample} />
        </div>
        <div className="border-t pt-1.5 transition-colors duration-200" style={{ borderTopColor: palette.rule }}>
          <span className="block truncate font-mono text-[11px] font-medium" style={titleStyle}>
            {sample.title}
          </span>
        </div>
      </div>
    );
  }

  if (themeId === "vinyl") {
    return (
      <div
        className="flex flex-col overflow-hidden rounded-[0.45rem] border shadow-[0_12px_24px_-14px_rgba(0,0,0,0.82)] transition-colors duration-200"
        style={surfaceStyle}
      >
        <div className="aspect-square w-full overflow-hidden" style={thumbStyle}>
          <SampleArtwork sample={sample} />
        </div>
        <div
          className="border-t-2 px-2.5 py-2 transition-colors duration-200"
          style={{
            backgroundColor: palette.surface,
            borderTopColor: palette.rule,
          }}
        >
          <span className="block truncate text-[12px] font-bold tracking-[-0.025em]" style={titleStyle}>
            {sample.title}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col gap-2 rounded-[0.9rem] border p-2 transition-colors duration-200"
      style={surfaceStyle}
    >
      <div className="aspect-square w-full overflow-hidden rounded-[0.55rem]" style={thumbStyle}>
        <SampleArtwork sample={sample} />
      </div>
      <span className="block truncate text-[12.5px] font-semibold" style={titleStyle}>
        {sample.title}
      </span>
    </div>
  );
}

function SampleFolderThumb({
  folder,
  palette,
  sizeClass,
  iconClass,
  shapeClass = "rounded-xl",
  ringColor,
}: {
  folder: SampleFolder;
  palette: FolderThemePalette;
  sizeClass: string;
  iconClass: string;
  shapeClass?: string;
  ringColor?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useMediaInView(ref, { enabled: Boolean(folder.thumbnailKey) });
  const url = useCulledBlobUrl(folder.thumbnailKey ?? undefined, inView);

  return (
    <span
      ref={ref}
      className={`grid shrink-0 place-items-center overflow-hidden transition-colors duration-200 ${sizeClass} ${shapeClass}`}
      style={{
        backgroundColor: palette.iconBg,
        color: palette.iconFg,
        ...(ringColor ? { border: `1px solid ${ringColor}` } : {}),
      }}
    >
      {url ? (
        <img src={url} alt="" decoding="async" className="block h-full w-full object-cover" />
      ) : (
        <FolderIcon className={iconClass} />
      )}
    </span>
  );
}

function FolderThemePreviewCard({
  themeId,
  palette,
  folder,
  previewMode,
}: {
  themeId: FolderThemeId;
  palette: FolderThemePalette;
  folder: SampleFolder;
  previewMode: "grid" | "list";
}) {
  const titleStyle: CSSProperties = { color: palette.fg };
  const metaStyle: CSSProperties = { color: palette.muted };

  if (previewMode === "list") {
    if (themeId === "tabbed") {
      return (
        <div className="relative mt-[6px] w-full">
          <span
            aria-hidden="true"
            className="absolute -top-[6px] left-0 block h-[7px] w-[52px] rounded-t-[6px] border border-b-0 transition-colors duration-200"
            style={{ backgroundColor: palette.tab, borderColor: palette.border }}
          />
          <div
            className="flex w-full items-center gap-3 rounded-r-[10px] rounded-bl-[10px] border px-3 py-2.5 shadow-[0_8px_16px_-12px_rgba(0,0,0,0.65)] transition-colors duration-200"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-8" iconClass="size-4" shapeClass="rounded-lg" />
            <div className="min-w-0">
              <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
              <span className="block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
            </div>
          </div>
        </div>
      );
    }

    if (themeId === "cassette") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.42rem] border border-t-[4px] px-3 py-2.5 shadow-[0_8px_16px_-12px_rgba(0,0,0,0.72)] transition-colors duration-200"
          style={{
            backgroundColor: palette.surface,
            borderColor: palette.border,
            borderTopColor: palette.accent,
          }}
        >
          <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-8" iconClass="size-4" shapeClass="rounded-[0.3rem]" />
          <div className="min-w-0 font-mono">
            <strong className="block truncate text-[11.5px] font-semibold tracking-[-0.02em]" style={titleStyle}>{folder.name}</strong>
            <span className="block truncate text-[10px] tabular-nums" style={metaStyle}>{folder.meta}</span>
          </div>
        </div>
      );
    }

    if (themeId === "binder") {
      return (
        <div
          className="relative flex w-full items-center gap-3 rounded-[0.65rem] border px-3 py-2.5 shadow-[0_8px_16px_-12px_rgba(0,0,0,0.7)] transition-colors duration-200"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[3px] rounded-[0.45rem] border border-dashed"
            style={{ borderColor: palette.rule }}
          />
          <SampleFolderThumb
            folder={folder}
            palette={palette}
            sizeClass="size-8"
            iconClass="size-4"
            shapeClass="rounded-full"
            ringColor={palette.rule}
          />
          <div className="relative min-w-0">
            <strong
              className="block truncate font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[13px] font-semibold"
              style={titleStyle}
            >
              {folder.name}
            </strong>
            <span className="block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
          </div>
        </div>
      );
    }

    if (themeId === "stacked") {
      return (
        <div className="relative mb-1.5 mr-1.5 w-full">
          <div
            className="flex w-full items-center gap-3 rounded-[0.65rem] border px-3 py-2.5 transition-colors duration-200"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
              boxShadow: `3px 3px 0 -1px ${palette.tab}, 3px 3px 0 0 ${palette.border}, 6px 6px 0 -1px ${palette.layer}, 6px 6px 0 0 ${palette.border}`,
            }}
          >
            <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-8" iconClass="size-4" shapeClass="rounded-lg" />
            <div className="min-w-0">
              <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
              <span className="block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
            </div>
          </div>
        </div>
      );
    }

    if (themeId === "ticket") {
      return (
        <div
          className="flex w-full items-center gap-3 rounded-[0.5rem] border border-t-[5px] px-3 py-2.5 shadow-[0_8px_16px_-12px_rgba(0,0,0,0.68)] transition-colors duration-200"
          style={{
            backgroundColor: palette.surface,
            borderColor: palette.border,
            borderTopColor: palette.accent,
          }}
        >
          <SampleFolderThumb
            folder={folder}
            palette={palette}
            sizeClass="size-8"
            iconClass="size-4"
            shapeClass="rounded-md"
            ringColor={palette.rule}
          />
          <div className="min-w-0">
            <strong className="block truncate text-[12.5px] font-bold tracking-[-0.02em]" style={titleStyle}>{folder.name}</strong>
            <span className="block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
          </div>
        </div>
      );
    }

    return (
      <div
        className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors duration-200"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-8" iconClass="size-4" shapeClass="rounded-lg" />
        <div className="min-w-0">
          <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
          <span className="block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
        </div>
      </div>
    );
  }

  // Grid preview silhouettes
  if (themeId === "tabbed") {
    return (
      <div className="relative mt-[9px] w-full">
        <span
          aria-hidden="true"
          className="absolute -top-[9px] left-0 block h-[10px] w-[48%] rounded-t-[8px] border border-b-0 transition-colors duration-200"
          style={{ backgroundColor: palette.tab, borderColor: palette.border }}
        />
        <div
          className="flex min-h-[124px] w-full flex-col items-center justify-center gap-2 rounded-r-[13px] rounded-bl-[13px] border p-3.5 text-center shadow-[0_12px_22px_-14px_rgba(0,0,0,0.75)] transition-colors duration-200"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-10" iconClass="size-5" shapeClass="rounded-xl" />
          <div className="w-full min-w-0">
            <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
            <span className="mt-0.5 block truncate text-[11px] tabular-nums" style={metaStyle}>{folder.meta}</span>
          </div>
        </div>
      </div>
    );
  }

  if (themeId === "cassette") {
    return (
      <div
        className="flex min-h-[128px] w-full flex-col items-center justify-center gap-2 rounded-[0.48rem] border border-t-[7px] p-3.5 text-center shadow-[0_12px_24px_-14px_rgba(0,0,0,0.82)] transition-colors duration-200"
        style={{
          backgroundColor: palette.surface,
          borderColor: palette.border,
          borderTopColor: palette.accent,
        }}
      >
        <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-10" iconClass="size-5" shapeClass="rounded-[0.35rem]" />
        <div className="w-full min-w-0 font-mono">
          <strong className="block truncate text-[11.5px] font-semibold tracking-[-0.02em]" style={titleStyle}>{folder.name}</strong>
          <span className="mt-0.5 block truncate text-[10px] tabular-nums" style={metaStyle}>{folder.meta}</span>
        </div>
      </div>
    );
  }

  if (themeId === "binder") {
    return (
      <div
        className="relative flex min-h-[130px] w-full flex-col items-center justify-center gap-2 rounded-[0.8rem] border p-3.5 text-center shadow-[0_12px_24px_-14px_rgba(0,0,0,0.8)] transition-colors duration-200"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-[5px] rounded-[0.52rem] border border-dashed"
          style={{ borderColor: palette.rule }}
        />
        <SampleFolderThumb
          folder={folder}
          palette={palette}
          sizeClass="size-10"
          iconClass="size-5"
          shapeClass="rounded-full"
          ringColor={palette.rule}
        />
        <div className="relative w-full min-w-0">
          <strong
            className="block truncate font-[Georgia,'Iowan_Old_Style','Palatino_Linotype',serif] text-[13px] font-semibold"
            style={titleStyle}
          >
            {folder.name}
          </strong>
          <span className="mt-0.5 block truncate text-[10.5px] tabular-nums" style={metaStyle}>{folder.meta}</span>
        </div>
      </div>
    );
  }

  if (themeId === "stacked") {
    return (
      <div className="relative isolate mt-[5px] w-full">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 -translate-x-[3px] -translate-y-[4px] -rotate-[2deg] rounded-[0.8rem] border opacity-80 transition-colors duration-200"
          style={{ backgroundColor: palette.tab, borderColor: palette.border }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-20 translate-x-[4px] -translate-y-[2px] rotate-[1.8deg] rounded-[0.8rem] border opacity-90 transition-colors duration-200"
          style={{ backgroundColor: palette.layer, borderColor: palette.border }}
        />
        <div
          className="flex min-h-[124px] w-full flex-col items-center justify-center gap-2 rounded-[0.8rem] border p-3.5 text-center shadow-[0_12px_24px_-14px_rgba(0,0,0,0.78)] transition-colors duration-200"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-10" iconClass="size-5" shapeClass="rounded-xl" />
          <div className="w-full min-w-0">
            <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
            <span className="mt-0.5 block truncate text-[11px] tabular-nums" style={metaStyle}>{folder.meta}</span>
          </div>
        </div>
      </div>
    );
  }

  if (themeId === "ticket") {
    return (
      <div
        className="flex min-h-[130px] w-full flex-col items-center justify-center gap-2 rounded-[0.6rem] border border-t-[9px] p-3.5 text-center shadow-[0_12px_24px_-14px_rgba(0,0,0,0.76)] transition-colors duration-200"
        style={{
          backgroundColor: palette.surface,
          borderColor: palette.border,
          borderTopColor: palette.accent,
        }}
      >
        <SampleFolderThumb
          folder={folder}
          palette={palette}
          sizeClass="size-10"
          iconClass="size-5"
          shapeClass="rounded-lg"
          ringColor={palette.rule}
        />
        <div className="w-full min-w-0">
          <strong className="block truncate text-[12.5px] font-bold tracking-[-0.02em]" style={titleStyle}>{folder.name}</strong>
          <span
            className="mt-1.5 block truncate border-t border-dotted pt-1 text-[10.5px] tabular-nums"
            style={{ ...metaStyle, borderTopColor: palette.rule }}
          >
            {folder.meta}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-[128px] w-full flex-col items-center justify-center gap-2 rounded-2xl border p-3.5 text-center transition-colors duration-200"
      style={{ backgroundColor: palette.surface, borderColor: palette.border }}
    >
      <SampleFolderThumb folder={folder} palette={palette} sizeClass="size-10" iconClass="size-5" shapeClass="rounded-xl" />
      <div className="w-full min-w-0">
        <strong className="block truncate text-[12.5px] font-semibold" style={titleStyle}>{folder.name}</strong>
        <span className="mt-0.5 block truncate text-[11px] tabular-nums" style={metaStyle}>{folder.meta}</span>
      </div>
    </div>
  );
}

interface PaletteSwatchOption {
  id: string;
  name: string;
  swatch: string;
  swatchAccent?: string;
}

function ColorSwatch({ palette }: { palette: PaletteSwatchOption }) {
  return (
    <span
      aria-hidden="true"
      className="size-3.5 shrink-0 rounded-full border border-white/25"
      style={{
        background: palette.swatchAccent
          ? `linear-gradient(135deg, ${palette.swatch} 50%, ${palette.swatchAccent} 50%)`
          : palette.swatch,
      }}
    />
  );
}

function ColorControls({
  themeName,
  palettes,
  palette,
  paletteIndex,
  onCycle,
  onPick,
  pinned = false,
}: {
  themeName: string;
  palettes: readonly PaletteSwatchOption[];
  palette: PaletteSwatchOption;
  paletteIndex: number;
  onCycle: (direction: -1 | 1) => void;
  onPick: (colorId: string) => void;
  pinned?: boolean;
}) {
  return (
    <div
      className={`border-t px-3 pt-2.5 pb-3 sm:px-4 ${
        pinned ? "border-white/[0.1] bg-black/25" : "border-white/[0.08] bg-black/20"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={`Previous ${themeName} color`}
          onClick={() => onCycle(-1)}
          className={`grid size-9 shrink-0 place-items-center rounded-xl border text-[#f5f5f7] transition-colors active:scale-[0.96] ${
            pinned
              ? "border-white/[0.14] bg-[#242830] hover:border-white/[0.3] hover:bg-[#2f3540]"
              : "border-white/[0.12] bg-[#242429] hover:border-white/[0.26] hover:bg-[#2f2f36]"
          }`}
        >
          <ChevronLeft className="size-4 shrink-0" />
        </button>

        <div className="flex min-w-0 items-center gap-2 px-1">
          <ColorSwatch palette={palette} />
          <span className="truncate text-[13px] font-medium text-[#f5f5f7]">
            {palette.name}
          </span>
          <span className="shrink-0 text-[11.5px] tabular-nums text-[#8e8e93]">
            {paletteIndex + 1}/{palettes.length}
          </span>
        </div>

        <button
          type="button"
          aria-label={`Next ${themeName} color`}
          onClick={() => onCycle(1)}
          className={`grid size-9 shrink-0 place-items-center rounded-xl border text-[#f5f5f7] transition-colors active:scale-[0.96] ${
            pinned
              ? "border-white/[0.14] bg-[#242830] hover:border-white/[0.3] hover:bg-[#2f3540]"
              : "border-white/[0.12] bg-[#242429] hover:border-white/[0.26] hover:bg-[#2f2f36]"
          }`}
        >
          <ChevronRight className="size-4 shrink-0" />
        </button>
      </div>

      {/* Clickable full-spectrum swatch strip */}
      <div
        role="group"
        aria-label={`${themeName} color palette`}
        className="mt-2.5 flex items-center justify-center gap-1.5 overflow-x-auto pb-0.5"
      >
        {palettes.map((option) => {
          const isCurrent = option.id === palette.id;
          return (
            <button
              key={option.id}
              type="button"
              title={option.name}
              aria-label={`${themeName} ${option.name}`}
              aria-pressed={isCurrent}
              onClick={() => onPick(option.id)}
              className={`size-3.5 shrink-0 rounded-full border transition-transform hover:scale-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a84ff] ${
                isCurrent
                  ? "scale-125 border-white ring-2 ring-[#0a84ff]/80"
                  : "border-white/25 opacity-85 hover:opacity-100"
              }`}
              style={{
                background: option.swatchAccent
                  ? `linear-gradient(135deg, ${option.swatch} 50%, ${option.swatchAccent} 50%)`
                  : option.swatch,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function CardThemesPage({ onClose }: { onClose: () => void }) {
  const { theme: activeTheme, colors } = useCardThemeState();
  const { theme: activeFolderTheme, colors: folderColors } = useFolderThemeState();
  const datasets = useVault((s) => s.datasets);
  const toast = useVault((s) => s.toast);
  const [section, setSection] = useState<"cards" | "folders">("cards");
  const [previewMode, setPreviewMode] = useState<"grid" | "list">("grid");
  const [sampleFolders, setSampleFolders] = useState<SampleFolder[]>(() => [...FALLBACK_FOLDERS]);
  const scrollRef = useRef<HTMLElement>(null);

  const samples = useMemo(() => extractSampleCards(allCards(datasets)), [datasets]);
  const activeDefinition = getCardThemeDefinition(activeTheme);
  const activePalette = getThemePalette(activeTheme, colors[activeTheme]);
  const unpinnedThemes = useMemo(
    () => CARD_THEMES.filter((theme) => theme.id !== activeTheme),
    [activeTheme],
  );

  const activeFolderDefinition = getFolderThemeDefinition(activeFolderTheme);
  const activeFolderPalette = getFolderThemePalette(activeFolderTheme, folderColors[activeFolderTheme]);
  const unpinnedFolderThemes = useMemo(
    () => FOLDER_THEMES.filter((theme) => theme.id !== activeFolderTheme),
    [activeFolderTheme],
  );

  useEffect(() => {
    setSampleFolders(readSampleFoldersFromStorage());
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

  function handleSelectSection(next: "cards" | "folders") {
    setSection(next);
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSelectTheme(theme: CardThemeDefinition) {
    const palette = getThemePalette(theme.id, colors[theme.id]);
    const isChanging = theme.id !== activeTheme;
    setCardTheme(theme.id);
    if (isChanging) {
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    toast(`Pinned "${theme.name}" · ${palette.name}.`);
  }

  function handleCycleColor(theme: CardThemeDefinition, direction: -1 | 1) {
    const nextPalette = cycleCardThemeColor(theme.id, direction);
    if (theme.id === activeTheme) {
      toast(`${theme.name} color: ${nextPalette.name}.`);
    }
  }

  function handlePickColor(theme: CardThemeDefinition, colorId: string) {
    const nextPalette = setCardThemeColor(theme.id, colorId, theme.id === activeTheme);
    if (theme.id === activeTheme) {
      toast(`${theme.name} color: ${nextPalette.name}.`);
    }
  }

  function handleSelectFolderTheme(theme: FolderThemeDefinition) {
    const palette = getFolderThemePalette(theme.id, folderColors[theme.id]);
    const isChanging = theme.id !== activeFolderTheme;
    setFolderTheme(theme.id);
    if (isChanging) {
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    toast(`Pinned folder theme "${theme.name}" · ${palette.name}.`);
  }

  function handleCycleFolderColor(theme: FolderThemeDefinition, direction: -1 | 1) {
    const nextPalette = cycleFolderThemeColor(theme.id, direction);
    if (theme.id === activeFolderTheme) {
      toast(`${theme.name} folder color: ${nextPalette.name}.`);
    }
  }

  function handlePickFolderColor(theme: FolderThemeDefinition, colorId: string) {
    const nextPalette = setFolderThemeColor(theme.id, colorId, theme.id === activeFolderTheme);
    if (theme.id === activeFolderTheme) {
      toast(`${theme.name} folder color: ${nextPalette.name}.`);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Card Themes"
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
              Card Themes
            </h1>
            <p className="truncate text-[12px] text-[#98989f]">
              {section === "cards"
                ? `${activeDefinition.name} · ${activePalette.name} · ${CARD_THEMES.length} themes`
                : `${activeFolderDefinition.name} · ${activeFolderPalette.name} · ${FOLDER_THEMES.length} folder themes`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div
            role="tablist"
            aria-label="Theme target"
            className="inline-flex shrink-0 items-center rounded-xl border border-white/[0.1] bg-[#1f1f23] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={section === "cards"}
              onClick={() => handleSelectSection("cards")}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                section === "cards"
                  ? "bg-[#2f2f35] text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
                  : "text-[#98989f] hover:text-[#e5e5ea]"
              }`}
            >
              <Layers className="size-3.5 shrink-0" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "folders"}
              onClick={() => handleSelectSection("folders")}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                section === "folders"
                  ? "bg-[#2f2f35] text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
                  : "text-[#98989f] hover:text-[#e5e5ea]"
              }`}
            >
              <FolderIcon className="size-3.5 shrink-0" />
              <span>Folders</span>
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Preview layout"
            className="inline-flex shrink-0 items-center rounded-xl border border-white/[0.1] bg-[#1f1f23] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={previewMode === "grid"}
              onClick={() => setPreviewMode("grid")}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                previewMode === "grid"
                  ? "bg-[#2f2f35] text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
                  : "text-[#98989f] hover:text-[#e5e5ea]"
              }`}
            >
              <LayoutGrid className="size-3.5 shrink-0" />
              <span>Grid</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={previewMode === "list"}
              onClick={() => setPreviewMode("list")}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                previewMode === "list"
                  ? "bg-[#2f2f35] text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
                  : "text-[#98989f] hover:text-[#e5e5ea]"
              }`}
            >
              <List className="size-3.5 shrink-0" />
              <span>List</span>
            </button>
          </div>
        </div>
      </header>

      <main
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-12 sm:px-6 lg:px-8"
      >
        {section === "cards" ? (
          <div className="mx-auto max-w-5xl">
            <div className="mb-5 max-w-2xl">
              <p className="text-[14px] leading-relaxed text-[#b4b4bc]">
                Use the arrows or swatch strip on any card theme to cycle colors, then tap the card to pin and apply it across Main Page, Favorites, Folders, and Presets.
              </p>
            </div>

            {/* Pinned Active Card Theme at the top */}
            {(() => {
              const theme = activeDefinition;
              const palette = activePalette;
              const paletteIndex = Math.max(
                0,
                theme.palettes.findIndex((p) => p.id === palette.id),
              );
              return (
                <section aria-label="Pinned card theme" className="mb-7">
                  <div className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
                    <Pin className="size-3.5 shrink-0 fill-current" />
                    <span>Pinned</span>
                  </div>
                  <article className="flex flex-col overflow-hidden rounded-2xl border border-[#0a84ff] bg-[#181c22] shadow-[0_0_0_1px_rgba(10,132,255,0.4),0_18px_36px_-18px_rgba(10,132,255,0.35)] md:grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                    <div className="w-full border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5 md:border-r md:border-b-0">
                      <div
                        className={
                          previewMode === "grid"
                            ? "grid grid-cols-2 items-start gap-3.5"
                            : "flex flex-col gap-2"
                        }
                      >
                        {samples.map((sample) => (
                          <ThemePreviewCard
                            key={`pinned-${theme.id}-${sample.id}`}
                            themeId={theme.id}
                            palette={palette}
                            sample={sample}
                            previewMode={previewMode}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col justify-between">
                      <div className="flex-1 p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h2 className="text-[18px] font-semibold tracking-[-0.025em] text-white">
                              {theme.name}
                            </h2>
                            <p className="mt-0.5 text-[12px] text-[#98a6ba]">
                              {theme.tagline} · {theme.surfaceNote}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold whitespace-nowrap text-[#409cff]">
                            <Pin className="size-3.5 shrink-0 fill-current" />
                            <span>Active</span>
                          </span>
                        </div>
                        <p className="mt-3 text-[13.5px] leading-relaxed text-[#c3cbd8]">
                          {theme.description}
                        </p>
                      </div>

                      <ColorControls
                        themeName={theme.name}
                        palettes={theme.palettes}
                        palette={palette}
                        paletteIndex={paletteIndex}
                        pinned={true}
                        onCycle={(dir) => handleCycleColor(theme, dir)}
                        onPick={(colorId) => handlePickColor(theme, colorId)}
                      />
                    </div>
                  </article>
                </section>
              );
            })()}

            {/* Unpinned Card Themes */}
            <section aria-label="All other card themes">
              <p className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#8e8e93]">
                Other themes · {unpinnedThemes.length}
              </p>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:gap-6">
                {unpinnedThemes.map((theme) => {
                  const palette = getThemePalette(theme.id, colors[theme.id]);
                  const paletteIndex = Math.max(
                    0,
                    theme.palettes.findIndex((p) => p.id === palette.id),
                  );

                  return (
                    <article
                      key={theme.id}
                      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#17171a] transition-all hover:border-white/[0.24] hover:bg-[#1c1c20]"
                    >
                      <button
                        type="button"
                        aria-pressed={false}
                        onClick={() => handleSelectTheme(theme)}
                        className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff]"
                      >
                        <div className="w-full border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5">
                          <div
                            className={
                              previewMode === "grid"
                                ? "grid grid-cols-2 items-start gap-3.5"
                                : "flex flex-col gap-2"
                            }
                          >
                            {samples.map((sample) => (
                              <ThemePreviewCard
                                key={`${theme.id}-${sample.id}`}
                                themeId={theme.id}
                                palette={palette}
                                sample={sample}
                                previewMode={previewMode}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="flex w-full flex-1 flex-col justify-between p-4 pb-3 sm:p-5 sm:pb-3.5">
                          <div>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                                  {theme.name}
                                </h2>
                                <p className="mt-0.5 text-[12px] text-[#8e8e93]">
                                  {theme.tagline} · {theme.surfaceNote}
                                </p>
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold whitespace-nowrap text-[#787880] group-hover:text-[#c7c7cc]">
                                <span>Apply</span>
                              </span>
                            </div>
                            <p className="mt-2.5 text-[13px] leading-relaxed text-[#b4b4bc]">
                              {theme.description}
                            </p>
                          </div>
                        </div>
                      </button>

                      <ColorControls
                        themeName={theme.name}
                        palettes={theme.palettes}
                        palette={palette}
                        paletteIndex={paletteIndex}
                        onCycle={(dir) => handleCycleColor(theme, dir)}
                        onPick={(colorId) => handlePickColor(theme, colorId)}
                      />
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl">
            <div className="mb-5 max-w-2xl">
              <p className="text-[14px] leading-relaxed text-[#b4b4bc]">
                Folder themes change only your folders—cards keep their own theme. Pick a color from the full rainbow and pastel spectrum, then tap to pin it.
              </p>
            </div>

            {/* Pinned Active Folder Theme at the top */}
            {(() => {
              const theme = activeFolderDefinition;
              const palette = activeFolderPalette;
              const paletteIndex = Math.max(
                0,
                theme.palettes.findIndex((p) => p.id === palette.id),
              );
              return (
                <section aria-label="Pinned folder theme" className="mb-7">
                  <div className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#70b8ff]">
                    <Pin className="size-3.5 shrink-0 fill-current" />
                    <span>Pinned</span>
                  </div>
                  <article className="flex flex-col overflow-hidden rounded-2xl border border-[#0a84ff] bg-[#181c22] shadow-[0_0_0_1px_rgba(10,132,255,0.4),0_18px_36px_-18px_rgba(10,132,255,0.35)] md:grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                    <div className="flex w-full items-center border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5 md:border-r md:border-b-0">
                      <div
                        className={
                          previewMode === "grid"
                            ? "grid w-full grid-cols-2 items-start gap-3.5"
                            : "flex w-full flex-col gap-2.5"
                        }
                      >
                        {sampleFolders.map((folder) => (
                          <FolderThemePreviewCard
                            key={`pinned-folder-${theme.id}-${folder.id}`}
                            themeId={theme.id}
                            palette={palette}
                            folder={folder}
                            previewMode={previewMode}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col justify-between">
                      <div className="flex-1 p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h2 className="text-[18px] font-semibold tracking-[-0.025em] text-white">
                              {theme.name}
                            </h2>
                            <p className="mt-0.5 text-[12px] text-[#98a6ba]">
                              {theme.tagline} · {theme.surfaceNote}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold whitespace-nowrap text-[#409cff]">
                            <Pin className="size-3.5 shrink-0 fill-current" />
                            <span>Active</span>
                          </span>
                        </div>
                        <p className="mt-3 text-[13.5px] leading-relaxed text-[#c3cbd8]">
                          {theme.description}
                        </p>
                      </div>

                      <ColorControls
                        themeName={theme.name}
                        palettes={theme.palettes}
                        palette={palette}
                        paletteIndex={paletteIndex}
                        pinned={true}
                        onCycle={(dir) => handleCycleFolderColor(theme, dir)}
                        onPick={(colorId) => handlePickFolderColor(theme, colorId)}
                      />
                    </div>
                  </article>
                </section>
              );
            })()}

            {/* Unpinned Folder Themes */}
            <section aria-label="All other folder themes">
              <p className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#8e8e93]">
                Other folder themes · {unpinnedFolderThemes.length}
              </p>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:gap-6">
                {unpinnedFolderThemes.map((theme) => {
                  const palette = getFolderThemePalette(theme.id, folderColors[theme.id]);
                  const paletteIndex = Math.max(
                    0,
                    theme.palettes.findIndex((p) => p.id === palette.id),
                  );

                  return (
                    <article
                      key={theme.id}
                      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#17171a] transition-all hover:border-white/[0.24] hover:bg-[#1c1c20]"
                    >
                      <button
                        type="button"
                        aria-pressed={false}
                        onClick={() => handleSelectFolderTheme(theme)}
                        className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0a84ff]"
                      >
                        <div className="w-full border-b border-white/[0.08] bg-[#111113] p-4 sm:p-5">
                          <div
                            className={
                              previewMode === "grid"
                                ? "grid grid-cols-2 items-start gap-3.5"
                                : "flex flex-col gap-2.5"
                            }
                          >
                            {sampleFolders.map((folder) => (
                              <FolderThemePreviewCard
                                key={`folder-${theme.id}-${folder.id}`}
                                themeId={theme.id}
                                palette={palette}
                                folder={folder}
                                previewMode={previewMode}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="flex w-full flex-1 flex-col justify-between p-4 pb-3 sm:p-5 sm:pb-3.5">
                          <div>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                                  {theme.name}
                                </h2>
                                <p className="mt-0.5 text-[12px] text-[#8e8e93]">
                                  {theme.tagline} · {theme.surfaceNote}
                                </p>
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold whitespace-nowrap text-[#787880] group-hover:text-[#c7c7cc]">
                                <span>Apply</span>
                              </span>
                            </div>
                            <p className="mt-2.5 text-[13px] leading-relaxed text-[#b4b4bc]">
                              {theme.description}
                            </p>
                          </div>
                        </div>
                      </button>

                      <ColorControls
                        themeName={theme.name}
                        palettes={theme.palettes}
                        palette={palette}
                        paletteIndex={paletteIndex}
                        onCycle={(dir) => handleCycleFolderColor(theme, dir)}
                        onPick={(colorId) => handlePickFolderColor(theme, colorId)}
                      />
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>,
    document.body,
  );
}
