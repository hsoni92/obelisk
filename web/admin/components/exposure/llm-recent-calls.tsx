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
import { fmtMs, fmtNum, KIND_LABEL } from "./llm-format";

export function RecentCalls({
  calls,
  labels,
  scope,
}: {
  calls: LLMRecentCall[];
  labels: Record<string, string>;
  /** Name of the focused row, if the list is filtered. */
  scope?: string;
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
          {failed > 0 && <span className="tabular-nums text-destructive">· {failed} failed</span>}
          <ChevronRight className="ml-auto size-3.5" aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Recent calls{scope ? ` · ${scope}` : ""}</DialogTitle>
          <DialogDescription>
            Last {calls.length} upstream attempts, newest first. A request that fell back shows one
            row per attempt.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-0 overflow-x-auto px-0 py-0">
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
