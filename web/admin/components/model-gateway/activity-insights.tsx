"use client";

import type { ActivityView } from "@/components/exposure/llm-activity-rows";
import { fmtMs, fmtNum, fmtPct, KIND_LABEL, kindState } from "@/components/exposure/llm-format";
import { Badge } from "@/components/ui/badge";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { LLMMetricsResponse, LLMStats } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import * as React from "react";
import { Bar, BarChart, Cell, XAxis, YAxis } from "recharts";

export type Anomaly = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  view?: ActivityView;
  focusKey?: string;
};

/** Detect real, actionable anomalies from the current metrics window. */
export function detectAnomalies(data: LLMMetricsResponse): Anomaly[] {
  const out: Anomaly[] = [];

  // 1. Open or half-open circuits (provider-level and model-level).
  for (const p of data.providers) {
    if (p.status === "cooling") {
      const state = p.circuit_state === "half_open" ? "half-open probe" : "circuit open";
      out.push({
        id: `circuit-p-${p.id}`,
        severity: "critical",
        title: `${p.label}: ${state}`,
        detail: `${kindState(p.cooldown_reason)}${p.failures && p.failures > 1 ? ` · ${p.failures} consecutive failures` : ""}`,
        view: "provider",
        focusKey: p.id,
      });
    } else if (p.cooling_models?.length) {
      const first = p.cooling_models[0];
      out.push({
        id: `circuit-m-${p.id}`,
        severity: "warning",
        title: `${p.label}: ${p.cooling_models.length} model${p.cooling_models.length === 1 ? "" : "s"} skipped`,
        detail: `${first.model} (${KIND_LABEL[first.reason] ?? first.reason})${
          p.cooling_models.length > 1 ? ` +${p.cooling_models.length - 1} more` : ""
        }`,
        view: "provider",
        focusKey: p.id,
      });
    }
  }

  // 2. Error-rate spike in the most recent quarter of active buckets.
  const active = data.series.filter((p) => p.calls > 0);
  if (active.length >= 4) {
    const split = Math.max(1, Math.floor(active.length * 0.75));
    const base = active.slice(0, split);
    const tail = active.slice(split);

    const baseCalls = base.reduce((s, p) => s + p.calls, 0);
    const baseErrs = base.reduce((s, p) => s + p.errors, 0);
    const tailCalls = tail.reduce((s, p) => s + p.calls, 0);
    const tailErrs = tail.reduce((s, p) => s + p.errors, 0);

    const baseRate = baseCalls > 0 ? (baseErrs / baseCalls) * 100 : 0;
    const tailRate = tailCalls > 0 ? (tailErrs / tailCalls) * 100 : 0;

    if (tailCalls >= 3 && tailErrs >= 2 && (tailRate >= Math.max(15, baseRate * 2))) {
      out.push({
        id: "err-spike",
        severity: tailRate >= 40 ? "critical" : "warning",
        title: "Error rate spike",
        detail: `Recent ${fmtPct(tailRate)} vs earlier ${fmtPct(baseRate)} (${tailErrs}/${tailCalls} calls failed)`,
      });
    }

    // 3. Latency regression in recent buckets.
    const baseP95 =
      base.reduce((s, p) => s + p.p95_ms * p.calls, 0) / Math.max(1, baseCalls);
    const tailP95 =
      tail.reduce((s, p) => s + p.p95_ms * p.calls, 0) / Math.max(1, tailCalls);
    if (tailCalls >= 3 && baseP95 > 0 && tailP95 >= Math.max(2500, baseP95 * 2)) {
      out.push({
        id: "lat-regression",
        severity: "warning",
        title: "Latency regression",
        detail: `Recent p95 ~${fmtMs(Math.round(tailP95))} vs earlier ~${fmtMs(Math.round(baseP95))}`,
      });
    }
  }

  // 4. High retry / failover ratio.
  if (data.total.requests >= 5 && data.total.retries > 0) {
    const retryPct = (data.total.retries / data.total.requests) * 100;
    if (retryPct >= 15) {
      out.push({
        id: "retry-storm",
        severity: retryPct >= 35 ? "critical" : "warning",
        title: "Elevated failovers",
        detail: `${fmtNum(data.total.retries)} retries across ${fmtNum(data.total.requests)} requests (${fmtPct(retryPct)})`,
      });
    }
  }

  return out;
}

