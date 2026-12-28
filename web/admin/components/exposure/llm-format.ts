import type { LLMStats } from "@/lib/types";

export const KIND_LABEL: Record<string, string> = {
  rate_limit: "rate limit",
  auth: "auth",
  quota: "no credit",
  timeout: "timeout",
  server: "5xx",
  network: "network",
  not_found: "404 missing",
  client: "bad request",
};

/** What a failing row is suffering from, in words. */
const KIND_STATE: Record<string, string> = {
  rate_limit: "Rate limited",
  auth: "Key rejected",
  quota: "Out of credit",
  timeout: "Timing out",
  server: "Provider errors",
  network: "Unreachable",
  not_found: "Model not found",
};

export function kindState(kind?: string): string {
  return (kind && KIND_STATE[kind]) || "Failing";
}

export function topKind(stats: LLMStats): string | undefined {
  return Object.entries(stats.error_kinds ?? {})
    .filter(([kind]) => kind !== "client")
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function errorSummary(stats: LLMStats): string | undefined {
  const kinds = Object.entries(stats.error_kinds ?? {}).sort((a, b) => b[1] - a[1]);
  return kinds.length ? kinds.map(([k, n]) => `${n} × ${KIND_LABEL[k] ?? k}`).join(" · ") : undefined;
}

export function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function fmtMs(ms: number): string {
  if (ms <= 0) return "–";
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s` : `${ms}ms`;
}

export function fmtPct(p: number | null): string {
  if (p === null) return "–";
  // Never round a failure up to a clean 100%.
  return `${p === 100 ? 100 : Math.min(99.9, Math.round(p * 10) / 10)}%`;
}

export function fmtTime(ms: number, stepMinutes: number): string {
  return new Date(ms).toLocaleTimeString(
    [],
    stepMinutes < 60 ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" },
  );
}

/** Share of requests clients got an answer for. */
export function servedPct(s: LLMStats): number | null {
  return s.requests ? (s.served / s.requests) * 100 : null;
}

/** Share of attempts the provider handled (client mistakes don't count against it). */
export function successPct(s: LLMStats): number | null {
  return s.calls ? 100 - s.error_rate : null;
}
