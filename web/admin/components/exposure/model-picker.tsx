"use client";

import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { X } from "lucide-react";

/**
 * Per-key model allowlist. Empty selection means every model is allowed, so the
 * picker says so explicitly rather than showing an empty field.
 */
export function ModelPicker({
  value,
  onChange,
  options,
  loading = false,
  error,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  options: readonly MultiSelectOption[];
  loading?: boolean;
  error?: string;
}) {
  // Keep selected ids visible even if the catalog no longer lists them (e.g. a retired model).
  const known = new Set(options.map((o) => o.value));
  const merged: MultiSelectOption[] = [
    ...options,
    ...value.filter((v) => !known.has(v)).map((v) => ({ value: v, label: v })),
  ];
  const labelFor = (id: string) =>
    merged.find((o) => o.value === id)?.label ?? id;

  return (
    <div className="space-y-2">
      <MultiSelect
        options={merged}
        value={value}
        onValueChange={onChange}
        placeholder={loading ? "Loading models…" : "All models"}
        noun="models"
        searchThreshold={0}
        capitalize={false}
        disabled={loading && options.length === 0}
        aria-label="Allowed models"
        className="h-9"
      />

      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          Couldn&apos;t load the model list: {error}
        </p>
      )}

      {value.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No selection: this key can use every model.
        </p>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              Only {value.length} model{value.length === 1 ? "" : "s"} visible
              to this key. Others are hidden and rejected.
            </span>
            <button
              type="button"
              onClick={() => onChange([])}
              className="shrink-0 font-medium text-link hover:underline"
            >
              Allow all
            </button>
          </div>
          <ul className="flex max-h-28 flex-wrap gap-1 overflow-y-auto" aria-label="Selected models">
            {value.map((id) => (
              <li
                key={id}
                title={labelFor(id)}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted py-0.5 pl-1.5 pr-0.5 font-mono text-[11px] ring-1 ring-border/60"
              >
                <span className="truncate">{id}</span>
                <button
                  type="button"
                  aria-label={`Remove ${id}`}
                  onClick={() => onChange(value.filter((v) => v !== id))}
                  className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