export function AnomalyStrip({
  data,
  windowHours,
  onFocus,
}: {
  data: LLMMetricsResponse;
  windowHours: number;
  onFocus: (view: ActivityView, key: string) => void;
}) {
  const anomalies = React.useMemo(() => detectAnomalies(data), [data]);

  if (anomalies.length === 0) {
    if (data.total.calls === 0) {
      return (
        <div className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground ring-1 ring-border/60">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
          <span className="font-medium text-foreground">Anomaly monitoring active</span>
          <span>· waiting for requests in the last {windowHours}h</span>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2 rounded-xl bg-success-tint/50 px-3 py-2 text-[12px] text-success ring-1 ring-success/20">
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium">No anomalies detected</span>
        <span className="text-success/80">
          · traffic, latency, and circuits look healthy in the last {windowHours}h
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label="Detected anomalies"
      className="space-y-1.5"
    >
      {anomalies.slice(0, 4).map((a) => {
        const Icon =
          a.id === "lat-regression"
            ? Clock
            : a.id === "retry-storm"
              ? RefreshCw
              : a.id === "err-spike"
                ? TrendingUp
                : a.severity === "critical"
                  ? ShieldAlert
                  : AlertTriangle;
        return (
          <div
            key={a.id}
            className={cn(
              "flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-[12px] ring-1",
              a.severity === "critical"
                ? "bg-destructive/10 text-destructive ring-destructive/25"
                : "bg-warning/10 text-foreground ring-warning/30",
            )}
          >
            <Icon
              className={cn(
                "size-3.5 shrink-0",
                a.severity === "critical" ? "text-destructive" : "text-warning",
              )}
              aria-hidden
            />
            <span className="font-medium">{a.title}</span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                a.severity === "critical" ? "text-destructive/80" : "text-muted-foreground",
              )}
            >
              {a.detail}
            </span>
            {a.view && a.focusKey && (
              <button
                type="button"
                onClick={() => onFocus(a.view!, a.focusKey!)}
                className="shrink-0 font-medium text-link hover:underline"
              >
                Inspect
              </button>
            )}
          </div>
        );
      })}
      {anomalies.length > 4 && (
        <p className="px-1 text-[11px] text-muted-foreground">
          +{anomalies.length - 4} more alert{anomalies.length - 4 === 1 ? "" : "s"} in the table below.
        </p>
      )}
    </div>
  );
}

const KIND_COLOR: Record<string, string> = {
  rate_limit: "var(--warning)",
  not_found: "var(--violet)",
  server: "var(--destructive)",
  timeout: "var(--amber)",
  auth: "var(--destructive)",
  quota: "var(--destructive)",
  network: "var(--cyan)",
  client: "var(--chart-4)",
};

