"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Single searchable picker over every `image:tag` combination. */
export function ImagePicker({
  id,
  value,
  options,
  loading,
  onChange,
}: {
  id?: string;
  value: string;
  options: string[];
  loading: boolean;
  onChange: (ref: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return options.filter((o) => terms.every((t) => o.toLowerCase().includes(t))).slice(0, 200);
  }, [options, q]);

  // Nothing to browse (public image / listing unavailable): plain typed input.
  if (!loading && options.length === 0) {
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
            filtered.map((o) => (
              <li key={o} role="option" aria-selected={o === value}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(o);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left font-mono text-[13px] hover:bg-muted"
                >
                  <span className="truncate">{o}</span>
                  {o === value && <Check className="size-3.5 shrink-0" />}
                </button>
              </li>
            ))
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
