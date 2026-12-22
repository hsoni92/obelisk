"use client";

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { LLMPoint } from "@/lib/types";
import { cn } from "@/lib/utils";
import * as React from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { fmtMs, fmtNum, fmtTime } from "./llm-format";

type ChartView = "traffic" | "latency" | "tokens";

const VIEWS: { id: ChartView; label: string }[] = [
  { id: "traffic", label: "Traffic" },
  { id: "latency", label: "Latency" },
  { id: "tokens", label: "Tokens" },
];

/** Only this many series get their own colour; the rest stack as "Other". */
const STACK_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--link)"];
const OTHER_COLOR = "var(--chart-4)";

const AXIS = {
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
  tick: { fontSize: 10, fill: "var(--muted-foreground)" },
} as const;

export type ChartSeries = { name: string; points: LLMPoint[] };

/**
 * Traffic is stacked by the busiest rows when nothing is focused, and split into
 * succeeded/failed for a focused row.
 */
export function ActivityChart({
  total,
  stack,
  stepMinutes,
}: {
  total: LLMPoint[];
  /** Rows to stack, busiest first; omit when a single row is focused. */
  stack?: ChartSeries[];
  stepMinutes: number;
}) {
  const [view, setView] = React.useState<ChartView>("traffic");
  const top = stack?.slice(0, STACK_COLORS.length) ?? [];
  const stacked = view === "traffic" && top.length > 0;

  const data = total.map((p, i) => {
    const row: Record<string, number | string> = {
      label: fmtTime(p.t, stepMinutes),
      ok: p.calls - p.errors,
      failed: p.errors,
      p50: p.p50_ms,
      p95: p.p95_ms,
      prompt: p.prompt_tokens,
      completion: p.completion_tokens,
    };
    let shown = 0;
    top.forEach((s, n) => {
      const calls = s.points[i]?.calls ?? 0;
      row[`s${n}`] = calls;
      shown += calls;
    });
    row.other = Math.max(0, p.calls - shown);
    return row;
  });

  const hasOther = stacked && data.some((d) => (d.other as number) > 0);
  const series = stacked
    ? [
        ...top.map((s, n) => ({ key: `s${n}`, label: s.name, color: STACK_COLORS[n] })),
        ...(hasOther ? [{ key: "other", label: "Other", color: OTHER_COLOR }] : []),
      ]
    : view === "traffic"
      ? [
          { key: "ok", label: "Succeeded", color: "var(--success)" },
          { key: "failed", label: "Failed", color: "var(--destructive)" },
        ]
      : view === "latency"
        ? [
            { key: "p95", label: "p95", color: "var(--warning)" },
            { key: "p50", label: "p50", color: "var(--success)" },
          ]
        : [
            { key: "prompt", label: "Prompt", color: "var(--link)" },
            { key: "completion", label: "Completion", color: "var(--success)" },
          ];
  const config: ChartConfig = Object.fromEntries(
    series.map((s) => [s.key, { label: s.label, color: s.color }]),
  );
  const interval = Math.max(0, Math.floor(total.length / 6) - 1);
  const empty = total.every((p) => p.calls === 0);

  return (
    <div className="rounded-xl bg-gradient-to-b from-muted/50 to-muted/10 p-3 ring-1 ring-border/60">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <div role="tablist" aria-label="Chart" className="flex gap-1">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                view === v.id ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <ul className="ml-auto flex min-w-0 flex-wrap justify-end gap-x-3 text-[10px] text-muted-foreground">
          {series.map((s) => (
            <li key={s.key} className="flex min-w-0 items-center gap-1">
              <span aria-hidden className="size-2 shrink-0 rounded-sm" style={{ background: s.color }} />
              <span className="max-w-32 truncate">{s.label}</span>
            </li>
          ))}
        </ul>
      </div>

      {empty ? (
        <p className="flex h-44 items-center justify-center text-[12px] text-muted-foreground">
          No calls in this window.
        </p>
      ) : (
        <ChartContainer config={config} className="!aspect-auto h-44 w-full justify-stretch">
          {view === "traffic" ? (
            <BarChart data={data} margin={{ left: -16, right: 4, top: 8 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} strokeDasharray="2 6" strokeOpacity={0.5} />
              <XAxis {...AXIS} dataKey="label" interval={interval} />
              <YAxis {...AXIS} allowDecimals={false} />
              <ChartTooltip
                cursor={{ fill: "var(--foreground)", fillOpacity: 0.05, radius: 4 }}
                content={<ChartTooltipContent />}
              />
              {series.map((s) => (
                <Bar key={s.key} dataKey={s.key} stackId="c" fill={s.color} maxBarSize={14} />
              ))}
            </BarChart>
          ) : (
            <AreaChart data={data} margin={{ left: -8, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="2 6" strokeOpacity={0.5} />
              <XAxis {...AXIS} dataKey="label" interval={interval} />
              <YAxis {...AXIS} tickFormatter={view === "latency" ? fmtMs : fmtNum} />
              <ChartTooltip
                cursor={{ stroke: "var(--muted-foreground)", strokeOpacity: 0.4, strokeDasharray: "3 3" }}
                content={<ChartTooltipContent />}
              />
              {series.map((s) => (
                <Area
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stackId={view === "tokens" ? "t" : undefined}
                  stroke={s.color}
                  strokeWidth={2}
                  fill={s.color}
                  fillOpacity={0.18}
                />
              ))}
            </AreaChart>
          )}
        </ChartContainer>
      )}
      {view === "latency" && !empty && (
        <p className="mt-1 text-[10px] text-muted-foreground">
          Approximate: latency is bucketed, so values snap to the bucket upper bound.
        </p>
      )}
    </div>
  );
}
