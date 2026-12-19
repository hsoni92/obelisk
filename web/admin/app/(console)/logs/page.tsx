"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type LogRecord = {
  id: number;
  at: string;
  level: string;
  component: string;
  message: string;
  attrs?: Record<string, unknown>;
};

const LEVELS = ["ERROR", "WARN", "INFO", "DEBUG"] as const;
const TIME_WINDOWS = [
  { id: "15m", label: "15m" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "", label: "All" },
] as const;

function levelTone(level: string): string {
  switch (level.toUpperCase()) {
    case "ERROR":
      return "border-destructive/30 bg-destructive/10 text-destructive";
    case "WARN":
      return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400";
    case "DEBUG":
      return "border-border bg-muted text-muted-foreground";
    default:
      return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function LogsPage() {
  const [records, setRecords] = useState<LogRecord[]>([]);
  const [components, setComponents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(true);

  const [selectedLevels, setSelectedLevels] = useState<string[]>([]);
  const [selectedComponents, setSelectedComponents] = useState<string[]>([]);
  const [since, setSince] = useState<string>("1h");
  const [search, setSearch] = useState<string>("");
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  const esRef = useRef<EventSource | null>(null);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    if (selectedLevels.length > 0) p.set("level", selectedLevels.join(","));
    if (selectedComponents.length > 0) {
      p.set("component", selectedComponents.join(","));
    }
    if (search.trim()) p.set("q", search.trim());
    if (since) p.set("since", since);
    p.set("limit", "300");
    return p.toString();
  }, [selectedLevels, selectedComponents, search, since]);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/platform/logs?${queryParams}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        records?: LogRecord[];
        components?: string[];
      };
      setRecords(data.records ?? []);
      if (data.components) setComponents(data.components);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    setLoading(true);
    void fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (!live) return;

    const p = new URLSearchParams();
    if (selectedLevels.length > 0) p.set("level", selectedLevels.join(","));
    if (selectedComponents.length > 0) {
      p.set("component", selectedComponents.join(","));
    }
    if (search.trim()) p.set("q", search.trim());

    const es = new EventSource(`/api/v1/platform/logs/stream?${p.toString()}`);
    esRef.current = es;
    es.onmessage = (ev) => {
      try {
        const rec = JSON.parse(ev.data) as LogRecord;
        setRecords((prev) => [rec, ...prev].slice(0, 500));
        setComponents((prev) =>
          prev.includes(rec.component)
            ? prev
            : [...prev, rec.component].sort(),
        );
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      es.close();
      esRef.current = null;
    };
  }, [live, selectedLevels, selectedComponents, search]);

  const toggleLevel = (lvl: string) => {
    setSelectedLevels((prev) =>
      prev.includes(lvl) ? prev.filter((l) => l !== lvl) : [...prev, lvl],
    );
  };

  const toggleComponent = (comp: string) => {
    setSelectedComponents((prev) =>
      prev.includes(comp) ? prev.filter((c) => c !== comp) : [...prev, comp],
    );
  };

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearFilters = () => {
    setSelectedLevels([]);
    setSelectedComponents([]);
    setSearch("");
    setSince("1h");
  };

  const downloadJsonl = () => {
    const body = records.map((r) => JSON.stringify(r)).join("\n");
    const blob = new Blob([body], { type: "application/x-ndjson" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `obelisk-platform-logs-${new Date().toISOString()}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasActiveFilters =
    selectedLevels.length > 0 ||
    selectedComponents.length > 0 ||
    search.trim().length > 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        section="logs"
        action={
          <div className="flex items-center gap-2">
            <Button
              variant={live ? "default" : "outline"}
              size="sm"
              onClick={() => setLive((v) => !v)}
              className="gap-1.5"
            >
              {live ? (
                <>
                  <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
                  <Pause className="size-3.5" />
                  Live
                </>
              ) : (
                <>
                  <Play className="size-3.5" />
                  Paused
                </>
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void fetchLogs()}
              className="gap-1.5"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={downloadJsonl}
              disabled={records.length === 0}
              className="gap-1.5"
            >
              <Download className="size-3.5" />
              Export
            </Button>
          </div>
        }
      />

      {/* Granular Filter Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter messages, components, or attributes…"
              className="h-8 pl-8 pr-8 text-sm"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            {LEVELS.map((lvl) => {
              const active = selectedLevels.includes(lvl);
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => toggleLevel(lvl)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                    active
                      ? levelTone(lvl)
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {lvl}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            {TIME_WINDOWS.map((tw) => (
              <button
                key={tw.label}
                type="button"
                onClick={() => setSince(tw.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                  since === tw.id
                    ? "bg-ink text-ink-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {tw.label}
              </button>
            ))}
          </div>

          {hasActiveFilters ? (
            <Button
              variant="outline"
              size="sm"
              onClick={clearFilters}
              className="h-8 px-2 text-xs text-muted-foreground"
            >
              Reset
            </Button>
          ) : null}
        </div>

        {components.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
            <span className="mr-1 text-xs font-medium text-muted-foreground">
              Component:
            </span>
            {components.map((comp) => {
              const active = selectedComponents.includes(comp);
              return (
                <button
                  key={comp}
                  type="button"
                  onClick={() => toggleComponent(comp)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                    active
                      ? "border-ink bg-ink text-ink-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {comp}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Log Stream */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {records.length} {records.length === 1 ? "entry" : "entries"}
          </span>
          <span>Click any row to inspect attributes</span>
        </div>

        {loading ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full" />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
            <p className="text-sm font-medium text-foreground">
              No matching platform logs
            </p>
            <p className="text-xs text-muted-foreground">
              Adjust your severity, component, or time-window filters.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border/60 font-mono text-xs">
            {records.map((rec) => {
              const expanded = expandedIds.has(rec.id);
              const hasAttrs = rec.attrs && Object.keys(rec.attrs).length > 0;
              return (
                <div
                  key={rec.id}
                  className="transition-colors hover:bg-muted/40"
                >
                  <button
                    type="button"
                    onClick={() => hasAttrs && toggleExpand(rec.id)}
                    className={cn(
                      "flex w-full items-start gap-2.5 px-3.5 py-2 text-left",
                      hasAttrs ? "cursor-pointer" : "cursor-default",
                    )}
                  >
                    <span className="mt-0.5 w-3.5 shrink-0 text-muted-foreground">
                      {hasAttrs ? (
                        expanded ? (
                          <ChevronDown className="size-3.5" />
                        ) : (
                          <ChevronRight className="size-3.5" />
                        )
                      ) : null}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatTime(rec.at)}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "h-5 shrink-0 px-1.5 font-mono text-[10px]",
                        levelTone(rec.level),
                      )}
                    >
                      {rec.level}
                    </Badge>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground">
                      {rec.component}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-foreground">
                      {rec.message}
                    </span>
                  </button>
                  {expanded && hasAttrs ? (
                    <pre className="mx-9 mb-2.5 overflow-x-auto rounded-lg border border-border bg-background p-2.5 text-[11px] text-muted-foreground">
                      {JSON.stringify(rec.attrs, null, 2)}
                    </pre>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
