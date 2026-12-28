"use client";

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { LLMRecentCall } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ChevronRight, ListChecks } from "lucide-react";
import * as React from "react";
import { fmtMs, fmtNum, KIND_LABEL } from "./llm-format";

type CallFilter = "all" | "failed" | "retried";

function CallsTable({
  calls,
  labels,
  compact,
}: {
  calls: LLMRecentCall[];
  labels: Record<string, string>;
  compact?: boolean;
}) {
  if (calls.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-[12px] text-muted-foreground">
        No matching calls in this window.
      </p>
    );
  }
  return (
    <table className="w-full border-collapse text-[11px] tabular-nums">
      <thead
        className={cn(
          "bg-card text-left text-muted-foreground shadow-[0_1px_0_var(--border)]",
          !compact && "sticky top-0 z-10",
        )}
      >
        <tr>
          <th className={cn("py-2 font-medium", compact ? "pl-3 pr-2" : "px-6")}>Time</th>
          <th className="px-2 py-2 font-medium">Status</th>
          <th className="px-2 py-2 font-medium">Model</th>
          <th className="px-2 py-2 font-medium">Provider</th>
          <th className="px-2 py-2 text-right font-medium">Latency</th>
          <th className={cn("py-2 text-right font-medium", compact ? "pl-2 pr-3" : "px-6")}>
            Tokens in→out
          </th>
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
            <td
              className={cn(
                "whitespace-nowrap py-2 text-muted-foreground",
                compact ? "pl-3 pr-2" : "px-6",
              )}
            >
              {new Date(c.ts).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </td>
            <td className="px-2 py-2 whitespace-nowrap">
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 font-medium",
                  c.e ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success",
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
                <span className="block truncate text-muted-foreground" title={c.m}>
                  ↳ {c.m}
                </span>
              )}
            </td>
            <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
              {labels[c.p] ?? c.p}
              {c.a ? ` (attempt ${c.a + 1})` : ""}
            </td>
            <td className="px-2 py-2 text-right whitespace-nowrap">{fmtMs(c.l)}</td>
            <td
              className={cn(
                "whitespace-nowrap py-2 text-right text-muted-foreground",
                compact ? "pl-2 pr-3" : "px-6",
              )}
            >
              {c.pt || c.ct ? `${fmtNum(c.pt ?? 0)}→${fmtNum(c.ct ?? 0)}` : "–"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RecentCalls({
  calls,
  labels,
  scope,
  inline = false,
}: {
  calls: LLMRecentCall[];
  labels: Record<string, string>;
  /** Name of the focused row, if the list is filtered. */
  scope?: string;
  /** Render an inline live preview with quick filters plus the full trace dialog. */
  inline?: boolean;
}) {
  const [filter, setFilter] = React.useState<CallFilter>("all");

  if (calls.length === 0) return null;
  const failedCount = calls.filter((c) => Boolean(c.e)).length;
  const retriedCount = calls.filter((c) => Boolean(c.a && c.a > 0)).length;
  const filtered =
    filter === "failed"
      ? calls.filter((c) => Boolean(c.e))
      : filter === "retried"
        ? calls.filter((c) => Boolean(c.a && c.a > 0))
        : calls;
  const preview = filtered.slice(0, 8);

  const dialog = (trigger: React.ReactNode) => (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Recent calls{scope ? ` · ${scope}` : ""}</DialogTitle>
          <DialogDescription>
            Last {calls.length} upstream attempts, newest first. A request that fell back shows one
            row per attempt.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-0 overflow-x-auto px-0 py-0">
          <CallsTable calls={filtered} labels={labels} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );

  if (!inline) {
    return dialog(
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-lg bg-muted/30 px-3 py-2 text-left text-[11px] font-medium text-muted-foreground ring-1 ring-border/60 transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListChecks className="size-3.5" aria-hidden />
        Recent calls
        <span className="tabular-nums">· {calls.length}</span>
        {failedCount > 0 && (
          <span className="tabular-nums text-destructive">· {failedCount} failed</span>
        )}
        <ChevronRight className="ml-auto size-3.5" aria-hidden />
      </button>,
    );
  }

  return (
    <div className="overflow-hidden rounded-xl bg-gradient-to-b from-muted/35 to-muted/10 ring-1 ring-border/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <ListChecks className="size-3.5 text-muted-foreground" aria-hidden />
          <h4 className="text-eyebrow text-muted-foreground">Live trace</h4>
          <div className="flex items-center gap-1">
            {(
              [
                { id: "all", label: `All (${calls.length})` },
                { id: "failed", label: `Failed (${failedCount})` },
                { id: "retried", label: `Retried (${retriedCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors",
                  filter === opt.id
                    ? "bg-ink text-ink-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {dialog(
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-link hover:underline"
          >
            View all {filtered.length}
            <ChevronRight className="size-3.5" aria-hidden />
          </button>,
        )}
      </div>

      <div className="overflow-x-auto">
        <CallsTable calls={preview} labels={labels} compact />
      </div>
    </div>
  );
}
