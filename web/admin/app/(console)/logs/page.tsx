"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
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

type LogsResponse = {
  records?: LogRecord[];
  components?: string[];
  has_more?: boolean;
  next_before_id?: number;
};

const PAGE_SIZE = 200;
const LOAD_MORE_THRESHOLD = 30;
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

function mergeUniqueRecords(
  existing: LogRecord[],
  incoming: LogRecord[],
  position: "prepend" | "append",
): LogRecord[] {
  if (incoming.length === 0) return existing;
  const seen = new Set<number>();
  for (const r of existing) seen.add(r.id);
  const fresh = incoming.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
  if (fresh.length === 0) return existing;
  return position === "prepend"
    ? [...fresh, ...existing]
    : [...existing, ...fresh];
}

export default function LogsPage() {
  const [records, setRecords] = useState<LogRecord[]>([]);
  const [components, setComponents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [live, setLive] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);

  const [selectedLevels, setSelectedLevels] = useState<string[]>([]);
  const [selectedComponents, setSelectedComponents] = useState<string[]>([]);
  const [since, setSince] = useState<string>("1h");
  const [search, setSearch] = useState<string>("");
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  const esRef = useRef<EventSource | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atTopRef = useRef(true);
  const nextBeforeIdRef = useRef<number | undefined>(undefined);
  const loadingMoreRef = useRef(false);
  const hasMoreRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  const filterParams = useMemo(() => {
    const p = new URLSearchParams();
    if (selectedLevels.length > 0) p.set("level", selectedLevels.join(","));
    if (selectedComponents.length > 0) {
      p.set("component", selectedComponents.join(","));
    }
    if (search.trim()) p.set("q", search.trim());
    if (since) p.set("since", since);
    return p.toString();
  }, [selectedLevels, selectedComponents, search, since]);

  const fetchLogs = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadingMore(false);
    loadingMoreRef.current = false;
    nextBeforeIdRef.current = undefined;
    try {
      const sep = filterParams ? "&" : "";
      const res = await fetch(
        `/api/v1/platform/logs?${filterParams}${sep}limit=${PAGE_SIZE}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!res.ok) return;
      const data = (await res.json()) as LogsResponse;
      const list = data.records ?? [];
      setRecords(list);
      setExpandedIds(new Set());
      setUnseenCount(0);
      const more = Boolean(data.has_more);
      setHasMore(more);
      hasMoreRef.current = more;
      nextBeforeIdRef.current =
        data.next_before_id ??
        (more && list.length > 0 ? list[list.length - 1].id : undefined);
      if (data.components) setComponents(data.components);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
        atTopRef.current = true;
      }
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [filterParams]);

  const loadMore = useCallback(async () => {
    const beforeId = nextBeforeIdRef.current;
    if (!hasMoreRef.current || loadingMoreRef.current || !beforeId) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const controller = abortRef.current;
    try {
      const sep = filterParams ? "&" : "";
      const res = await fetch(
        `/api/v1/platform/logs?${filterParams}${sep}limit=${PAGE_SIZE}&before_id=${beforeId}`,
        { cache: "no-store", signal: controller?.signal },
      );
      if (!res.ok) return;
      const data = (await res.json()) as LogsResponse;
      const list = data.records ?? [];
      const more = Boolean(data.has_more) && list.length > 0;
      setRecords((prev) => mergeUniqueRecords(prev, list, "append"));
      setHasMore(more);
      hasMoreRef.current = more;
      nextBeforeIdRef.current =
        data.next_before_id ??
        (more && list.length > 0 ? list[list.length - 1].id : undefined);
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [filterParams]);

  useEffect(() => {
    void fetchLogs();
    return () => {
      abortRef.current?.abort();
    };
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
        setRecords((prev) => mergeUniqueRecords(prev, [rec], "prepend"));
        if (!atTopRef.current) {
          setUnseenCount((c) => c + 1);
        }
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

  const rowVirtualizer = useVirtualizer({
    count: records.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 34,
    overscan: 16,
    getItemKey: (index) => records[index]?.id ?? index,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const lastVirtualIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

  // Trigger infinite scroll when approaching the end of the loaded records.
  useEffect(() => {
    if (
      !loading &&
      hasMore &&
      !loadingMore &&
      records.length > 0 &&
      lastVirtualIndex >= records.length - LOAD_MORE_THRESHOLD
    ) {
      void loadMore();
    }
  }, [lastVirtualIndex, records.length, hasMore, loadingMore, loading, loadMore]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const isAtTop = el.scrollTop <= 24;
    atTopRef.current = isAtTop;
    if (isAtTop) setUnseenCount(0);
  }, []);

  const jumpToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    atTopRef.current = true;
    setUnseenCount(0);
  }, []);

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
    <div className="flex min-h-[420px] flex-col gap-4 max-md:h-[calc(100dvh-9.5rem)] md:h-[calc(100dvh-6.25rem)]">
      <div className="shrink-0 space-y-4">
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
      </div>

      {/* Virtualized Log Stream */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-2.5">
            <span className="tabular-nums">
              {records.length.toLocaleString()}{" "}
              {records.length === 1 ? "entry" : "entries"}
              {hasMore ? "+" : ""}
            </span>
            {unseenCount > 0 ? (
              <button
                type="button"
                onClick={jumpToTop}
                className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[11px] font-medium text-ink-foreground transition-opacity hover:opacity-90"
              >
                <ArrowUp className="size-3" aria-hidden />
                {unseenCount.toLocaleString()} new
              </button>
            ) : null}
          </div>
          <span className="hidden sm:inline">
            Click any row to inspect attributes
          </span>
        </div>

        {loading ? (
          <div className="flex flex-1 flex-col gap-2 overflow-hidden p-4">
            {Array.from({ length: 10 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full shrink-0" />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <p className="text-sm font-medium text-foreground">
              No matching platform logs
            </p>
            <p className="text-xs text-muted-foreground">
              Adjust your severity, component, or time-window filters.
            </p>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain font-mono text-xs [overflow-anchor:none]"
          >
            <div
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {virtualItems.map((virtualRow) => {
                const rec = records[virtualRow.index];
                if (!rec) return null;
                const expanded = expandedIds.has(rec.id);
                const hasAttrs = rec.attrs && Object.keys(rec.attrs).length > 0;
                return (
                  <div
                    key={rec.id}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    className="absolute left-0 top-0 w-full border-b border-border/60 transition-colors hover:bg-muted/40"
                    style={{
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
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

            <div className="flex items-center justify-center gap-2 py-3 text-[11px] text-muted-foreground">
              {loadingMore ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  <span>Loading older logs…</span>
                </>
              ) : hasMore ? (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  className="hover:text-foreground"
                >
                  Load older logs
                </button>
              ) : (
                <span className="tabular-nums">
                  End of buffer · {records.length.toLocaleString()} loaded
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
