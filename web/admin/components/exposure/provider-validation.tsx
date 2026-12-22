"use client";

import type { ProviderValidation } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  KeyRound,
  Layers,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";

export type ValidationState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "done"; result: ProviderValidation }
  | { phase: "error"; message: string };

const ICON = {
  ok: <CheckCircle2 className="size-3.5 text-success" aria-hidden />,
  warn: <AlertTriangle className="size-3.5 text-warning" aria-hidden />,
  fail: <XCircle className="size-3.5 text-destructive" aria-hidden />,
  skipped: <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden />,
} as const;

function usd(n: number): string {
  return `$${n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : 0 })}`;
}

/** Live checklist + metadata for the provider being added. */
export function ProviderValidationPanel({ state }: { state: ValidationState }) {
  if (state.phase === "idle") {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3.5 py-3 text-[12px] text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0" aria-hidden />
        Paste a key and we&apos;ll verify the endpoint, the key and the model list
        before anything is saved.
      </div>
    );
  }
  if (state.phase === "checking") {
    return (
      <div
        className="flex items-center gap-2.5 rounded-xl bg-muted/40 px-3.5 py-3 text-[12px] text-muted-foreground ring-1 ring-border/60"
        role="status"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Verifying endpoint, key and models…
      </div>
    );
  }
  if (state.phase === "error") {
    return (
      <div className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3.5 py-3 text-[12px] text-destructive ring-1 ring-destructive/20" role="alert">
        <XCircle className="mt-px size-4 shrink-0" aria-hidden />
        {state.message}
      </div>
    );
  }

  const r = state.result;
  const remaining =
    r.key?.limit != null ? Math.max(0, r.key.limit - (r.key.usage ?? 0)) : null;
  const used =
    r.key?.limit && r.key.limit > 0
      ? Math.min(100, ((r.key.usage ?? 0) / r.key.limit) * 100)
      : 0;

  return (
    <div
      className={cn(
        "animate-in fade-in-0 slide-in-from-bottom-1 overflow-hidden rounded-xl ring-1 duration-200",
        r.ok ? "bg-gradient-to-b from-success/10 to-transparent ring-success/25" : "bg-destructive/5 ring-destructive/25",
      )}
      role="status"
    >
      <div className="flex items-center gap-2 px-3.5 pt-3">
        {r.ok ? ICON.ok : ICON.fail}
        <p className={cn("shrink-0 whitespace-nowrap text-[13px] font-semibold", r.ok ? "text-success" : "text-destructive")}>
          {r.ok ? "Ready to add" : "Can\u2019t add this provider"}
        </p>
        <span className="ml-auto flex min-w-0 items-center gap-1.5">
          {r.provider && (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-[10px] font-semibold ring-1 ring-border"
              title={`Detected from ${r.provider.source.replace("_", " ")}`}
            >
              <Sparkles className="size-2.5" aria-hidden />
              {r.provider.name}
            </span>
          )}
          {r.host && (
            <span className="truncate font-mono text-[10px] text-muted-foreground">
              {r.host}
            </span>
          )}
        </span>
      </div>

      <ul className="space-y-1 px-3.5 py-2.5">
        {r.checks.map((c) => (
          <li key={c.name} className="flex items-start gap-2 text-[12px]">
            <span className="mt-0.5 shrink-0">{ICON[c.status]}</span>
            <span className="shrink-0 font-medium">{c.name}</span>
            {c.message && (
              <span className="min-w-0 break-words text-muted-foreground">
                {c.message}
              </span>
            )}
            {c.latency_ms ? (
              <span className="ml-auto shrink-0 tabular-nums text-[11px] text-muted-foreground">
                {c.latency_ms} ms
              </span>
            ) : null}
          </li>
        ))}
      </ul>

      {r.ok && (r.key || r.models) && (
        <div className="space-y-2.5 border-t border-border/50 bg-card/40 px-3.5 py-3">
          {r.key && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <KeyRound className="size-3" aria-hidden />
                {r.key.label ? (
                  <b className="font-semibold text-foreground">{r.key.label}</b>
                ) : (
                  "API key"
                )}
                {r.key.tail && <span className="font-mono">…{r.key.tail}</span>}
              </span>
              {r.key.management && <Pill>management key</Pill>}
              {r.key.provisioning && <Pill>provisioning key</Pill>}
              {r.key.limit != null && remaining != null && (
                <span className="flex min-w-32 items-center gap-2">
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-border">
                    <span
                      className="block h-full rounded-full bg-gradient-to-r from-success/70 to-success"
                      style={{ width: `${100 - used}%` }}
                    />
                  </span>
                  <span className="tabular-nums">{usd(remaining)} of {usd(r.key.limit)} left</span>
                </span>
              )}
            </div>
          )}
          {r.models && r.models.count > 0 && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Layers className="size-3" aria-hidden />
                <b className="tabular-nums text-foreground">{r.models.count}</b> models
                {r.models.vendors && r.models.vendors.length > 0 && (
                  <span className="truncate">
                    · {r.models.vendors.map((v) => `${v.name} ${v.count}`).join(" · ")}
                  </span>
                )}
              </p>
              <div className="flex flex-wrap gap-1">
                {r.models.sample?.map((m) => (
                  <span
                    key={m}
                    className="max-w-full truncate rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] ring-1 ring-border/60"
                    title={m}
                  >
                    {m}
                  </span>
                ))}
                {r.models.count > (r.models.sample?.length ?? 0) && (
                  <span className="px-1 py-0.5 text-[10px] text-muted-foreground">
                    +{r.models.count - (r.models.sample?.length ?? 0)} more
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-warning/10 px-1.5 py-px text-[10px] font-medium text-warning ring-1 ring-warning/20">
      {children}
    </span>
  );
}
