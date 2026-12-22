"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useGetLLMMetricsQuery, useGetOpenRouterConfigQuery } from "@/lib/api";
import { capabilityLabel } from "@/lib/capabilities";
import type { LLMStats } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Activity, AlertTriangle, ChevronRight, X } from "lucide-react";
import * as React from "react";
import { ActivityChart } from "./llm-activity-chart";
import { activityRows, providerLabels, type ActivityView } from "./llm-activity-rows";
import { ActivityTable } from "./llm-activity-table";
import { fmtMs, fmtNum, fmtPct, servedPct, successPct } from "./llm-format";
import { RecentCalls } from "./llm-recent-calls";

const POLL_MS = 15_000;
const WINDOWS = [1, 6, 24];
const VIEWS: { id: ActivityView; label: string }[] = [
  { id: "route", label: "Route" },
  { id: "provider", label: "Provider" },
  { id: "model", label: "Model" },
];

const storeListeners = new Set<() => void>();

/** A remembered preference; null on the server and until one is chosen. */
function useStored(key: string): [string | null, (value: string) => void] {
  const value = React.useSyncExternalStore(
    (listener) => {
      storeListeners.add(listener);
      return () => storeListeners.delete(listener);
    },
    () => window.localStorage.getItem(key),
    () => null,
  );
  const set = React.useCallback(
    (next: string) => {
      window.localStorage.setItem(key, next);
      storeListeners.forEach((listener) => listener());
    },
    [key],
  );
  return [value, set];
}

/** The current time, ticking each second only while something counts down. */
function useCountdownNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function Tile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "bad" | "warn";
}) {
  return (
    <div className="rounded-xl bg-gradient-to-b from-muted/50 to-muted/10 p-3 ring-1 ring-border/60">
      <p className="text-eyebrow text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums leading-none",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warning",
        )}
      >
        {value}
      </p>
      <p className="mt-1 truncate text-[11px] text-muted-foreground" title={sub}>
        {sub}
      </p>
    </div>
  );
}

