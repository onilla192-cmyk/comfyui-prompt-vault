import { useEffect } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, ChevronDown, ChevronUp, Minimize2 } from "lucide-react";
import {
  LORA_PRESETS,
  clampLoraStrength,
  formatLoraStrength,
} from "@/lib/vault/lora-models";
import type { LoraSelection } from "@/lib/vault/types";

interface LoraPickerPageProps {
  selected: LoraSelection[];
  onChange: (next: LoraSelection[]) => void;
  onClose: () => void;
}

export function LoraPickerPage({ selected, onChange, onClose }: LoraPickerPageProps) {
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const selectedMap = new Map(selected.map((entry) => [entry.id, entry]));

  function togglePreset(id: string, name: string, defaultStrength: number) {
    if (selectedMap.has(id)) {
      onChange(selected.filter((entry) => entry.id !== id));
    } else {
      const next = [...selected, { id, name, strength: defaultStrength }];
      // Preserve screenshot order for predictability
      const order = new Map(LORA_PRESETS.map((preset, index) => [preset.id, index]));
      next.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
      onChange(next);
    }
  }

  function updateStrength(id: string, name: string, nextStrength: number) {
    const clamped = clampLoraStrength(nextStrength);
    if (!selectedMap.has(id)) {
      const next = [...selected, { id, name, strength: clamped }];
      const order = new Map(LORA_PRESETS.map((preset, index) => [preset.id, index]));
      next.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
      onChange(next);
      return;
    }
    onChange(
      selected.map((entry) => (entry.id === id ? { ...entry, strength: clamped } : entry)),
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="LoRA Models"
      className="fixed inset-0 z-50 flex flex-col bg-[#161618] text-[#f5f5f7]"
    >
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#1c1c1e]/95 px-3.5 backdrop-blur-md sm:px-6">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/[0.11] bg-[#262629] px-3.5 text-[13px] font-semibold text-[#f5f5f7] transition-colors hover:bg-[#303034]"
        >
          <Minimize2 className="size-4 text-[#98989f]" />
          <span>Done</span>
        </button>

        <span className="inline-flex min-w-0 items-center gap-2 text-[14px] font-semibold text-[#e5e5ea]">
          <BookOpen className="size-4 shrink-0 text-[#409cff]" />
          <span className="truncate">LoRA Models</span>
        </span>

        <div className="flex shrink-0 items-center gap-2">
          {selected.length > 0 ? (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-xl border border-white/[0.11] bg-[#262629] px-3 text-[13px] font-medium text-[#d1d1d6] transition-colors hover:bg-[#303034] hover:text-white"
            >
              Clear ({selected.length})
            </button>
          ) : (
            <span className="w-[72px] text-right text-[12px] tabular-nums text-[#7c7c82]">
              0 selected
            </span>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="mx-auto w-full max-w-2xl">
          <div className="mb-5">
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-white sm:text-[22px]">
              What LoRA models were used for this generation?
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#98989f]">
              Select any models below to display them as tags underneath the Hooked Prompts bar.
            </p>
          </div>

          <div className="space-y-2">
            {LORA_PRESETS.map((preset) => {
              const activeEntry = selectedMap.get(preset.id);
              const isSelected = Boolean(activeEntry);
              const strength = activeEntry ? activeEntry.strength : preset.defaultStrength;

              return (
                <div
                  key={preset.id}
                  className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors sm:gap-3 sm:px-3 ${
                    isSelected
                      ? "border-[#0a84ff]/50 bg-[#1e2633] shadow-[inset_0_0_0_1px_rgba(10,132,255,0.18)]"
                      : "border-white/[0.08] bg-[#1e1e21] hover:border-white/[0.16] hover:bg-[#232327]"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      togglePreset(preset.id, preset.name, preset.defaultStrength)
                    }
                    className="flex min-h-[38px] min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 text-left focus-visible:outline-2 focus-visible:outline-[#0a84ff]"
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-5 shrink-0 place-items-center rounded-md border transition-colors ${
                        isSelected
                          ? "border-[#0a84ff] bg-[#0a84ff] text-white"
                          : "border-white/[0.2] bg-[#161618] text-transparent"
                      }`}
                    >
                      <Check className="size-3.5 stroke-[2.75]" />
                    </span>
                    <span
                      className={`min-w-0 truncate font-mono text-[13px] sm:text-[13.5px] ${
                        isSelected ? "font-semibold text-white" : "text-[#98989f]"
                      }`}
                      title={preset.name}
                    >
                      {preset.name}
                    </span>
                  </button>

                  {/* Strength Control matching screenshot */}
                  <div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-white/[0.12] bg-[#141416]">
                    <span
                      className={`w-[52px] select-none px-2 py-1.5 text-center font-mono text-[13px] tabular-nums ${
                        isSelected ? "font-semibold text-white" : "text-[#7c7c82]"
                      }`}
                    >
                      {formatLoraStrength(strength)}
                    </span>
                    <div className="flex flex-col border-l border-white/[0.1]">
                      <button
                        type="button"
                        aria-label={`Increase ${preset.name} strength`}
                        onClick={() =>
                          updateStrength(preset.id, preset.name, strength + 0.05)
                        }
                        className="grid h-[18px] w-6 place-items-center text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-white"
                      >
                        <ChevronUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Decrease ${preset.name} strength`}
                        onClick={() =>
                          updateStrength(preset.id, preset.name, strength - 0.05)
                        }
                        className="grid h-[18px] w-6 place-items-center border-t border-white/[0.08] text-[#98989f] transition-colors hover:bg-white/[0.08] hover:text-white"
                      >
                        <ChevronDown className="size-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>,
    document.body,
  );
}
