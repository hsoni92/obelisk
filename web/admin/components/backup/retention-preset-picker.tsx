"use client";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Archive, Check, Shield, ShieldCheck } from "lucide-react";

export type RetentionPresetId = "light" | "standard" | "extended";

type PresetOption = {
  id: RetentionPresetId;
  title: string;
  tagline: string;
  recommended?: boolean;
  chips: string[];
  approx: string;
  icon: typeof Shield;
};

export const RETENTION_PRESETS: PresetOption[] = [
  {
    id: "light",
    title: "Light",
    tagline: "Minimal storage for non-critical services",
    chips: ["2 recent", "3 daily", "2 weekly"],
    approx: "~7 checkpoints",
    icon: Shield,
  },
  {
    id: "standard",
    title: "Standard",
    tagline: "Fast rollback & weekly safety net",
    recommended: true,
    chips: ["4 recent", "7 daily", "4 weekly"],
    approx: "~15 checkpoints",
    icon: ShieldCheck,
  },
  {
    id: "extended",
    title: "Extended",
    tagline: "Long-term history for production data",
    chips: ["6 recent", "14 daily", "6 weekly", "6 monthly"],
    approx: "~32 checkpoints",
    icon: Archive,
  },
];

export function normalizeRetentionPreset(
  raw?: string | null,
): RetentionPresetId {
  if (raw === "light" || raw === "extended") return raw;
  return "standard";
}

type Props = {
  value: RetentionPresetId;
  onChange: (preset: RetentionPresetId) => void;
  disabled?: boolean;
};

export function RetentionPresetPicker({ value, onChange, disabled }: Props) {
  return (
    <div
      className="grid gap-3 sm:grid-cols-3"
      role="radiogroup"
      aria-label="Backup retention preset"
    >
      {RETENTION_PRESETS.map((preset) => {
        const Icon = preset.icon;
        const selected = value === preset.id;
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(preset.id)}
            className={cn(
              "group relative flex flex-col gap-2 rounded-xl border p-3.5 text-left transition-all",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              "disabled:cursor-not-allowed disabled:opacity-60",
              selected
                ? "border-primary bg-primary/[0.04] shadow-sm ring-1 ring-primary/20"
                : "border-border bg-card hover:border-foreground/25 hover:bg-muted/30",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-lg border transition-colors",
                    selected
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-muted/50 text-muted-foreground group-hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold leading-none">
                      {preset.title}
                    </span>
                    {preset.recommended ? (
                      <Badge
                        variant={selected ? "info" : "outline"}
                        className="px-1.5 py-0 text-[10px] font-medium"
                      >
                        Recommended
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>
              <span
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/30",
                )}
              >
                {selected ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
              </span>
            </div>

            <p className="text-xs text-muted-foreground leading-snug">
              {preset.tagline}
            </p>

            <div className="mt-auto flex flex-wrap gap-1 pt-1">
              {preset.chips.map((chip) => (
                <span
                  key={chip}
                  className={cn(
                    "rounded-md border px-1.5 py-0.5 font-mono text-[10px]",
                    selected
                      ? "border-primary/20 bg-primary/5 text-foreground"
                      : "border-border bg-muted/40 text-muted-foreground",
                  )}
                >
                  {chip}
                </span>
              ))}
            </div>
            <span className="text-[11px] text-muted-foreground">
              {preset.approx} per service · auto-prunes R2/S3
            </span>
          </button>
        );
      })}
    </div>
  );
}
