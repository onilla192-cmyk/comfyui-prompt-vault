import type { LoraSelection } from "./types";

export interface LoraPreset {
  id: string;
  name: string;
  defaultStrength: number;
}

export const LORA_PRESETS: LoraPreset[] = [
  { id: "mysticxxx-mmh3-v5", name: "MysticXXX_MMH3-V5", defaultStrength: 0.6 },
  { id: "nsfw-anime-h3-v16-step", name: "NSFW_ANIME_H3_V16-step...", defaultStrength: 0.8 },
  { id: "pika-h3-flex-turbo-4st", name: "pika_h3_flex_turbo_4st...", defaultStrength: 1.0 },
  { id: "motion-repair-v2", name: "Motion_Repair_V2", defaultStrength: 0.9 },
  { id: "cxy-kiss-v05", name: "cxy_kiss_v05", defaultStrength: 0.9 },
  { id: "crown-h3-true-pov-inte", name: "CROWN_H3_True_POV_Inte...", defaultStrength: 0.85 },
  { id: "mmh3-mpov", name: "MMH3-MPOV", defaultStrength: 0.85 },
  { id: "afterglow-h3-000001600", name: "Afterglow_H3_000001600", defaultStrength: 1.0 },
  { id: "restore-enhance-improv", name: "Restore_Enhance_Improv...", defaultStrength: 1.0 },
  { id: "kiss-tongue-roll-minim", name: "kiss-tongue-roll-minim...", defaultStrength: 1.0 },
  { id: "biaoqing-lora-v1-00000", name: "biaoqing_lora_v1_00000...", defaultStrength: 1.0 },
];

export function formatLoraStrength(value: number): string {
  const safe = Number.isFinite(value) ? value : 1;
  return safe.toFixed(2);
}

export function clampLoraStrength(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(2, Math.round(value * 100) / 100));
}

export function normalizeLoras(value: unknown): LoraSelection[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: LoraSelection[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as { id?: unknown; name?: unknown; strength?: unknown };
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "";
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "";
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const strength =
      typeof raw.strength === "number" ? clampLoraStrength(raw.strength) : 1;
    out.push({ id, name, strength });
  }
  return out;
}
