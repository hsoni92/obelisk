"use client";

import {
  EditAccountDialog,
  type AccountEdit,
} from "@/components/exposure/edit-account-dialog";
import {
  AddAccountDialog,
  type AddField,
  type GatewayAccount,
} from "@/components/exposure/gateway-card";
import { ListPagination } from "@/components/model-gateway/list-pagination";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CAPABILITIES } from "@/lib/capabilities";
import type {
  CatalogProvider,
  LLMMetricsResponse,
  LLMRoute,
  OpenRouterAccountView,
  ProviderValidation,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Server,
  Trash2,
  X,
} from "lucide-react";
import * as React from "react";

const NEURONS_FREE_LIMIT = 10_000;

const ADD_PROVIDER_FIELDS: AddField[] = [
  {
    name: "kind",
    label: "Provider",
    options: [
      { value: "openrouter", label: "OpenRouter" },
      {
        value: "openai_compat",
        label: "OpenAI-compatible (OpenAI, Groq, Together, vLLM…)",
      },
    ],
  },
  { name: "label", label: "Label", placeholder: "e.g. team-a" },
  {
    name: "base_url",
    label: "Base URL",
    placeholder: "https://api.openai.com/v1",
    visible: (v) => v.kind === "openai_compat",
  },
  {
    name: "api_key",
    label: "API key",
    type: "password",
    placeholder: "sk-…",
    placeholderFor: (v) => (v.kind === "openrouter" ? "sk-or-…" : "sk-…"),
  },
];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type StatusFilter = "all" | "active" | "disabled" | "no_key" | "cooling";
type KindFilter = "all" | "openrouter" | "openai_compat";

