"use client";

import { RouteForm } from "@/components/exposure/gateway-route-form";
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
import { CopyChip } from "@/components/ui/code-block";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  rtkErrorMessage,
  useDeleteLLMRouteMutation,
  useGetLLMMetricsQuery,
  useResetLLMCircuitMutation,
} from "@/lib/api";
import { capabilityLabel } from "@/lib/capabilities";
import { toast } from "@/lib/toast";
import type {
  GatewayAccessKeyView,
  LLMRoute,
  LLMRouteTarget,
  LLMRouteTier,
  OpenRouterAccountView,
} from "@/lib/types";
import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import * as React from "react";

const STRATEGY_LABEL: Record<LLMRouteTier["strategy"], string> = {
  round_robin: "Round robin",
  priority: "Priority",
};

type HealthFilter = "all" | "healthy" | "attention";

export function RoutesTab({
  routes,
  accounts,
  accessKeys,
  onGoToProviders,
}: {
  routes: LLMRoute[];
  accounts: OpenRouterAccountView[];
  accessKeys: GatewayAccessKeyView[];
  onGoToProviders?: () => void;
}) {
  const [editing, setEditing] = React.useState<LLMRoute | "new" | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [capabilityFilter, setCapabilityFilter] = React.useState("all");
  const [healthFilter, setHealthFilter] = React.useState<HealthFilter>("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);

  const [deleteRoute] = useDeleteLLMRouteMutation();
  const [resetCircuit] = useResetLLMCircuitMutation();
  const [resettingKey, setResettingKey] = React.useState<string | null>(null);
  const { data: metrics, refetch: refetchMetrics } = useGetLLMMetricsQuery(
    { window: 24, capability: "" },
    { skip: routes.length === 0, pollingInterval: 15_000 },
  );

  const byId = React.useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  const capabilities = React.useMemo(
    () =>
      Array.from(
        new Set(routes.map((r) => r.capability).filter((c): c is string => Boolean(c))),
      ).sort(),
    [routes],
  );

  const keysFor = React.useCallback(
    (name: string) =>
      accessKeys.filter((k) => !k.expired && k.allowed_models?.includes(name)),
    [accessKeys],
  );

  type TargetCircuitInfo = {
    label: string;
    detail?: string;
    resettable: boolean;
  };

  const targetCircuit = React.useCallback(
    (t: LLMRouteTarget): TargetCircuitInfo | null => {
      const account = byId.get(t.account_id);
      if (!account) return { label: "removed", resettable: false };
      if (!account.enabled || !account.has_api_key) return { label: "off", resettable: false };
      const live = metrics?.providers.find((p) => p.id === t.account_id);
      if (live?.status === "cooling") {
        const state = live.circuit_state === "half_open" ? "half-open" : "cooling";
        const suffix = live.failures && live.failures > 1 ? ` ×${live.failures}` : "";
        return {
          label: `${state}${suffix}`,
          detail: live.cooldown_reason ? `Reason: ${live.cooldown_reason}` : undefined,
          resettable: true,
        };
      }
      const cm = live?.cooling_models?.find((m) => m.model === t.model);
      if (cm) {
        const state = cm.state === "half_open" ? "half-open" : cm.reason === "not_found" ? "404 backoff" : "cooling";
        const suffix = cm.failures && cm.failures > 1 ? ` ×${cm.failures}` : "";
        return {
          label: `${state}${suffix}`,
          detail: `Reason: ${cm.reason}`,
          resettable: true,
        };
      }
      return null;
    },
    [byId, metrics],
  );

  const targetState = React.useCallback(
    (t: LLMRouteTarget): string | null => targetCircuit(t)?.label ?? null,
    [targetCircuit],
  );

  async function handleResetTarget(accountId: string, model: string) {
    const key = `${accountId}/${model}`;
    setResettingKey(key);
    try {
      await resetCircuit({ account_id: accountId, model }).unwrap();
      await refetchMetrics();
      toast.success(`Circuit reset for ${model}`);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setResettingKey(null);
    }
  }

  const routeHasIssue = React.useCallback(
    (r: LLMRoute) =>
      r.tiers.some((tier) => tier.targets.some((t) => targetState(t) !== null)),
    [targetState],
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return routes.filter((r) => {
      if (capabilityFilter !== "all" && r.capability !== capabilityFilter) {
        return false;
      }
      const hasIssue = routeHasIssue(r);
      if (healthFilter === "healthy" && hasIssue) return false;
      if (healthFilter === "attention" && !hasIssue) return false;
      if (!q) return true;
      if (r.name.toLowerCase().includes(q)) return true;
      if (capabilityLabel(r.capability).toLowerCase().includes(q)) return true;
      return r.tiers.some((tier) =>
        tier.targets.some((t) => {
          const accLabel = byId.get(t.account_id)?.label ?? t.account_id;
          return (
            t.model.toLowerCase().includes(q) ||
            accLabel.toLowerCase().includes(q)
          );
        }),
      );
    });
  }, [routes, search, capabilityFilter, healthFilter, routeHasIssue, byId]);

  const attentionCount = React.useMemo(
    () => routes.filter(routeHasIssue).length,
    [routes, routeHasIssue],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    capabilityFilter !== "all" ||
    healthFilter !== "all";

  async function remove(name: string) {
    try {
      await deleteRoute(name).unwrap();
      toast.success(`Route “${name}” deleted`);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  return (
    <section
      aria-label="Routes"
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
              placeholder="Search routes, models, providers…"
              aria-label="Search routes"
              className="h-9 pl-8 pr-8 text-[13px]"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear route search"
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

          {capabilities.length > 0 && (
            <Select
              value={capabilityFilter}
              onValueChange={(v) => {
                setCapabilityFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger
                aria-label="Filter by capability"
                className="h-9 w-full sm:w-[155px] text-[12px]"
              >
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {capabilities.map((c) => (
                  <SelectItem key={c} value={c}>
                    {capabilityLabel(c)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select
            value={healthFilter}
            onValueChange={(v) => {
              setHealthFilter(v as HealthFilter);
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label="Filter by health"
              className="h-9 w-full sm:w-[165px] text-[12px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="healthy">Healthy</SelectItem>
              <SelectItem value="attention">
                Needs attention{attentionCount > 0 ? ` (${attentionCount})` : ""}
              </SelectItem>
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
                setCapabilityFilter("all");
                setHealthFilter("all");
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
          disabled={accounts.length === 0}
          onClick={() => setEditing("new")}
        >
          <Plus className="size-4" aria-hidden />
          Add route
        </Button>
      </div>

      {routes.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <Waypoints className="size-5" aria-hidden />
          </span>
          <h3 className="mt-3 text-[15px] font-medium">No routes yet</h3>
          <p className="mt-1 max-w-md text-[13px] text-muted-foreground">
            Give clients one stable model name—such as{" "}
            <code className="font-mono text-foreground">smart-chat</code>—and configure
            providers, load balancing, and automatic fallbacks behind it.
          </p>
          {accounts.length === 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={onGoToProviders}
            >
              Add a provider first
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="mt-4"
              onClick={() => setEditing("new")}
            >
              <Plus className="size-4" aria-hidden />
              Create your first route
            </Button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-[13px] text-muted-foreground">
            No routes match your current search or filters.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setSearch("");
              setCapabilityFilter("all");
              setHealthFilter("all");
              setPage(1);
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] table-fixed border-collapse text-left text-[13px]">
              <colgroup>
                <col className="w-[240px]" />
                <col className="w-[100px]" />
                <col />
                <col className="w-[130px]" />
                <col className="w-[96px]" />
              </colgroup>
              <thead className="border-b border-border/60 bg-muted/35 text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Fallback chain</th>
                  <th className="px-4 py-2.5">Access</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {pageItems.map((r) => {
                  const boundKeys = keysFor(r.name);
                  const issue = routeHasIssue(r);
                  const totalTargets = r.tiers.reduce(
                    (sum, tier) => sum + tier.targets.length,
                    0,
                  );
                  return (
                    <tr
                      key={r.name}
                      className="align-top transition-colors hover:bg-muted/25"
                    >
                      <td className="px-4 py-3">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="min-w-0 truncate font-mono text-[13px] font-medium text-foreground"
                            title={r.name}
                          >
                            {r.name}
                          </span>
                          {issue && (
                            <span
                              title="One or more targets are cooling, off, or removed"
                              className="inline-flex shrink-0 items-center text-warning"
                            >
                              <AlertTriangle className="size-3.5" aria-hidden />
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="whitespace-nowrap">
                            {r.tiers.length} tier{r.tiers.length === 1 ? "" : "s"} ·{" "}
                            {totalTargets} target{totalTargets === 1 ? "" : "s"}
                          </span>
                          <CopyChip value={r.name} label={`Copy ${r.name}`} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="default" className="whitespace-nowrap">
                          {capabilityLabel(r.capability)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-1.5">
                          {r.tiers.map((tier, ti) => (
                            <div
                              key={ti}
                              className="rounded-xl bg-muted/45 px-2.5 py-2 ring-1 ring-border/60"
                            >
                              <div className="mb-1 flex items-center gap-1.5">
                                {ti > 0 && (
                                  <ArrowRight
                                    className="size-3 shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                )}
                                <span className="text-[10px] font-semibold tabular-nums text-muted-foreground">
                                  T{ti + 1}
                                </span>
                                {tier.targets.length > 1 && (
                                  <span className="rounded bg-background px-1.5 py-px text-[10px] font-medium text-muted-foreground ring-1 ring-border/50">
                                    {STRATEGY_LABEL[tier.strategy]}
                                  </span>
                                )}
                              </div>
                              <ul className="space-y-1">
                                {tier.targets.map((t) => {
                                  const circuit = targetCircuit(t);
                                  const providerName =
                                    byId.get(t.account_id)?.label ?? t.account_id;
                                  const tKey = `${t.account_id}/${t.model}`;
                                  return (
                                    <li
                                      key={tKey}
                                      className="flex min-w-0 items-center gap-1.5 font-mono text-[11px]"
                                      title={`${providerName} · ${t.model}`}
                                    >
                                      <span className="shrink-0 truncate max-w-[160px] text-muted-foreground">
                                        {providerName}
                                      </span>
                                      <span className="shrink-0 text-muted-foreground/50">·</span>
                                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                        {t.model}
                                      </span>
                                      {circuit && (
                                        <span className="inline-flex shrink-0 items-center gap-1">
                                          <Badge
                                            variant="warning"
                                            className="px-1.5 py-0 text-[10px]"
                                            title={circuit.detail}
                                          >
                                            {circuit.label}
                                          </Badge>
                                          {circuit.resettable && (
                                            <button
                                              type="button"
                                              aria-label={`Reset circuit for ${t.model}`}
                                              title="Reset circuit breaker"
                                              disabled={resettingKey === tKey}
                                              onClick={() =>
                                                void handleResetTarget(t.account_id, t.model)
                                              }
                                              className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-40"
                                            >
                                              <RotateCcw className="size-3" />
                                            </button>
                                          )}
                                        </span>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {boundKeys.length > 0 ? (
                          <span
                            className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground"
                            title={boundKeys.map((k) => k.name).join(", ")}
                          >
                            <KeyRound className="size-3.5 shrink-0" aria-hidden />
                            {boundKeys.length} key{boundKeys.length === 1 ? "" : "s"}
                          </span>
                        ) : (
                          <span className="whitespace-nowrap text-[12px] text-muted-foreground">
                            All keys
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="icon"
                            size="icon"
                            className="size-8"
                            aria-label={`Edit ${r.name}`}
                            title={`Edit ${r.name}`}
                            onClick={() => setEditing(r)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="icon"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-destructive"
                            aria-label={`Delete ${r.name}`}
                            title={`Delete ${r.name}`}
                            onClick={() => setRemoving(r.name)}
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
            noun={filtered.length === 1 ? "route" : "routes"}
          />
        </>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="h-[min(92dvh,760px)] max-w-5xl">
          {editing !== null && (
            <RouteForm
              route={editing === "new" ? null : editing}
              accounts={accounts}
              takenNames={routes.map((r) => r.name)}
              onClose={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete route {removing}?</AlertDialogTitle>
            <AlertDialogDescription>
              Requests for “{removing}” will no longer follow these tiers; the name is sent to
              providers as a plain model id.
              {removing &&
                keysFor(removing).length > 0 &&
                ` These keys keep it in their allowlist: ${keysFor(removing)
                  .map((k) => k.name)
                  .join(", ")}.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void remove(removing)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
