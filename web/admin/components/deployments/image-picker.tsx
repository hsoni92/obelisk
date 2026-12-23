"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, Clock, Download, Loader2, Lock, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ImageOption {
  ref: string;
  lastUpdated?: string;
  isPrivate?: boolean;
  pullCount?: number;
  description?: string;
}

function formatRelativeTime(iso?: string): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatPullCount(n?: number): string | null {
  if (!n || n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** Single searchable picker over every `image:tag` combination. */
export function ImagePicker({
  id,
  value,
  options,
  items,
  loading,
  onChange,
}: {
  id?: string;
  value: string;
  options: string[];
  items?: ImageOption[];
  loading: boolean;
  onChange: (ref: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const allItems = useMemo<ImageOption[]>(() => {
    if (items && items.length > 0) return items;
    return options.map((ref) => ({ ref }));
  }, [items, options]);

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return allItems
      .filter((o) => terms.every((t) => o.ref.toLowerCase().includes(t) || (o.description ?? "").toLowerCase().includes(t)))
      .slice(0, 200);
  }, [allItems, q]);

  // Nothing to browse (public image / listing unavailable): plain typed input.
  if (!loading && allItems.length === 0) {
    return (
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="ghcr.io/org/app:latest"
        autoFocus
      />
    );
  }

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
          id={id}
          type="button"
          className="field flex w-full items-center justify-between gap-2 text-left"
        >
          <span className={cn("truncate font-mono text-[13px]", !value && "font-sans text-muted-foreground")}>
            {value || (loading ? "Loading images…" : "Search images and tags")}
          </span>
          {loading ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul className="max-h-64 overflow-y-auto p-1.5" role="listbox">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-muted-foreground">
              No match.{" "}
              {q && (
                <button
                  type="button"
                  className="text-link hover:underline"
                  onClick={() => {
                    onChange(q.trim());
                    setOpen(false);
                  }}
                >
                  Use “{q.trim()}”
                </button>
              )}
            </li>
          ) : (
            filtered.map((item) => {
              const updated = formatRelativeTime(item.lastUpdated);
              const pulls = formatPullCount(item.pullCount);
              return (
                <li key={item.ref} role="option" aria-selected={item.ref === value}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(item.ref);
                      setOpen(false);
                    }}
                    className="flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-muted"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[13px]">{item.ref}</span>
                        {item.isPrivate && (
                          <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" />
                        )}
                      </div>
                      {(updated || pulls || item.description) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                          {updated && (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="size-2.5" /> {updated}
                            </span>
                          )}
                          {pulls && (
                            <span className="inline-flex items-center gap-1">
                              <Download className="size-2.5" /> {pulls}
                            </span>
                          )}
                          {item.description && (
                            <span className="truncate max-w-[260px]">{item.description}</span>
                          )}
                        </div>
                      )}
                    </div>
                    {item.ref === value && <Check className="mt-0.5 size-3.5 shrink-0" />}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