export function ProvidersTab({
  accounts,
  routes,
  catalog,
  metrics,
  labelError,
  validateAccount,
  onAdd,
  onToggle,
  onEdit,
  onRemove,
  onResetCircuit,
}: {
  accounts: OpenRouterAccountView[];
  routes: LLMRoute[];
  catalog?: { providers: CatalogProvider[] };
  metrics?: LLMMetricsResponse;
  labelError: (label: string, accountId?: string) => string | undefined;
  validateAccount: (v: Record<string, string>) => Promise<ProviderValidation>;
  onAdd: (v: Record<string, string>) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onEdit: (id: string, edit: AccountEdit) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onResetCircuit: (accountId: string) => Promise<void>;
}) {
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");
  const [kindFilter, setKindFilter] = React.useState<KindFilter>("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [addOpen, setAddOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<OpenRouterAccountView | null>(null);
  const [removing, setRemoving] = React.useState<OpenRouterAccountView | null>(null);
  const [togglingId, setTogglingId] = React.useState<string | null>(null);
  const [resettingId, setResettingId] = React.useState<string | null>(null);

  const capabilitiesOf = React.useCallback(
    (accountId: string) => {
      const models =
        catalog?.providers.find((p) => p.account_id === accountId)?.models ?? [];
      const found = new Set(models.map((m) => m.capability));
      return CAPABILITIES.filter((c) => found.has(c.id));
    },
    [catalog],
  );

  const routeNamesFor = React.useCallback(
    (accountId: string) =>
      routes
        .filter((r) =>
          r.tiers.some((t) => t.targets.some((x) => x.account_id === accountId)),
        )
        .map((r) => r.name),
    [routes],
  );

  const liveMetricsFor = React.useCallback(
    (accountId: string) => metrics?.providers.find((p) => p.id === accountId),
    [metrics],
  );

  const coolingFor = React.useCallback(
    (accountId: string) => liveMetricsFor(accountId)?.status === "cooling",
    [liveMetricsFor],
  );

  async function handleReset(accountId: string) {
    setResettingId(accountId);
    try {
      await onResetCircuit(accountId);
    } finally {
      setResettingId(null);
    }
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      const isCooling = coolingFor(a.id);
      if (statusFilter === "active" && (!a.enabled || !a.has_api_key)) return false;
      if (statusFilter === "disabled" && a.enabled) return false;
      if (statusFilter === "no_key" && a.has_api_key) return false;
      if (statusFilter === "cooling" && !isCooling) return false;
      if (kindFilter !== "all" && a.kind !== kindFilter) return false;
      if (!q) return true;
      const host = hostOf(a.base_url).toLowerCase();
      return (
        a.label.toLowerCase().includes(q) ||
        host.includes(q) ||
        (a.provider ?? "").toLowerCase().includes(q) ||
        (a.alias ?? "").toLowerCase().includes(q) ||
        (a.key_tail ?? "").toLowerCase().includes(q) ||
        (a.upstream_label ?? "").toLowerCase().includes(q)
      );
    });
  }, [accounts, search, statusFilter, kindFilter, coolingFor]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasActiveFilters =
    Boolean(search.trim()) || statusFilter !== "all" || kindFilter !== "all";

  const toGatewayAccount = (a: OpenRouterAccountView): GatewayAccount => ({
    id: a.id,
    label: a.label,
    enabled: a.enabled,
    warning: a.has_api_key ? undefined : "no key",
    provider: a.provider,
  });

  async function handleToggle(id: string, next: boolean) {
    setTogglingId(id);
    try {
      await onToggle(id, next);
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <section
      aria-label="Providers"
      className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-rb-1"
    >
      <div className="flex flex-col gap-3 border-b border-border/60 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search providers, hosts, prefixes…"
              aria-label="Search providers"
              className="h-9 pl-8 pr-8 text-[13px]"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear provider search"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v as StatusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label="Filter by provider status"
              className="h-9 w-full sm:w-[140px] text-[12px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="disabled">Disabled</SelectItem>
              <SelectItem value="cooling">Cooling</SelectItem>
              <SelectItem value="no_key">No key</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={kindFilter}
            onValueChange={(v) => {
              setKindFilter(v as KindFilter);
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label="Filter by provider type"
              className="h-9 w-full sm:w-[175px] text-[12px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All provider types</SelectItem>
              <SelectItem value="openrouter">OpenRouter</SelectItem>
              <SelectItem value="openai_compat">OpenAI-compatible</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-8 px-2 text-[12px] text-muted-foreground"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setKindFilter("all");
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        <Button
          size="sm"
          className="h-9 shrink-0 px-3.5 text-[13px]"
          onClick={() => setAddOpen(true)}
        >
          <Plus className="size-4" aria-hidden />
          Add provider
        </Button>
      </div>

      {accounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <Server className="size-5" aria-hidden />
          </span>
          <h3 className="mt-3 text-[15px] font-medium">No providers connected</h3>
          <p className="mt-1 max-w-md text-[13px] text-muted-foreground">
            Connect OpenRouter or any OpenAI-compatible endpoint (OpenAI, Groq, Together, vLLM,
            Cloudflare Workers AI). Keys are verified before saving and stored encrypted.
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-4"
            onClick={() => setAddOpen(true)}
          >
            <Plus className="size-4" aria-hidden />
            Add your first provider
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-[13px] text-muted-foreground">
            No providers match your current search or filters.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setKindFilter("all");
              setPage(1);
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] table-fixed border-collapse text-left text-[13px]">
              <colgroup>
                <col className="w-[240px]" />
                <col className="w-[180px]" />
                <col />
                <col className="w-[170px]" />
                <col className="w-[82px]" />
                <col className="w-[96px]" />
              </colgroup>
              <thead className="border-b border-border/60 bg-muted/35 text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">Endpoint &amp; prefix</th>
                  <th className="px-4 py-2.5">Capabilities</th>
                  <th className="px-4 py-2.5">Usage / Status</th>
                  <th className="px-4 py-2.5 text-right">Enabled</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {pageItems.map((a) => {
                  const caps = capabilitiesOf(a.id);
                  const visibleCaps = caps.slice(0, 3);
                  const extraCaps = caps.length - visibleCaps.length;
                  const usedRoutes = routeNamesFor(a.id);
                  const live = liveMetricsFor(a.id);
                  const isCooling = live?.status === "cooling";
                  const coolingModelsCount = live?.cooling_models?.length ?? 0;
                  const hasOpenCircuit = isCooling || coolingModelsCount > 0;
                  const hasNeurons = a.neurons_used !== undefined;
                  const neurons = a.neurons_used ?? 0;
                  const neuronsPct = Math.min(100, (neurons / NEURONS_FREE_LIMIT) * 100);
                  const neuronsFormatted =
                    neurons < 10
                      ? neurons.toFixed(2)
                      : Math.round(neurons).toLocaleString();
                  const overLimit = neurons > NEURONS_FREE_LIMIT;

                  return (
                    <tr
                      key={a.id}
                      className={cn(
                        "align-middle transition-colors hover:bg-muted/25",
                        !a.enabled && "opacity-70",
                      )}
                    >
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">{a.label}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {a.provider || (a.kind === "openrouter" ? "OpenRouter" : "OpenAI-compat")}
                          </Badge>
                          {!a.has_api_key && (
                            <Badge variant="warning" className="gap-1 text-[10px]">
                              <AlertTriangle className="size-3" aria-hidden />
                              No key
                            </Badge>
                          )}
                          {isCooling && (
                            <Badge
                              variant="warning"
                              className="text-[10px]"
                              title={live?.cooldown_reason ? `Reason: ${live.cooldown_reason}` : undefined}
                            >
                              {live?.circuit_state === "half_open" ? "Half-open" : "Cooling"}
                              {live?.failures && live.failures > 1 ? ` ×${live.failures}` : ""}
                            </Badge>
                          )}
                          {!isCooling && coolingModelsCount > 0 && (
                            <Badge variant="warning" className="text-[10px]">
                              {coolingModelsCount} model{coolingModelsCount === 1 ? "" : "s"} cooling
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          {a.key_tail && (
                            <span className="font-mono">Key …{a.key_tail}</span>
                          )}
                          {a.kind !== "openai_compat" && a.upstream_label && (
                            <span className="truncate max-w-[200px]" title={a.upstream_label}>
                              {a.upstream_label}
                            </span>
                          )}
                          {usedRoutes.length > 0 && (
                            <span title={usedRoutes.join(", ")}>
                              · {usedRoutes.length} route{usedRoutes.length === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <p className="font-mono text-[12px] text-foreground">
                          {hostOf(a.base_url)}
                        </p>
                        {a.alias && (
                          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            prefix: {a.alias}/
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {caps.length === 0 ? (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {visibleCaps.map((c) => (
                              <Badge key={c.id} variant="default" className="text-[10px]">
                                {c.label}
                              </Badge>
                            ))}
                            {extraCaps > 0 && (
                              <Badge
                                variant="outline"
                                className="text-[10px]"
                                title={caps
                                  .slice(3)
                                  .map((c) => c.label)
                                  .join(", ")}
                              >
                                +{extraCaps}
                              </Badge>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {hasNeurons ? (
                          <div className="w-40 space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground">Neurons</span>
                              <span
                                className={cn(
                                  "font-mono tabular-nums",
                                  overLimit ? "text-destructive font-medium" : "text-foreground",
                                )}
                              >
                                {neuronsFormatted} / 10k
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all",
                                  overLimit
                                    ? "bg-destructive"
                                    : neurons >= NEURONS_FREE_LIMIT * 0.8
                                      ? "bg-warning"
                                      : "bg-success",
                                )}
                                style={{ width: `${neuronsPct}%` }}
                              />
                            </div>
                          </div>
                        ) : a.enabled && a.has_api_key ? (
                          <Badge variant={isCooling ? "warning" : "success"}>
                            {isCooling ? "Cooling" : "Ready"}
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            {!a.has_api_key ? "Missing key" : "Disabled"}
                          </Badge>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <Switch
                          aria-label={`Enable ${a.label}`}
                          checked={a.enabled}
                          disabled={togglingId === a.id}
                          onCheckedChange={(v) => void handleToggle(a.id, v)}
                        />
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {hasOpenCircuit && (
                            <Button
                              type="button"
                              variant="icon"
                              size="icon"
                              className="size-8 text-warning hover:text-foreground"
                              aria-label={`Reset circuit for ${a.label}`}
                              title="Reset circuit breaker"
                              disabled={resettingId === a.id}
                              onClick={() => void handleReset(a.id)}
                            >
                              <RotateCcw className="size-3.5" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="icon"
                            size="icon"
                            className="size-8"
                            aria-label={`Edit ${a.label}`}
                            title={`Edit ${a.label}`}
                            onClick={() => setEditing(a)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="icon"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-destructive"
                            aria-label={`Remove ${a.label}`}
                            title={`Remove ${a.label}`}
                            onClick={() => setRemoving(a)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ListPagination
            total={filtered.length}
            page={safePage}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            noun={filtered.length === 1 ? "provider" : "providers"}
          />
        </>
      )}

      <AddAccountDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        noun="provider"
        title="Model Gateway"
        fields={ADD_PROVIDER_FIELDS}
        labelError={labelError}
        onAdd={onAdd}
        validate={validateAccount}
      />

      {editing && (
        <EditAccountDialog
          account={toGatewayAccount(editing)}
          noun="provider"
          takenLabels={accounts
            .filter((a) => a.id !== editing.id)
            .map((a) => a.label.toLowerCase())}
          labelError={labelError}
          onSave={onEdit}
          onClose={() => setEditing(null)}
        />
      )}

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove provider {removing?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its encrypted API key will be deleted.
              {removing &&
                routeNamesFor(removing.id).length > 0 &&
                ` Routes using it (${routeNamesFor(removing.id).join(", ")}) will skip its targets.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!removing) return;
                const id = removing.id;
                setRemoving(null);
                void onRemove(id);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