export function DiagnosticsRow({
  stats,
  data,
  onFocusProvider,
}: {
  stats: LLMStats;
  data: LLMMetricsResponse;
  onFocusProvider: (id: string) => void;
}) {
  const errorEntries = React.useMemo(
    () =>
      Object.entries(stats.error_kinds ?? {})
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([kind, count]) => ({
          kind,
          label: KIND_LABEL[kind] ?? kind,
          count,
          color: KIND_COLOR[kind] ?? "var(--destructive)",
        })),
    [stats.error_kinds],
  );

  const latencyBars = React.useMemo(
    () =>
      data.providers
        .filter((p) => p.calls > 0)
        .sort((a, b) => b.p95_ms - a.p95_ms)
        .slice(0, 6)
        .map((p) => ({
          id: p.id,
          name: p.label.length > 18 ? `${p.label.slice(0, 17)}…` : p.label,
          fullName: p.label,
          p95: p.p95_ms,
          errRate: p.error_rate,
          color:
            p.status === "cooling" || p.error_rate >= 20
              ? "var(--destructive)"
              : p.p95_ms >= 10_000 || p.error_rate >= 5
                ? "var(--warning)"
                : "var(--success)",
        })),
    [data.providers],
  );

  const totalErrCount = errorEntries.reduce((s, e) => s + e.count, 0);
  const latencyConfig: ChartConfig = {
    p95: { label: "Latency p95", color: "var(--link)" },
  };
  const errorConfig: ChartConfig = {
    count: { label: "Occurrences", color: "var(--destructive)" },
  };

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {/* Error taxonomy card */}
      <div className="rounded-xl bg-gradient-to-b from-muted/45 to-muted/10 p-3.5 ring-1 ring-border/60">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-eyebrow text-muted-foreground">Error breakdown</h4>
          {totalErrCount > 0 ? (
            <Badge variant="default" className="tabular-nums text-[10px]">
              {fmtNum(totalErrCount)} total
            </Badge>
          ) : (
            <Badge variant="success" className="text-[10px]">
              0 errors
            </Badge>
          )}
        </div>

        {errorEntries.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center text-center text-[12px] text-muted-foreground">
            <CheckCircle2 className="mb-1.5 size-5 text-success/80" aria-hidden />
            No failed attempts in this window.
          </div>
        ) : (
          <ChartContainer config={errorConfig} className="!aspect-auto h-40 w-full">
            <BarChart
              data={errorEntries}
              layout="vertical"
              margin={{ left: 4, right: 16, top: 4, bottom: 0 }}
            >
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="label"
                width={86}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              />
              <ChartTooltip
                cursor={{ fill: "var(--foreground)", fillOpacity: 0.04 }}
                content={<ChartTooltipContent />}
              />
              <Bar dataKey="count" radius={[0, 6, 6, 0]} maxBarSize={18}>
                {errorEntries.map((entry) => (
                  <Cell key={entry.kind} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </div>

      {/* Latency hotspot comparison card */}
      <div className="rounded-xl bg-gradient-to-b from-muted/45 to-muted/10 p-3.5 ring-1 ring-border/60">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-eyebrow text-muted-foreground">Latency hotspots (p95)</h4>
          <span className="text-[10px] text-muted-foreground">Click a bar to focus</span>
        </div>

        {latencyBars.length === 0 ? (
          <div className="flex h-36 items-center justify-center text-[12px] text-muted-foreground">
            No provider latency samples yet.
          </div>
        ) : (
          <ChartContainer config={latencyConfig} className="!aspect-auto h-40 w-full">
            <BarChart
              data={latencyBars}
              layout="vertical"
              margin={{ left: 4, right: 16, top: 4, bottom: 0 }}
            >
              <XAxis
                type="number"
                hide
              />
              <YAxis
                type="category"
                dataKey="name"
                width={108}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              />
              <ChartTooltip
                cursor={{ fill: "var(--foreground)", fillOpacity: 0.04 }}
                content={({ active, payload }) => {
                  const row = active ? payload?.[0]?.payload : undefined;
                  if (!row) return null;
                  return (
                    <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[11px] shadow-rb-2">
                      <p className="font-medium text-foreground">{row.fullName}</p>
                      <p className="font-mono text-muted-foreground">
                        p95: {fmtMs(Number(row.p95))} · errors: {fmtPct(Number(row.errRate))}
                      </p>
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="p95"
                radius={[0, 6, 6, 0]}
                maxBarSize={18}
                className="cursor-pointer"
                onClick={(entry) => {
                  if (entry?.id) onFocusProvider(String(entry.id));
                }}
              >
                {latencyBars.map((entry) => (
                  <Cell key={entry.id} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </div>
    </div>
  );
}