function Tiles({ stats, byRequest }: { stats: LLMStats; byRequest: boolean }) {
  const pct = byRequest ? servedPct(stats) : successPct(stats);
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Tile
        label={byRequest ? "Requests served" : "Success"}
        value={fmtPct(pct)}
        sub={
          byRequest
            ? `${fmtNum(stats.served)} of ${fmtNum(stats.requests)} requests`
            : `${fmtNum(stats.errors)} of ${fmtNum(stats.calls)} calls failed`
        }
        tone={pct === null ? undefined : pct < 95 ? "bad" : pct < 99 ? "warn" : undefined}
      />
      <Tile
        label="Latency p95"
        value={fmtMs(stats.p95_ms)}
        sub={`p50 ${fmtMs(stats.p50_ms)} · avg ${fmtMs(stats.avg_ms)}`}
        tone={stats.p95_ms >= 15_000 ? "warn" : undefined}
      />
      {stats.cost_usd > 0 ? (
        <Tile
          label="Cost"
          value={`$${stats.cost_usd < 0.01 ? stats.cost_usd.toPrecision(2) : stats.cost_usd.toFixed(2)}`}
          sub={`${fmtNum(stats.prompt_tokens + stats.completion_tokens)} tokens`}
        />
      ) : (
        <Tile
          label="Tokens"
          value={fmtNum(stats.prompt_tokens + stats.completion_tokens)}
          sub={`${fmtNum(stats.prompt_tokens)} in · ${fmtNum(stats.completion_tokens)} out`}
        />
      )}
      {byRequest ? (
        <Tile label="Retries" value={fmtNum(stats.retries)} sub="attempts moved to another target" />
      ) : (
        <Tile label="Calls" value={fmtNum(stats.calls)} sub="upstream attempts" />
      )}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={value}
      // Radix reports "" when the active item is pressed again; keep the choice.
      onValueChange={(v) => v && onChange(v as T)}
      className="flex rounded-full bg-muted p-0.5 ring-1 ring-border/60"
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.id} value={o.id} className="px-2.5 py-0.5 text-[11px] font-medium">
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** LLM gateway activity: one view switch drives the totals, chart, table and recent calls. */
export function LLMMetricsPanel({ className }: { className?: string }) {
  const [storedView, setStoredView] = useStored("llm-activity-view");
  const [storedWindow, setStoredWindow] = useStored("llm-activity-window");
  const [focus, setFocus] = React.useState<string | null>(null);
  const [capability, setCapability] = React.useState("");

  const windowHours = WINDOWS.includes(Number(storedWindow)) ? Number(storedWindow) : 24;
  const { data: config } = useGetOpenRouterConfigQuery();
  const routes = React.useMemo(() => config?.routes ?? [], [config?.routes]);
  const { data, isLoading, isError } = useGetLLMMetricsQuery(
    { window: windowHours, capability },
    { pollingInterval: POLL_MS },
  );
  const view: ActivityView =
    VIEWS.find((v) => v.id === storedView)?.id ?? (routes.length ? "route" : "provider");
  const now = useCountdownNow(!!data?.providers.some((p) => p.status === "cooling"));

  const title = (
    <div className="flex items-center gap-1.5">
      <Activity className="size-3.5 text-muted-foreground" aria-hidden />
      <h3 className="text-eyebrow text-muted-foreground">Activity</h3>
    </div>
  );

  if (!data || data.providers.length === 0) {
    return (
      <section aria-label="LLM gateway metrics" className={cn("p-4", className)}>
        {title}
        <p className="mt-3 text-[13px] text-muted-foreground">
          {isLoading
            ? "Loading…"
            : isError
              ? "Metrics unavailable: the gateway isn't running."
              : "Add a provider and send a request. Traffic, latency, tokens and errors appear here."}
        </p>
      </section>
    );
  }

  const rows = activityRows(data, view, routes, now);
  const focused = rows.find((r) => r.key === focus && r.stats.calls > 0);
  const byRequest = !focused || view === "route";
  const troubled = activityRows(data, "provider", routes, now).filter((r) => r.tone === "bad");
  const calls = focused
    ? data.recent.filter((c) =>
        view === "provider"
          ? c.p === focused.key
          : view === "model"
            ? (c.rm || c.m) === focused.key
            : (c.r ?? "") === focused.key,
      )
    : data.recent;

  function changeView(next: ActivityView) {
    setFocus(null);
    setStoredView(next);
  }

  return (
    <section aria-label="LLM gateway metrics" className={cn("p-4", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {title}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {(data.capabilities.length > 1 || capability) && (
            <Select
              value={capability || "all"}
              onValueChange={(v) => {
                setFocus(null);
                setCapability(v === "all" ? "" : v);
              }}
            >
              <SelectTrigger aria-label="Capability" className="h-7 w-auto gap-2 px-2.5 text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {[...new Set([...data.capabilities, ...(capability ? [capability] : [])])].map((c) => (
                  <SelectItem key={c} value={c}>
                    {capabilityLabel(c)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <span className="text-[11px] text-muted-foreground">View by</span>
          <Segmented label="View by" value={view} options={VIEWS} onChange={changeView} />
          <Segmented
            label="Time range"
            value={String(windowHours)}
            options={WINDOWS.map((h) => ({ id: String(h), label: `${h}h` }))}
            onChange={setStoredWindow}
          />
        </div>
      </div>

      <div className="mt-3 space-y-3">
        {troubled.length > 0 && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[12px] ring-1 ring-warning/30"
          >
            <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-warning" />
            <p className="min-w-0 flex-1 truncate">
              <span className="font-medium">{troubled[0].name}</span> · {troubled[0].state}
              {troubled.length > 1 && (
                <span className="text-muted-foreground"> · +{troubled.length - 1} more</span>
              )}
            </p>
            <button
              type="button"
              className="shrink-0 font-medium text-link hover:underline"
              onClick={() => {
                setStoredView("provider");
                setFocus(troubled[0].key);
              }}
            >
              Show
            </button>
          </div>
        )}

        {focused && (
          <nav aria-label="Focus" className="flex items-center gap-1 text-[12px]">
            <button type="button" className="text-link hover:underline" onClick={() => setFocus(null)}>
              All
            </button>
            <ChevronRight aria-hidden className="size-3 text-muted-foreground" />
            <span className="min-w-0 truncate font-medium">{focused.name}</span>
            <button
              type="button"
              aria-label="Clear focus"
              onClick={() => setFocus(null)}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </nav>
        )}

        <Tiles stats={focused?.stats ?? data.total} byRequest={byRequest} />

        <ActivityChart
          total={focused?.series ?? data.series}
          stack={
            focused
              ? undefined
              : rows
                  .filter((r) => r.stats.calls > 0)
                  .sort((a, b) => b.stats.calls - a.stats.calls)
                  .map((r) => ({ name: r.name, points: r.series }))
          }
          stepMinutes={data.bucket_minutes}
        />

        <ActivityTable
          // Sort, search and expansion belong to one view.
          key={view}
          rows={rows}
          noun={view}
          successLabel={view === "route" ? "Served" : "Success"}
          totalCalls={data.total.calls}
          stepMinutes={data.bucket_minutes}
          focus={focused?.key ?? null}
          onFocus={setFocus}
        />

        <RecentCalls calls={calls} labels={providerLabels(data)} scope={focused?.name} />
      </div>
    </section>
  );
}
