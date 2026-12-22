import type { PointerEvent as ReactPointerEvent } from "react";

type CardDepthOptions = {
  maxTilt?: number;
  parallax?: number;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function resetCardDepth(el: HTMLElement) {
  delete el.dataset.tilting;
  el.style.setProperty("--rx", "0deg");
  el.style.setProperty("--ry", "0deg");
  el.style.setProperty("--gx", "50%");
  el.style.setProperty("--gy", "50%");
  el.style.setProperty("--tx", "0px");
  el.style.setProperty("--ty", "0px");
  el.style.setProperty("--depth", "0");
}

export function cardDepthHandlers(options: CardDepthOptions = {}) {
  const maxTilt = options.maxTilt ?? 6;
  const parallax = options.parallax ?? 6;

  return {
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === "touch" || prefersReducedMotion()) return;
      const el = event.currentTarget;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const px = x * 2 - 1; // -1 to 1
      const py = y * 2 - 1; // -1 to 1

      el.dataset.tilting = "true";
      el.style.setProperty("--rx", `${(-py * maxTilt).toFixed(2)}deg`);
      el.style.setProperty("--ry", `${(px * maxTilt).toFixed(2)}deg`);
      el.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
      el.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
      el.style.setProperty("--tx", `${(-px * parallax).toFixed(2)}px`);
      el.style.setProperty("--ty", `${(-py * parallax).toFixed(2)}px`);
      el.style.setProperty("--depth", "1");
    },
    onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => {
      resetCardDepth(event.currentTarget);
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => {
      resetCardDepth(event.currentTarget);
    },
  };
}
