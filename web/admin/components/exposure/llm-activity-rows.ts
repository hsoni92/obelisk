import type { LLMGroup, LLMMetricsResponse, LLMProviderMetrics, LLMRoute } from "@/lib/types";
import { kindState, servedPct, successPct, topKind } from "./llm-format";
import type { ActivityRow, RowTone } from "./llm-activity-table";

export type ActivityView = "route" | "provider" | "model";

const HEALTH_TONE: Record<LLMGroup["status"], RowTone> = {
  unhealthy: "bad",
  degraded: "warn",
  healthy: "ok",
  idle: "idle",
};

const emptyStats = {
  calls: 0,
  errors: 0,
  retries: 0,
  requests: 0,
  served: 0,
  error_rate: 0,
  p50_ms: 0,
  p95_ms: 0,
  avg_ms: 0,
  prompt_tokens: 0,
  completion_tokens: 0,
  cost_usd: 0,
};

function failingState(s: LLMGroup | LLMProviderMetrics): string {
  return `${kindState(topKind(s))} · ${s.errors} of ${s.calls} failed`;
}

function providerState(p: LLMProviderMetrics, now: number): Pick<ActivityRow, "tone" | "state"> {
  if (p.status === "disabled") return { tone: "idle", state: "Disabled" };
  if (p.status === "cooling") {
    const secs = Math.max(0, Math.ceil(((p.cooldown_until_ms ?? now) - now) / 1000));
    return { tone: "bad", state: `${kindState(p.cooldown_reason)} · back in ${secs}s` };
  }
  const paused = p.cooling_models?.length ?? 0;
  if (p.status === "unhealthy") return { tone: "bad", state: failingState(p) };
  if (paused) {
    return { tone: "warn", state: `Routes are skipping ${paused} model${paused === 1 ? "" : "s"}` };
  }
  if (p.status === "degraded") {
    return { tone: "warn", state: p.errors ? failingState(p) : "Slow responses" };
  }
  return { tone: HEALTH_TONE[p.status] };
}

export function providerLabels(data: LLMMetricsResponse): Record<string, string> {
  return Object.fromEntries(data.providers.map((p) => [p.id, p.label]));
}

/** Turns one pivot of the metrics into table rows. */
export function activityRows(
  data: LLMMetricsResponse,
  view: ActivityView,
  routes: LLMRoute[],
  now: number,
): ActivityRow[] {
  const labels = providerLabels(data);
  const label = (id?: string) => (id && labels[id]) || "removed provider";
  const share = (part: number, whole: number) => (whole ? part / whole : 0);

  if (view === "provider") {
    return data.providers.map((p) => ({
      key: p.id,
      name: p.label,
      ...providerState(p, now),
      stats: p,
      success: successPct(p),
      series: p.series,
      children: p.children.map((c) => ({
        key: c.model,
        name: c.model,
        stats: c,
        share: share(c.calls, p.calls),
      })),
    }));
  }

  if (view === "model") {
    return data.models.map((m) => ({
      key: m.key,
      name: m.key,
      tone: HEALTH_TONE[m.status],
      state: m.status === "unhealthy" ? failingState(m) : undefined,
      stats: m,
      success: successPct(m),
      series: m.series,
      children: m.children.map((c) => ({
        key: c.provider ?? "",
        name: label(c.provider),
        stats: c,
        share: share(c.calls, m.calls),
      })),
    }));
  }

  const rows: ActivityRow[] = data.routes.map((g) => {
    const tiers = routes.find((r) => r.name === g.key)?.tiers ?? [];
    const tierOf = (provider: string | undefined, model: string) =>
      tiers.findIndex((t) => t.targets.some((x) => x.account_id === provider && x.model === model));
    const failed = g.requests - g.served;
    return {
      key: g.key,
      name: g.key || "Direct requests",
      tone: HEALTH_TONE[g.status],
      state: failed
        ? `${failed} of ${g.requests} requests failed`
        : g.retries
          ? `${g.retries} fallback${g.retries === 1 ? "" : "s"}, all served`
          : undefined,
      stats: g,
      success: servedPct(g),
      series: g.series,
      // In tier order; share is of answered requests, so it shows where answers came from.
      children: [...g.children]
        .sort((a, b) => tierOf(a.provider, a.model) - tierOf(b.provider, b.model))
        .map((c) => {
          const tier = tierOf(c.provider, c.model);
          return {
            key: `${c.provider}/${c.model}`,
            name: `${label(c.provider)} · ${c.model}`,
            badge: tier >= 0 ? `T${tier + 1}` : undefined,
            stats: c,
            share: share(c.served, g.served),
          };
        }),
    };
  });
  const seen = new Set(rows.map((r) => r.key));
  for (const r of routes) {
    if (seen.has(r.name)) continue;
    rows.push({
      key: r.name,
      name: r.name,
      tone: "idle",
      stats: emptyStats,
      success: null,
      series: [],
      children: [],
    });
  }
  return rows;
}
