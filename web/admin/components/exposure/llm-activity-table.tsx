"use client";

import { Input } from "@/components/ui/input";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import type { LLMChild, LLMPoint, LLMStats } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowUp, ChevronRight, Search } from "lucide-react";
import * as React from "react";
import { errorSummary, fmtMs, fmtNum, fmtPct, fmtTime, successPct } from "./llm-format";

export type RowTone = "bad" | "warn" | "ok" | "idle";

export type ActivityRow = {
  key: string;
  name: string;
  /** Plain-language state, e.g. "Rate limited · back in 24s". */
  state?: string;
  tone: RowTone;
  stats: LLMStats;
  success: number | null;
  series: LLMPoint[];
  children: ActivityChild[];
};

export type ActivityChild = {
  key: string;
  name: string;
  badge?: string;
  stats: LLMChild;
  /** Fraction of the parent row, 0..1. */
  share: number;
};

const DOT: Record<RowTone, StatusTone> = { bad: "bad", warn: "warn", ok: "ok", idle: "idle" };
/** Problems sort first. */
const RANK: Record<RowTone, number> = { bad: 0, warn: 1, ok: 2, idle: 3 };
const SEARCH_AT = 8;

type SortKey = "name" | "calls" | "success" | "p95";

const COMPARE: Record<SortKey, (a: ActivityRow, b: ActivityRow) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  calls: (a, b) => b.stats.calls - a.stats.calls,
  success: (a, b) => (a.success ?? 101) - (b.success ?? 101),
  p95: (a, b) => b.stats.p95_ms - a.stats.p95_ms,
};

const GRID =
  "grid grid-cols-[minmax(0,1fr)_3.5rem_4rem_3.5rem] items-center gap-2 px-3 md:grid-cols-[minmax(0,1fr)_4.5rem_3.5rem_4rem_3.5rem_6rem]";

function successTone(pct: number | null) {
  return pct === null ? "" : pct < 95 ? "text-destructive" : pct < 99 ? "text-warning" : "";
}

function ShareBar({ share }: { share: number }) {
  return (
    <span
      className="hidden h-1.5 overflow-hidden rounded-full bg-border/60 md:block"
      title={`${Math.round(share * 100)}%`}
    >
      <span className="block h-full rounded-full bg-chart-1" style={{ width: `${share * 100}%` }} />
    </span>
  );
}

/** Bar height is volume, colour is the share that failed. */
function HealthStrip({ points, stepMinutes }: { points: LLMPoint[]; stepMinutes: number }) {
  const max = Math.max(1, ...points.map((p) => p.calls));
  return (
    <span role="img" aria-label="Calls over time" className="hidden h-5 items-end gap-px md:flex">
      {points.map((p) => (
        <span
          key={p.t}
          title={`${fmtTime(p.t, stepMinutes)} · ${p.calls} calls${p.errors ? ` · ${p.errors} failed` : ""}`}
          className={cn(
            "min-w-0 flex-1 rounded-[1px]",
            p.calls === 0
              ? "bg-border/70"
              : p.errors / p.calls >= 0.05
                ? "bg-destructive"
                : p.errors
                  ? "bg-warning"
                  : "bg-success/70",
          )}
          style={{ height: `${p.calls ? Math.max(25, (p.calls / max) * 100) : 10}%` }}
        />
      ))}
    </span>
  );
}

