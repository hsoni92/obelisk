"use client";

import { fmtMs, fmtNum, fmtPct, fmtTime } from "@/components/exposure/llm-format";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
} from "@/components/ui/chart";
import type { LLMMetricsResponse } from "@/lib/types";
import { cn } from "@/lib/utils";
import * as React from "react";
import {
  Cell,
  Pie,
  PieChart,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";

const SLICE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--link)",
  "var(--violet)",
  "var(--chart-4)",
];

type ShareMode = "tokens" | "cost";

function heatColor(calls: number, errors: number): string {
  if (calls === 0) return "bg-muted/50";
  if (errors === 0) return "bg-success/25";
  const rate = (errors / calls) * 100;
  if (rate < 10) return "bg-warning/35";
  if (rate < 30) return "bg-warning/75";
  return "bg-destructive/80";
}

/**
 * Deeper visual analytics for the Activity tab:
 * - Token / cost share donut chart
 * - Throughput vs. p95 latency scatter plot
 * - Provider × time-bucket error heatmap
 */
export function DeepAnalyticsRow({
  data,
  stepMinutes,
  onFocusProvider,
}: {
  data: LLMMetricsResponse;
  stepMinutes: number;
  onFocusProvider: (id: string) => void;
}) {
  const hasCost = data.total.cost_usd > 0;
  const [shareMode, setShareMode] = React.useState<ShareMode>(hasCost ? "cost" : "tokens");
  const mode: ShareMode = shareMode === "cost" && !hasCost ? "tokens" : shareMode;

  const shareSlices = React.useMemo(() => {
    const active = data.providers
      .map((p) => ({
        id: p.id,
        name: p.label,
        value: mode === "cost" ? p.cost_usd : p.prompt_tokens + p.completion_tokens,
      }))
      .filter((p) => p.value > 0)
      .sort((a, b) => b.value - a.value);

    const top = active.slice(0, 5);
    const rest = active.slice(5);
    const restSum = rest.reduce((s, x) => s + x.value, 0);
    const combined =
      restSum > 0 ? [...top, { id: "__other", name: "Other", value: restSum }] : top;
    return combined.map((item, idx) => ({
      ...item,
      color: SLICE_COLORS[idx % SLICE_COLORS.length],
    }));
  }, [data.providers, mode]);

  const shareTotal = shareSlices.reduce((s, x) => s + x.value, 0);
  const donutConfig: ChartConfig = Object.fromEntries(
    shareSlices.map((s) => [s.name, { label: s.name, color: s.color }]),
  );

  const scatterPoints = React.useMemo(
    () =>
      data.providers
        .filter((p) => p.calls > 0)
        .map((p) => ({
          id: p.id,
          name: p.label,
          calls: p.calls,
          p95: p.p95_ms,
          errRate: p.error_rate,
          // Bubble area encodes error rate (min size keeps healthy nodes readable).
          size: Math.max(40, Math.min(260, 40 + p.error_rate * 4)),
          color:
            p.status === "cooling" || p.error_rate >= 20
              ? "var(--destructive)"
              : p.p95_ms >= 10_000 || p.error_rate >= 5
                ? "var(--warning)"
                : "var(--success)",
        })),
    [data.providers],
  );

  const scatterConfig: ChartConfig = {
    p95: { label: "p95 latency", color: "var(--link)" },
  };

  const heatmapProviders = React.useMemo(
    () =>
      data.providers
        .filter((p) => p.calls > 0)
        .sort((a, b) => b.errors - a.errors || b.calls - a.calls)
        .slice(0, 8),
    [data.providers],
  );

  // Sample up to 24 columns so cells stay legible across 1h/6h/24h windows.
  const bucketCount = data.series.length;
  const colStep = Math.max(1, Math.ceil(bucketCount / 24));
  const heatColumns = React.useMemo(() => {
    const cols: { index: number; label: string }[] = [];
    for (let i = 0; i < bucketCount; i += colStep) {
      cols.push({ index: i, label: fmtTime(data.series[i]!.t, stepMinutes) });
    }
    return cols;
  }, [bucketCount, colStep, data.series, stepMinutes]);

  const formatShareValue = (val: number) =>
    mode === "cost"
      ? `$${val < 0.01 ? val.toPrecision(2) : val.toFixed(2)}`
      : fmtNum(Math.round(val));

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        {/* Token / Cost share donut */}
        <div className="rounded-xl bg-gradient-to-b from-muted/45 to-muted/10 p-3.5 ring-1 ring-border/60">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-eyebrow text-muted-foreground">
              {mode === "cost" ? "Cost share" : "Token share"}
            </h4>
            {hasCost && (
              <div className="flex gap-1">
                {(["tokens", "cost"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setShareMode(m)}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-medium capitalize transition-colors",
                      mode === m
                        ? "bg-ink text-ink-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>

          {shareSlices.length === 0 ? (
            <div className="flex h-44 items-center justify-center text-[12px] text-muted-foreground">
              No {mode} recorded in this window.
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <div className="relative h-44 w-44 shrink-0">
                <ChartContainer config={donutConfig} className="h-full w-full">
                  <PieChart>
                    <ChartTooltip
                      content={({ active, payload }) => {
                        const row = active ? payload?.[0]?.payload : undefined;
                        if (!row) return null;
                        const pct = shareTotal > 0 ? (row.value / shareTotal) * 100 : 0;
                        return (
                          <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[11px] shadow-rb-2">
                            <p className="font-medium text-foreground">{row.name}</p>
                            <p className="font-mono text-muted-foreground">
                              {formatShareValue(row.value)} · {fmtPct(pct)}
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Pie
                      data={shareSlices}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={72}
                      paddingAngle={2}
                      strokeWidth={0}
                      className="cursor-pointer"
                      onClick={(_slice, index) => {
                        const target = shareSlices[index];
                        if (target && target.id !== "__other") {
                          onFocusProvider(target.id);
                        }
                      }}
                    >
                      {shareSlices.map((s) => (
                        <Cell key={s.id} fill={s.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] text-muted-foreground">Total</span>
                  <span className="font-mono text-[14px] font-semibold tabular-nums text-foreground">
                    {formatShareValue(shareTotal)}
                  </span>
                </div>
              </div>

              <ul className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                {shareSlices.map((s) => {
                  const pct = shareTotal > 0 ? (s.value / shareTotal) * 100 : 0;
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        disabled={s.id === "__other"}
                        onClick={() => onFocusProvider(s.id)}
                        className="flex w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-transparent"
                      >
                        <span
                          aria-hidden
                          className="size-2.5 shrink-0 rounded-sm"
                          style={{ background: s.color }}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                          {s.name}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                          {fmtPct(pct)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Throughput vs. latency scatter plot */}
        <div className="rounded-xl bg-gradient-to-b from-muted/45 to-muted/10 p-3.5 ring-1 ring-border/60">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-eyebrow text-muted-foreground">Throughput vs. latency</h4>
            <span className="text-[10px] text-muted-foreground">Size = error rate</span>
          </div>

          {scatterPoints.length === 0 ? (
            <div className="flex h-44 items-center justify-center text-[12px] text-muted-foreground">
              No provider calls in this window.
            </div>
          ) : (
            <ChartContainer config={scatterConfig} className="!aspect-auto h-44 w-full">
              <ScatterChart margin={{ left: -10, right: 12, top: 8, bottom: 0 }}>
                <XAxis
                  type="number"
                  dataKey="calls"
                  name="Calls"
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                />
                <YAxis
                  type="number"
                  dataKey="p95"
                  name="p95"
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={fmtMs}
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                />
                <ZAxis type="number" dataKey="size" range={[50, 280]} />
                <ChartTooltip
                  cursor={{ strokeDasharray: "3 3", stroke: "var(--muted-foreground)" }}
                  content={({ active, payload }) => {
                    const row = active ? payload?.[0]?.payload : undefined;
                    if (!row) return null;
                    return (
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[11px] shadow-rb-2">
                        <p className="font-medium text-foreground">{row.name}</p>
                        <p className="font-mono text-muted-foreground">
                          {fmtNum(row.calls)} calls · p95 {fmtMs(row.p95)} · errors {fmtPct(row.errRate)}
                        </p>
                      </div>
                    );
                  }}
                />
                <Scatter
                  data={scatterPoints}
                  className="cursor-pointer"
                  onClick={(_pt, index) => {
                    const target = scatterPoints[index];
                    if (target) onFocusProvider(target.id);
                  }}
                >
                  {scatterPoints.map((pt) => (
                    <Cell key={pt.id} fill={pt.color} fillOpacity={0.85} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ChartContainer>
          )}
        </div>
      </div>

      {/* Provider × time-bucket error heatmap */}
      <div className="rounded-xl bg-gradient-to-b from-muted/45 to-muted/10 p-3.5 ring-1 ring-border/60">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-eyebrow text-muted-foreground">Error heatmap</h4>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-muted/50" /> Idle
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-success/25" /> 0%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-warning/35" /> &lt;10%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-warning/75" /> &lt;30%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-destructive/80" /> ≥30%
            </span>
          </div>
        </div>

        {heatmapProviders.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-muted-foreground">
            No traffic to map in this window.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[520px] space-y-1.5">
              {heatmapProviders.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onFocusProvider(p.id)}
                    title={`Focus ${p.label}`}
                    className="w-28 shrink-0 truncate text-left font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {p.label}
                  </button>
                  <div
                    className="grid flex-1 gap-1"
                    style={{
                      gridTemplateColumns: `repeat(${heatColumns.length}, minmax(0, 1fr))`,
                    }}
                  >
                    {heatColumns.map((col) => {
                      const slice = p.series.slice(col.index, col.index + colStep);
                      const calls = slice.reduce((s, x) => s + x.calls, 0);
                      const errors = slice.reduce((s, x) => s + x.errors, 0);
                      const rate = calls > 0 ? (errors / calls) * 100 : 0;
                      return (
                        <div
                          key={col.index}
                          title={`${p.label} · ${col.label}: ${calls} calls, ${errors} errors${calls ? ` (${fmtPct(rate)})` : ""}`}
                          className={cn(
                            "h-4 rounded-[4px] transition-opacity hover:opacity-80",
                            heatColor(calls, errors),
                          )}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-0.5 text-[10px] text-muted-foreground">
                <span className="w-28 shrink-0" />
                <div className="flex flex-1 justify-between">
                  <span>{heatColumns[0]?.label ?? ""}</span>
                  <span>
                    {heatColumns[Math.floor(heatColumns.length / 2)]?.label ?? ""}
                  </span>
                  <span>{heatColumns[heatColumns.length - 1]?.label ?? ""}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
