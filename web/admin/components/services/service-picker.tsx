"use client";

import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { Check, ChevronDown, Search, ShieldCheck, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type ServiceOption = {
  id: string;
  label: string;
  desc: string;
  category: string;
  icon: LucideIcon;
  dr?: boolean;
};

/** Accent per category: tinted icon tile that works on light and dark. */
const ACCENT: Record<string, string> = {
  Databases: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  "Vector & search": "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  "Object storage": "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  "Cache & messaging": "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  "Dev tools": "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  Metering: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
};
const accent = (c: string) => ACCENT[c] ?? "bg-muted text-muted-foreground";

function IconTile({ o, size = "md" }: { o: ServiceOption; size?: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl",
        size === "md" ? "size-9" : "size-7 rounded-lg",
        accent(o.category),
      )}
    >
      <o.icon className={size === "md" ? "size-[18px]" : "size-4"} aria-hidden />
    </span>
  );
}

/** Searchable, category-grouped service select with icons and descriptions. */
export function ServicePicker({
  value,
  options,
  categoryOrder,
  onChange,
}: {
  value: string;
  options: ServiceOption[];
  categoryOrder: string[];
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const selected = options.find((o) => o.id === value);

  const groups = React.useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (o: ServiceOption) =>
      terms.every((t) => `${o.label} ${o.id} ${o.desc} ${o.category}`.toLowerCase().includes(t));
    return categoryOrder
      .map((category) => ({ category, items: options.filter((o) => o.category === category && match(o)) }))
      .filter((g) => g.items.length > 0);
  }, [q, options, categoryOrder]);

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Service type"
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-muted px-3.5 py-2.5 text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:ring-2 data-[state=open]:ring-ring"
        >
          {selected ? (
            <>
              <IconTile o={selected} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium">{selected.label}</span>
                  <span className="text-[11px] text-muted-foreground">{selected.category}</span>
                </span>
                <span className="block truncate text-xs text-muted-foreground">{selected.desc}</span>
              </span>
            </>
          ) : (
            <span className="flex-1 text-sm text-muted-foreground">Select a service…</span>
          )}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search services, e.g. vector, queue, S3…"
            aria-label="Search services"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="max-h-[22rem] overflow-y-auto p-1.5" role="listbox" aria-label="Services">
          {groups.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">No service matches “{q}”</p>
          ) : (
            groups.map((g) => (
              <div key={g.category} role="group" aria-label={g.category} className="pb-1">
                <p className="sticky top-0 z-10 flex items-center gap-2 bg-popover/95 px-2.5 pb-1 pt-2 text-eyebrow text-muted-foreground backdrop-blur">
                  {g.category}
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{g.items.length}</span>
                </p>
                {g.items.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    role="option"
                    aria-selected={o.id === value}
                    onClick={() => {
                      onChange(o.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:bg-muted",
                      o.id === value && "bg-muted",
                    )}
                  >
                    <IconTile o={o} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2">
                        <span className="text-sm font-medium">{o.label}</span>
                        {o.dr && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-success-tint px-1.5 py-0.5 text-[10px] font-medium text-success">
                            <ShieldCheck className="size-3" aria-hidden /> DR
                          </span>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{o.desc}</span>
                    </span>
                    {o.id === value && <Check className="mt-1 size-4 shrink-0" aria-hidden />}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