export function ActivityTable({
  rows,
  noun,
  successLabel,
  totalCalls,
  stepMinutes,
  focus,
  onFocus,
}: {
  rows: ActivityRow[];
  noun: string;
  successLabel: string;
  totalCalls: number;
  stepMinutes: number;
  focus: string | null;
  onFocus: (key: string | null) => void;
}) {
  const [sort, setSort] = React.useState<{ key: SortKey; flip: boolean } | null>(null);
  const [query, setQuery] = React.useState("");
  const [showIdle, setShowIdle] = React.useState(false);

  const q = query.trim().toLowerCase();
  const matching = rows.filter((r) => !q || r.name.toLowerCase().includes(q));
  const busy = matching
    .filter((r) => r.stats.calls > 0)
    .sort((a, b) =>
      sort
        ? COMPARE[sort.key](a, b) * (sort.flip ? -1 : 1)
        : RANK[a.tone] - RANK[b.tone] || COMPARE.calls(a, b),
    );
  const idle = matching.filter((r) => r.stats.calls === 0);

  const header = (key: SortKey, label: string, align: "left" | "right" = "right") => (
    <button
      type="button"
      onClick={() => setSort((s) => ({ key, flip: s?.key === key ? !s.flip : false }))}
      className={cn(
        "flex items-center gap-0.5 font-medium hover:text-foreground",
        align === "right" && "justify-end",
        sort?.key === key && "text-foreground",
      )}
    >
      {label}
      {sort?.key === key &&
        (sort.flip ? <ArrowUp className="size-2.5" /> : <ArrowDown className="size-2.5" />)}
    </button>
  );

  return (
    <div className="overflow-hidden rounded-xl bg-muted/30 ring-1 ring-border/60">
      {rows.length > SEARCH_AT && (
        <div className="relative border-b border-border/60 p-2">
          <Search aria-hidden className="pointer-events-none absolute left-5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${noun}s…`}
            aria-label={`Search ${noun}s`}
            className="h-8 pl-8 text-[12px]"
          />
        </div>
      )}
      <div className={cn(GRID, "border-b border-border/60 py-1.5 text-[11px] text-muted-foreground")}>
        {header("name", noun[0].toUpperCase() + noun.slice(1), "left")}
        <span className="hidden md:block">Share</span>
        {header("calls", "Calls")}
        {header("success", successLabel)}
        {header("p95", "p95")}
        <span className="hidden md:block">Health</span>
      </div>

      <ul className="max-h-96 divide-y divide-border/40 overflow-y-auto">
        {busy.map((r) => {
          const open = focus === r.key;
          return (
            <li key={r.key} className={cn(open && "bg-muted/60")}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => onFocus(open ? null : r.key)}
                className={cn(GRID, "w-full py-2 text-left text-[12px] tabular-nums hover:bg-muted/50")}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronRight
                    aria-hidden
                    className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                  />
                  <StatusDot tone={DOT[r.tone]} className="size-1.5" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium" title={r.name}>
                      {r.name}
                    </span>
                    {r.state && (
                      <span
                        className={cn(
                          "block truncate text-[10px]",
                          r.tone === "bad" ? "text-destructive" : "text-muted-foreground",
                        )}
                        title={errorSummary(r.stats)}
                      >
                        {r.state}
                      </span>
                    )}
                  </span>
                </span>
                <ShareBar share={totalCalls ? r.stats.calls / totalCalls : 0} />
                <span className="text-right">{fmtNum(r.stats.calls)}</span>
                <span className={cn("text-right", successTone(r.success))} title={errorSummary(r.stats)}>
                  {fmtPct(r.success)}
                </span>
                <span className="text-right">{fmtMs(r.stats.p95_ms)}</span>
                <HealthStrip points={r.series} stepMinutes={stepMinutes} />
              </button>

              {open && (
                <ul className="border-t border-border/40 bg-background/40 py-1">
                  {r.children.map((c) => (
                    <React.Fragment key={c.key}>
                      <ChildRow name={c.name} badge={c.badge} stats={c.stats} share={c.share} />
                      {c.stats.served?.map((s) => (
                        <ChildRow key={s.model} name={`↳ ${s.model}`} stats={s} served />
                      ))}
                    </React.Fragment>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {busy.length === 0 && (
          <li className="px-3 py-4 text-center text-[12px] text-muted-foreground">
            {q ? `No ${noun}s match your search.` : "No calls in this window."}
          </li>
        )}
      </ul>

      {idle.length > 0 && (
        <div className="border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          <button
            type="button"
            aria-expanded={showIdle}
            onClick={() => setShowIdle((v) => !v)}
            className="font-medium hover:text-foreground"
          >
            + {idle.length} {noun}
            {idle.length === 1 ? "" : "s"} with no traffic
          </button>
          {showIdle && (
            <p className="mt-1 break-words">
              {idle.map((r) => (r.state ? `${r.name} (${r.state})` : r.name)).join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ChildRow({
  name,
  badge,
  stats,
  share,
  served,
}: {
  name: string;
  badge?: string;
  stats: LLMStats;
  share?: number;
  served?: boolean;
}) {
  const success = successPct(stats);
  return (
    <li className={cn(GRID, "py-1 text-[11px] tabular-nums", served && "text-muted-foreground")}>
      <span className="flex min-w-0 items-center gap-1.5 pl-5">
        {badge && (
          <span className="shrink-0 rounded bg-muted px-1 text-[9px] font-semibold text-muted-foreground ring-1 ring-border/60">
            {badge}
          </span>
        )}
        <span className={cn("truncate font-mono", served && "pl-2")} title={name}>
          {name}
        </span>
      </span>
      {share === undefined ? <span className="hidden md:block" /> : <ShareBar share={share} />}
      <span className="text-right">{fmtNum(stats.calls)}</span>
      <span className={cn("text-right", successTone(success))} title={errorSummary(stats)}>
        {fmtPct(success)}
      </span>
      <span className="text-right">{fmtMs(stats.p95_ms)}</span>
      <span className="hidden truncate text-right text-muted-foreground md:block" title="Tokens in / out">
        {fmtNum(stats.prompt_tokens)} / {fmtNum(stats.completion_tokens)}
      </span>
    </li>
  );
}
