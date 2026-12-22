import { capabilityLabel } from "@/lib/capabilities";
import type { CatalogModel } from "@/lib/types";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

function formatUsd(n: number): string {
  if (n === 0) return "$0";
  return n >= 0.01 ? `$${n.toFixed(2)}` : `$${+n.toPrecision(2)}`;
}

/** Cost or access tier: "Free", "$2.00 / $10.00", or the provider's tier and what is left of it. */
export function modelCost(m: CatalogModel): string {
  if (m.free) return "Free";
  if (m.input_price != null && m.output_price != null) {
    return `${formatUsd(m.input_price)} / ${formatUsd(m.output_price)}`;
  }
  const tier = m.access ? m.access[0].toUpperCase() + m.access.slice(1) : "";
  const left = m.quota?.tokens_left ? `~${formatTokens(m.quota.tokens_left)} left` : "";
  return [tier, left].filter(Boolean).join(" · ");
}

export function modelLimits(m: CatalogModel): string {
  return [
    m.capability && m.capability !== "chat" ? capabilityLabel(m.capability) : "",
    m.context_length ? `${formatTokens(m.context_length)} ctx` : "",
    m.max_output ? `${formatTokens(m.max_output)} out` : "",
    m.vision ? "vision" : "",
    m.tools ? "tools" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function modelQuota(m: CatalogModel): string | undefined {
  const q = m.quota;
  if (!q) return undefined;
  const reset = q.resets_at ? new Date(q.resets_at) : null;
  return [
    `${formatUsd(q.remaining_usd)} of ${formatUsd(q.weekly_usd)} left this week`,
    reset && !Number.isNaN(reset.getTime())
      ? `resets ${reset.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
}
