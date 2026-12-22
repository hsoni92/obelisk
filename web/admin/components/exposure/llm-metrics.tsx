"use client";

import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import { useGetLLMMetricsQuery } from "@/lib/api";
import type {
  LLMHour,
  LLMModelStats,
  LLMProviderMetrics,
  LLMRecentCall,
  LLMStats,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Activity, ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";

const POLL_MS = 15_000;

const KIND_LABEL: Record<string, string> = {
  rate_limit: "rate limit",
  auth: "auth",
  quota: "no credit",
  timeout: "timeout",
  server: "5xx",
  network: "network",
  client: "bad request",
};

const STATUS: Record<
  LLMProviderMetrics["status"],
  { tone: StatusTone; label: string }
> = {
  healthy: { tone: "ok", label: "Healthy" },
  degraded: { tone: "warn", label: "Degraded" },
  unhealthy: { tone: "bad", label: "Unhealthy" },
  cooling: { tone: "warn", label: "Cooling down" },
  idle: { tone: "idle", label: "No traffic" },
  disabled: { tone: "idle", label: "Disabled" },
};

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function fmtMs(ms: number): string {
  if (ms <= 0) return "–";
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s` : `${ms}ms`;
}

function fmtHour(h: number): string {
  return new Date(h * 3_600_000).toLocaleTimeString([], { hour: "numeric" });
}

/** 24 bars: height = calls, colour = share of provider-side failures. */
function HourStrip({
  hours,
  className,
}: {
  hours: LLMHour[];
  className?: string;
}) {
  const max = Math.max(1, ...hours.map((h) => h.calls));
  return (
    <div
      role="img"
      aria-label="Calls per hour over the last 24 hours"
      className={cn("flex h-10 items-end gap-[3px]", className)}
    >
      {hours.map((h) => {
        const failRate = h.calls ? h.errors / h.calls : 0;
        const tone =
          h.calls === 0
            ? "bg-border/70"
            : failRate >= 0.05
              ? "bg-gradient-to-t from-destructive/60 to-destructive"
              : failRate > 0
                ? "bg-gradient-to-t from-warning/60 to-warning"
                : "bg-gradient-to-t from-success/45 to-success";
        const title = `${fmtHour(h.hour)} · ${h.calls} calls${
          h.errors
            ? ` · ${h.errors} failed${h.top_error ? ` (${KIND_LABEL[h.top_error] ?? h.top_error})` : ""}`
            : ""
        }${h.tokens ? ` · ${fmtNum(h.tokens)} tokens` : ""}`;
        return (
          <span
            key={h.hour}
            title={title}
            className={cn("min-w-0 flex-1 rounded-[3px]", tone)}
            style={{ height: `${h.calls === 0 ? 8 : Math.max(14, (h.calls / max) * 100)}%` }}
          />
        );
      })}
    </div>
  );
}

function Tile({
  label,
  value,
  sub,
  hours,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  hours?: LLMHour[];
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
      {sub && <p className="mt-1 text-[11px] text-muted-foreground">{sub}</p>}
      {hours && <HourStrip hours={hours} className="mt-2 h-6" />}
    </div>
  );
}

type ChartView = "traffic" | "latency" | "tokens";

const VIEWS: { id: ChartView; label: string }[] = [
  { id: "traffic", label: "Traffic" },
  { id: "latency", label: "Latency" },
  { id: "tokens", label: "Tokens" },
];

const CHART_CONFIG = {
  ok: { label: "Succeeded", color: "var(--success)" },
  failed: { label: "Failed", color: "var(--destructive)" },
  p50: { label: "p50", color: "var(--success)" },
  p95: { label: "p95", color: "var(--warning)" },
  prompt: { label: "Prompt", color: "var(--link)" },
  completion: { label: "Completion", color: "var(--success)" },
} satisfies ChartConfig;

/** Vertical fade gradient used for chart fills. */
function Grad({ id, color, from, to }: { id: string; color: string; from: number; to: number }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity={from} />
      <stop offset="100%" stopColor={color} stopOpacity={to} />
    </linearGradient>
  );
}

const AXIS = {
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
  tick: { fontSize: 10, fill: "var(--muted-foreground)" },
} as const;
const CURSOR_BAR = { fill: "var(--foreground)", fillOpacity: 0.05, radius: 4 };
const CURSOR_LINE = { stroke: "var(--muted-foreground)", strokeOpacity: 0.4, strokeDasharray: "3 3" };
const DOT = { r: 4, strokeWidth: 2, stroke: "var(--card)" };

/** One 24h chart over the selected provider (or all), switchable between traffic, latency and tokens. */
function TrendChart({
  providers,
  total,
}: {
  providers: LLMProviderMetrics[];
  total: LLMHour[];
}) {
  const [view, setView] = React.useState<ChartView>("traffic");
  const [scope, setScope] = React.useState("all");
  const hours =
    scope === "all"
      ? total
      : (providers.find((p) => p.id === scope)?.hourly ?? total);
  const data = hours.map((h) => ({
    label: fmtHour(h.hour),
    ok: h.calls - h.errors,
    failed: h.errors,
    p50: h.p50_ms,
    p95: h.p95_ms,
    prompt: h.prompt_tokens,
    completion: h.completion_tokens,
  }));
  const empty = hours.every((h) => h.calls === 0);

  return (
    <div className="rounded-xl bg-gradient-to-b from-muted/50 to-muted/10 p-4 ring-1 ring-border/60">
      <div className="mb-3 flex flex-wrap items-center gap-2">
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
                view === v.id
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <Select value={scope} onValueChange={setScope}>
          <SelectTrigger
            aria-label="Provider"
            className="ml-auto h-7 w-auto min-w-36 gap-2 px-2.5 text-[11px]"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All providers</SelectItem>
            {providers.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {empty ? (
        <p className="py-10 text-center text-[12px] text-muted-foreground">
          No calls in this window.
        </p>
      ) : (
        <ChartContainer config={CHART_CONFIG} className="!aspect-auto h-60 w-full justify-stretch">
          {view === "traffic" ? (
            <BarChart data={data} margin={{ left: -16, right: 4, top: 8 }} barCategoryGap="22%">
              <defs>
                <Grad id="g-ok" color="var(--success)" from={0.95} to={0.35} />
                <Grad id="g-failed" color="var(--destructive)" from={1} to={0.55} />
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="2 6" strokeOpacity={0.5} />
              <XAxis {...AXIS} dataKey="label" interval={3} />
              <YAxis {...AXIS} allowDecimals={false} />
              <ChartTooltip cursor={CURSOR_BAR} content={<ChartTooltipContent />} />
              <Bar dataKey="ok" stackId="c" fill="url(#g-ok)" radius={[0, 0, 3, 3]} maxBarSize={14} />
              <Bar dataKey="failed" stackId="c" fill="url(#g-failed)" radius={[3, 3, 0, 0]} maxBarSize={14} />
            </BarChart>
          ) : view === "latency" ? (
            <AreaChart data={data} margin={{ left: -8, right: 8, top: 8 }}>
              <defs>
                <Grad id="g-p50" color="var(--success)" from={0.32} to={0} />
                <Grad id="g-p95" color="var(--warning)" from={0.26} to={0} />
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="2 6" strokeOpacity={0.5} />
              <XAxis {...AXIS} dataKey="label" interval={3} />
              <YAxis {...AXIS} tickFormatter={fmtMs} />
              <ChartTooltip cursor={CURSOR_LINE} content={<ChartTooltipContent />} />
              <Area dataKey="p95" type="monotone" stroke="var(--color-p95)" strokeWidth={2} strokeLinecap="round" fill="url(#g-p95)" activeDot={DOT} />
              <Area dataKey="p50" type="monotone" stroke="var(--color-p50)" strokeWidth={2} strokeLinecap="round" fill="url(#g-p50)" activeDot={DOT} />
            </AreaChart>
          ) : (
            <AreaChart data={data} margin={{ left: -8, right: 8, top: 8 }}>
              <defs>
                <Grad id="g-prompt" color="var(--link)" from={0.4} to={0} />
                <Grad id="g-completion" color="var(--success)" from={0.4} to={0} />
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="2 6" strokeOpacity={0.5} />
              <XAxis {...AXIS} dataKey="label" interval={3} />
              <YAxis {...AXIS} tickFormatter={fmtNum} />
              <ChartTooltip cursor={CURSOR_LINE} content={<ChartTooltipContent />} />
              <Area dataKey="prompt" type="monotone" stackId="t" stroke="var(--color-prompt)" strokeWidth={2} strokeLinecap="round" fill="url(#g-prompt)" activeDot={DOT} />
              <Area dataKey="completion" type="monotone" stackId="t" stroke="var(--color-completion)" strokeWidth={2} strokeLinecap="round" fill="url(#g-completion)" activeDot={DOT} />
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

function errorSummary(stats: LLMStats): string | null {
  const kinds = Object.entries(stats.error_kinds ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  if (kinds.length === 0) return null;
  return kinds.map(([k, n]) => `${n} × ${KIND_LABEL[k] ?? k}`).join(" · ");
}

function useNow(intervalMs: number): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function ModelRow({ m, served }: { m: LLMModelStats; served?: boolean }) {
  return (
    <tr
      className={cn(
        served ? "text-muted-foreground" : "border-t border-border/40",
      )}
    >
      <td
        className={cn(
          "w-full max-w-0 truncate py-1 pr-2 font-mono",
          served && "pl-3",
        )}
        title={m.model}
      >
        {served ? "↳ " : ""}
        {m.model}
      </td>
      <td className="py-1 pl-2 text-right">{fmtNum(m.calls)}</td>
      <td
        className={cn(
          "py-1 pl-2 text-right",
          m.error_rate >= 5 && "text-destructive",
        )}
        title={errorSummary(m) ?? undefined}
      >
        {m.errors}
      </td>
      <td className="py-1 pl-2 text-right">{fmtMs(m.p50_ms)}</td>
      <td className="py-1 pl-2 text-right">{fmtMs(m.p95_ms)}</td>
      <td className="whitespace-nowrap py-1 pl-2 text-right">
        {fmtNum(m.prompt_tokens)} / {fmtNum(m.completion_tokens)}
      </td>
    </tr>
  );
}

function ProviderCard({
  p,
  now,
  recentHour,
}: {
  p: LLMProviderMetrics;
  now: number;
  recentHour: number;
}) {
  const [open, setOpen] = React.useState(false);
  const st = STATUS[p.status];
  const failures = errorSummary(p);
  const cooling =
    p.status === "cooling" && p.cooldown_until_ms
      ? Math.max(0, Math.ceil((p.cooldown_until_ms - now) / 1000))
      : 0;
  const host = (() => {
    try {
      return new URL(p.base_url).host;
    } catch {
      return p.base_url;
    }
  })();
  const lastHour = p.hourly.find((h) => h.hour === recentHour);

  return (
    <li className="rounded-lg bg-muted/30 ring-1 ring-border/60">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-col gap-2 p-3 text-left"
      >
        <div className="flex items-center gap-2">
          <StatusDot tone={st.tone} pulse={p.status === "cooling"} className="size-1.5" />
          <span className="truncate text-[13px] font-semibold">{p.label}</span>
          <span className="truncate font-mono text-[10px] text-muted-foreground">
            {host}
          </span>
          <Badge
            variant={st.tone === "ok" ? "success" : st.tone === "warn" ? "warning" : "default"}
            className={cn("ml-auto", st.tone === "bad" && "bg-destructive/10 text-destructive")}
          >
            {st.label}
            {cooling > 0 ? ` · ${cooling}s` : ""}
          </Badge>
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </div>

        <HourStrip hours={p.hourly} />

        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
          <span>
            <b className="tabular-nums text-foreground">{fmtNum(p.calls)}</b> calls
          </span>
          <span>
            p50 <b className="tabular-nums text-foreground">{fmtMs(p.p50_ms)}</b> · p95{" "}
            <b className="tabular-nums text-foreground">{fmtMs(p.p95_ms)}</b>
          </span>
          <span>
            <b className="tabular-nums text-foreground">
              {fmtNum(p.prompt_tokens + p.completion_tokens)}
            </b>{" "}
            tokens
          </span>
          <span
            className={cn(
              p.error_rate >= 5 && "text-destructive",
              p.error_rate >= 1 && p.error_rate < 5 && "text-warning",
            )}
          >
            {p.error_rate}% errors
          </span>
        </div>

        {(failures || (p.status === "cooling" && p.cooldown_reason)) && (
          <p className="text-[11px] text-muted-foreground">
            {p.status === "cooling" && p.cooldown_reason === "rate_limit"
              ? `Rate limited${cooling ? `: skipped for ${cooling}s` : ""}. `
              : ""}
            {failures}
            {lastHour && lastHour.errors > 0
              ? ` · ${lastHour.errors} failed this hour`
              : ""}
          </p>
        )}
        {p.cooling_models && p.cooling_models.length > 0 && (
          <p className="text-[11px] text-warning">
            Routes are skipping{" "}
            {p.cooling_models
              .map((m) => `${m.model} (${KIND_LABEL[m.reason] ?? m.reason})`)
              .join(", ")}
          </p>
        )}
      </button>

      {open && (
        <div className="border-t border-border/60 px-3 pb-3 pt-2">
          {p.models.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              No calls in the last 24h.
            </p>
          ) : (
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 font-medium">Model</th>
                  <th className="py-1 text-right font-medium">Calls</th>
                  <th className="py-1 text-right font-medium">Err</th>
                  <th className="py-1 text-right font-medium">p50</th>
                  <th className="py-1 text-right font-medium">p95</th>
                  <th className="py-1 text-right font-medium">Tokens in/out</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {p.models.map((m) => (
                  <React.Fragment key={m.model}>
                    <ModelRow m={m} />
                    {m.served?.map((s) => (
                      <ModelRow key={s.model} m={s} served />
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          )}
          {p.models.some((m) => m.served?.length) && (
            <p className="mt-1 text-[10px] text-muted-foreground">
              ↳ rows are the models that answered. Failed calls count only on
              the requested row, since no model answered.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function RecentCalls({
  calls,
  labels,
}: {
  calls: LLMRecentCall[];
  labels: Record<string, string>;
}) {
  if (calls.length === 0) return null;
  const failed = calls.filter((c) => c.e).length;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-lg bg-muted/30 px-3 py-2 text-left text-[11px] font-medium text-muted-foreground ring-1 ring-border/60 transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ListChecks className="size-3.5" aria-hidden />
          Recent calls
          <span className="tabular-nums">· {calls.length}</span>
          {failed > 0 && (
            <span className="tabular-nums text-destructive">· {failed} failed</span>
          )}
          <ChevronRight className="ml-auto size-3.5" aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Recent calls</DialogTitle>
          <DialogDescription>
            Last {calls.length} upstream attempts, newest first. A request that fell back shows one
            row per attempt.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-0 px-0 py-0">
          <table className="w-full border-collapse text-[11px] tabular-nums">
            <thead className="sticky top-0 z-10 bg-card text-left text-muted-foreground shadow-[0_1px_0_var(--border)]">
              <tr>
                <th className="px-6 py-2 font-medium">Time</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">Model</th>
                <th className="px-2 py-2 font-medium">Provider</th>
                <th className="px-2 py-2 text-right font-medium">Latency</th>
                <th className="px-6 py-2 text-right font-medium">Tokens in→out</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {calls.map((c, i) => (
                <tr
                  key={`${c.ts}-${i}`}
                  className={cn(
                    "hover:bg-muted/30",
                    // Attempts of one request read as a single block.
                    i > 0 && c.q && calls[i - 1].q === c.q && "!border-t-0",
                  )}
                >
                  <td className="whitespace-nowrap px-6 py-2 text-muted-foreground">
                    {new Date(c.ts).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </td>
                  <td className="px-2 py-2">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 font-medium",
                        c.e
                          ? "bg-destructive/10 text-destructive"
                          : "bg-success/10 text-success",
                      )}
                    >
                      {c.s || "ERR"}
                    </span>
                    {c.e && (
                      <span className="ml-1.5 whitespace-nowrap text-muted-foreground">
                        {KIND_LABEL[c.e] ?? c.e}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[16rem] px-2 py-2 font-mono">
                    {c.r && (
                      <span className="block truncate font-semibold" title={`Route ${c.r}`}>
                        {c.r}
                      </span>
                    )}
                    <span
                      className={cn("block truncate", c.r && "text-muted-foreground")}
                      title={c.rm || c.m}
                    >
                      {c.r ? "→ " : ""}
                      {c.rm || c.m || "–"}
                    </span>
                    {c.rm && (
                      <span
                        className="block truncate text-muted-foreground"
                        title={c.m}
                      >
                        ↳ {c.m}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
                    {labels[c.p] ?? c.p}
                    {c.a ? ` (attempt ${c.a + 1})` : ""}
                  </td>
                  <td className="px-2 py-2 text-right">{fmtMs(c.l)}</td>
                  <td className="whitespace-nowrap px-6 py-2 text-right text-muted-foreground">
                    {c.pt || c.ct ? `${fmtNum(c.pt ?? 0)}→${fmtNum(c.ct ?? 0)}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function PaneTitle() {
  return (
    <div className="flex items-center gap-1.5">
      <Activity className="size-3.5 text-muted-foreground" aria-hidden />
      <h3 className="text-eyebrow text-muted-foreground">Activity</h3>
      <span className="text-[11px] text-muted-foreground">
        · last 24h · refreshes every 15s
      </span>
    </div>
  );
}

/** 24h LLM gateway metrics: headline tiles, provider health strips, per-model drill-down. */
export function LLMMetricsPanel({ className }: { className?: string }) {
  const { data, isLoading, isError } = useGetLLMMetricsQuery(undefined, {
    pollingInterval: POLL_MS,
  });
  const now = useNow(1000);

  if (!data || data.providers.length === 0) {
    return (
      <section aria-label="LLM gateway metrics" className={cn("p-4", className)}>
        <PaneTitle />
        <p className="mt-3 text-[13px] text-muted-foreground">
          {isLoading
            ? "Loading…"
            : isError
              ? "Metrics unavailable: the gateway isn't running."
              : "Add a provider and send a request. Latency, tokens, errors and rate limits per provider and model appear here."}
        </p>
      </section>
    );
  }

  const t = data.total;
  const hours = data.hourly;
  const currentHour = hours[hours.length - 1]?.hour ?? 0;
  const labels = Object.fromEntries(data.providers.map((p) => [p.id, p.label]));
  const rateLimited = t.error_kinds?.rate_limit ?? 0;

  return (
    <section aria-label="LLM gateway metrics" className={cn("p-4", className)}>
      <PaneTitle />
      <div className="mt-3 space-y-3">
        {t.calls === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[13px] text-muted-foreground">
            No calls yet. Point a client at the endpoint above and metrics appear here.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Tile label="Calls" value={fmtNum(t.calls)} hours={hours} />
            <Tile
              label="Errors"
              value={`${t.error_rate}%`}
              sub={
                rateLimited > 0
                  ? `${rateLimited} rate-limited`
                  : t.errors > 0
                    ? `${t.errors} failed`
                    : "none"
              }
              tone={t.error_rate >= 5 ? "bad" : t.error_rate >= 1 ? "warn" : undefined}
            />
            <Tile
              label="Latency p95"
              value={fmtMs(t.p95_ms)}
              sub={`p50 ${fmtMs(t.p50_ms)} · avg ${fmtMs(t.avg_ms)}`}
              tone={t.p95_ms >= 15_000 ? "warn" : undefined}
            />
            <Tile
              label="Tokens"
              value={fmtNum(t.prompt_tokens + t.completion_tokens)}
              sub={`${fmtNum(t.prompt_tokens)} in · ${fmtNum(t.completion_tokens)} out`}
            />
          </div>
        )}

        {t.calls > 0 && (
          <TrendChart providers={data.providers} total={hours} />
        )}

        <ul className="grid grid-cols-1 gap-2">
          {data.providers.map((p) => (
            <ProviderCard key={p.id} p={p} now={now} recentHour={currentHour} />
          ))}
        </ul>

        <RecentCalls calls={data.recent} labels={labels} />
      </div>
    </section>
  );
}
