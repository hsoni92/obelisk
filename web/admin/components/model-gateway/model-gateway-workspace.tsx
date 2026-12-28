"use client";

import { EndpointDocs } from "@/components/exposure/endpoint-docs";
import type { KeyModelScope } from "@/components/exposure/gateway-access-keys";
import { LLMMetricsPanel } from "@/components/exposure/llm-metrics";
import { PageHeader } from "@/components/layout/page-header";
import { AccessKeysTab } from "@/components/model-gateway/access-keys-tab";
import { ProvidersTab } from "@/components/model-gateway/providers-tab";
import { RoutesTab } from "@/components/model-gateway/routes-tab";
import { GatewayCardSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyChip } from "@/components/ui/code-block";
import { StatusDot } from "@/components/ui/status-dot";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  rtkErrorMessage,
  useDeleteOpenRouterAccessKeyMutation,
  useDeleteOpenRouterAccountMutation,
  useGetLLMMetricsQuery,
  useGetOpenRouterConfigQuery,
  useGetProviderCatalogQuery,
  usePatchOpenRouterAccessKeyMutation,
  usePatchOpenRouterAccountMutation,
  usePatchOpenRouterConfigMutation,
  usePostOpenRouterAccessKeyMutation,
  usePostOpenRouterAccountMutation,
  useResetLLMCircuitMutation,
  useTestOpenRouterMutation,
  useValidateProviderMutation,
} from "@/lib/api";
import { CAPABILITIES } from "@/lib/capabilities";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  Activity,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Link2,
  Loader2,
  Server,
  Waypoints,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";

type GatewayTab = "activity" | "routes" | "providers" | "keys";

const ignoreOpen = () => {};

function TabCount({ count, alert }: { count: number; alert?: boolean }) {
  return (
    <span
      className={cn(
        "ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-medium tabular-nums",
        alert
          ? "bg-warning/20 text-warning"
          : "bg-muted text-muted-foreground group-data-[state=active]:bg-white/20 group-data-[state=active]:text-inherit",
      )}
    >
      {count}
    </span>
  );
}

export function ModelGatewayWorkspace() {
  const { data: config, refetch, isLoading } = useGetOpenRouterConfigQuery();
  const modelsQuery = useGetProviderCatalogQuery();
  const { data: metrics, refetch: refetchMetrics } = useGetLLMMetricsQuery(
    { window: 24, capability: "" },
    { pollingInterval: 15_000 },
  );
  const [resetCircuit] = useResetLLMCircuitMutation();

  const [patchConfig] = usePatchOpenRouterConfigMutation();
  const [postAccessKey] = usePostOpenRouterAccessKeyMutation();
  const [patchAccessKey] = usePatchOpenRouterAccessKeyMutation();
  const [deleteAccessKey] = useDeleteOpenRouterAccessKeyMutation();
  const [postAccount] = usePostOpenRouterAccountMutation();
  const [validateProvider] = useValidateProviderMutation();
  const [patchAccount] = usePatchOpenRouterAccountMutation();
  const [deleteAccount] = useDeleteOpenRouterAccountMutation();
  const [testOpenRouter] = useTestOpenRouterMutation();

  const [activeTab, setActiveTab] = useState<GatewayTab | null>(null);
  const [togglingEnabled, setTogglingEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tokenReveal, setTokenReveal] = useState<string | null>(null);

  const routes = useMemo(() => config?.routes ?? [], [config?.routes]);
  const accounts = useMemo(() => config?.accounts ?? [], [config?.accounts]);
  const accessKeys = useMemo(() => config?.access_keys ?? [], [config?.access_keys]);

  const usableProviders = accounts.filter((a) => a.enabled && a.has_api_key).length;
  const activeKeys = accessKeys.filter((k) => k.enabled && !k.expired).length;
  const enabled = config?.enabled ?? false;
  const tokenConfigured = config?.gateway_token_configured ?? false;
  const ready = enabled && tokenConfigured && usableProviders > 0;

  // Smart default: land directly on Providers for first-time setup, otherwise Activity.
  const currentTab: GatewayTab =
    activeTab ?? (accounts.length === 0 ? "providers" : "activity");

  const coolingProvidersCount = useMemo(
    () => (metrics?.providers ?? []).filter((p) => p.status === "cooling").length,
    [metrics],
  );

  const validateAccount = useCallback(
    (v: Record<string, string>) =>
      validateProvider({
        kind: v.kind,
        base_url: v.base_url || undefined,
        api_key: v.api_key,
      })
        .unwrap()
        .catch((e: unknown) => {
          throw new Error(rtkErrorMessage(e));
        }),
    [validateProvider],
  );

  const keyModels: KeyModelScope = useMemo(
    () => ({
      catalog: {
        routes: routes.map((r) => ({ name: r.name })),
        providers: modelsQuery.data?.providers ?? [],
      },
      loading: modelsQuery.isLoading,
      error: modelsQuery.error ? rtkErrorMessage(modelsQuery.error) : undefined,
      onOpen: ignoreOpen,
      onSave: async (id, models, capabilities) => {
        try {
          await patchAccessKey({
            id,
            body: { allowed_models: models, allowed_capabilities: capabilities },
          }).unwrap();
          toast.success("Key access updated");
        } catch (e) {
          toast.error(rtkErrorMessage(e));
          throw e;
        }
      },
    }),
    [routes, modelsQuery.data, modelsQuery.isLoading, modelsQuery.error, patchAccessKey],
  );

  const baseURL = useMemo(() => {
    const path = config?.gateway_public_path ?? "/ai/v1";
    return typeof window === "undefined" ? path : `${window.location.origin}${path}`;
  }, [config?.gateway_public_path]);

  const capabilitiesOf = useCallback(
    (accountId: string) => {
      const models =
        modelsQuery.data?.providers.find((p) => p.account_id === accountId)?.models ?? [];
      const found = new Set(models.map((m) => m.capability));
      return CAPABILITIES.filter((c) => found.has(c.id));
    },
    [modelsQuery.data],
  );

  const offered = useMemo(
    () =>
      CAPABILITIES.filter((c) =>
        accounts.some(
          (a) => a.enabled && capabilitiesOf(a.id).some((x) => x.id === c.id),
        ),
      ).map((c) => c.id),
    [accounts, capabilitiesOf],
  );

  const labelError = useCallback(
    (label: string, accountId?: string) => {
      if (!/^[A-Za-z0-9]([A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/.test(label)) {
        return "Use up to 40 letters, digits, '.', '_' or '-', starting and ending with a letter or digit.";
      }
      const name = label.toLowerCase();
      const taken = accounts.some(
        (a) => a.id !== accountId && (a.label.toLowerCase() === name || a.alias === name),
      );
      return taken ? "Another provider already uses this name." : undefined;
    },
    [accounts],
  );

  const testDisabledReason = !enabled
    ? "Turn the gateway on first"
    : !tokenConfigured
      ? "Add an access key first"
      : usableProviders === 0
        ? "Add and enable a provider with a key"
        : undefined;

  async function handleToggleGateway(next: boolean) {
    setTogglingEnabled(true);
    try {
      await patchConfig({ enabled: next }).unwrap();
      toast.success(next ? "Gateway enabled" : "Gateway disabled");
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setTogglingEnabled(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    try {
      const res = await testOpenRouter({
        gateway_url: config?.gateway_local_base_url ?? "http://127.0.0.1:18081",
      }).unwrap();
      if (res.ok) {
        toast.success(`Test OK (HTTP ${res.status_code})`);
      } else {
        const detail =
          ("message" in res && typeof res.message === "string" && res.message) ||
          res.body_preview?.trim() ||
          res.error ||
          `HTTP ${res.status_code ?? "?"}`;
        toast.error("Gateway test failed", detail);
      }
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setTesting(false);
    }
  }

  if (isLoading) {
    return (
      <>
        <PageHeader section="model-gateway" />
        <GatewayCardSkeleton />
      </>
    );
  }

  const setupSteps = [
    {
      id: "provider",
      label: "Add a provider",
      done: usableProviders > 0,
      onClick: () => setActiveTab("providers"),
    },
    {
      id: "key",
      label: "Create an access key",
      done: tokenConfigured,
      onClick: () => setActiveTab("keys"),
    },
    {
      id: "enable",
      label: "Enable gateway",
      done: enabled,
      onClick: () => void handleToggleGateway(true),
    },
  ];

  const statusLabel = !enabled
    ? "Disabled"
    : ready
      ? coolingProvidersCount > 0
        ? `Live · ${coolingProvidersCount} cooling`
        : "Live"
      : "Needs setup";

  const statusTone = !enabled
    ? "default"
    : ready
      ? coolingProvidersCount > 0
        ? "warning"
        : "success"
      : "warning";

  return (
    <div className="space-y-4">
      <PageHeader
        section="model-gateway"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusTone} className="gap-1.5 py-1 pr-3 text-[12px]">
              <StatusDot
                tone={
                  !enabled
                    ? "idle"
                    : ready && coolingProvidersCount === 0
                      ? "ok"
                      : "warn"
                }
              />
              {statusLabel}
            </Badge>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-[12px]"
                      disabled={Boolean(testDisabledReason) || testing}
                      onClick={() => void handleTest()}
                    >
                      {testing ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <FlaskConical className="size-3.5" aria-hidden />
                      )}
                      Test /models
                    </Button>
                  </span>
                </TooltipTrigger>
                {testDisabledReason && (
                  <TooltipContent>{testDisabledReason}</TooltipContent>
                )}
              </Tooltip>
            </TooltipProvider>

            <div className="inline-flex h-8 items-center rounded-full border border-border/70 bg-card px-3 shadow-rb-1">
              <EndpointDocs baseURL={baseURL} offered={offered} />
            </div>

            <div className="inline-flex h-8 items-center gap-2 rounded-full border border-border/70 bg-card pl-3 pr-1.5 shadow-rb-1">
              <span className="text-[12px] font-medium text-muted-foreground">
                {enabled ? "On" : "Off"}
              </span>
              <Switch
                aria-label="Enable Model Gateway"
                checked={enabled}
                disabled={togglingEnabled}
                onCheckedChange={(v) => void handleToggleGateway(v)}
              />
            </div>
          </div>
        }
      />

      {/* Compact endpoint & summary bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 shadow-rb-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Link2 className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">OpenAI-compatible base URL</p>
            <div className="flex min-w-0 items-center gap-2">
              <code className="truncate font-mono text-[13px] font-medium text-foreground">
                {baseURL}
              </code>
              <CopyChip value={baseURL} label="Copy base URL" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground sm:shrink-0">
          <span className="tabular-nums">
            <span className="font-semibold text-foreground">{usableProviders}</span> / {accounts.length} providers ready
          </span>
          <span className="tabular-nums">
            <span className="font-semibold text-foreground">{routes.length}</span> routes
          </span>
          <span className="tabular-nums">
            <span className="font-semibold text-foreground">{activeKeys}</span> active keys
          </span>
        </div>
      </div>

      {/* Onboarding checklist — disappears once live */}
      {!ready && (
        <div
          role="group"
          aria-label="Gateway setup progress"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-border bg-card/70 px-4 py-2.5"
        >
          <span className="text-[12px] font-medium text-muted-foreground">
            Quick setup:
          </span>
          {setupSteps.map((step, i) => (
            <button
              key={step.id}
              type="button"
              onClick={step.onClick}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] transition-colors",
                step.done
                  ? "bg-success-tint text-success"
                  : "bg-muted text-foreground hover:bg-muted/80",
              )}
            >
              {step.done ? (
                <CheckCircle2 className="size-3.5" aria-hidden />
              ) : (
                <span className="flex size-4 items-center justify-center rounded-full bg-card text-[10px] font-semibold tabular-nums">
                  {i + 1}
                </span>
              )}
              {step.label}
            </button>
          ))}
        </div>
      )}

      {/* Main tabbed workspace */}
      <Tabs
        value={currentTab}
        onValueChange={(v) => setActiveTab(v as GatewayTab)}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="Model Gateway sections">
            <TabsTrigger value="activity" className="group inline-flex items-center gap-1.5">
              <Activity className="size-3.5" aria-hidden />
              Activity
            </TabsTrigger>
            <TabsTrigger value="routes" className="group inline-flex items-center gap-1">
              <Waypoints className="size-3.5" aria-hidden />
              Routes
              <TabCount count={routes.length} />
            </TabsTrigger>
            <TabsTrigger value="providers" className="group inline-flex items-center gap-1">
              <Server className="size-3.5" aria-hidden />
              Providers
              <TabCount count={accounts.length} alert={coolingProvidersCount > 0} />
            </TabsTrigger>
            <TabsTrigger value="keys" className="group inline-flex items-center gap-1">
              <KeyRound className="size-3.5" aria-hidden />
              Access keys
              <TabCount count={accessKeys.length} />
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="activity" className="mt-0">
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-rb-1">
            <LLMMetricsPanel className="p-4 sm:p-5" />
          </div>
        </TabsContent>

        <TabsContent value="routes" className="mt-0">
          <RoutesTab
            routes={routes}
            accounts={accounts}
            accessKeys={accessKeys}
            onGoToProviders={() => setActiveTab("providers")}
          />
        </TabsContent>

        <TabsContent value="providers" className="mt-0">
          <ProvidersTab
            accounts={accounts}
            routes={routes}
            catalog={modelsQuery.data}
            metrics={metrics}
            labelError={labelError}
            validateAccount={validateAccount}
            onAdd={async (v) => {
              try {
                await postAccount({
                  label: v.label,
                  api_key: v.api_key,
                  kind: v.kind,
                  base_url: v.base_url || undefined,
                }).unwrap();
                toast.success("Provider added");
              } catch (e) {
                throw new Error(rtkErrorMessage(e));
              }
            }}
            onToggle={async (id, next) => {
              try {
                await patchAccount({ id, body: { enabled: next } }).unwrap();
                toast.success(`Provider ${next ? "enabled" : "disabled"}`);
              } catch (e) {
                toast.error(rtkErrorMessage(e));
              }
            }}
            onEdit={async (id, edit) => {
              try {
                await patchAccount({ id, body: edit }).unwrap();
                toast.success(edit.api_key ? "Provider key updated" : "Provider renamed");
              } catch (e) {
                throw new Error(rtkErrorMessage(e));
              }
            }}
            onRemove={async (id) => {
              try {
                await deleteAccount({ id }).unwrap();
                toast.success("Provider removed");
              } catch (e) {
                toast.error(rtkErrorMessage(e));
              }
            }}
            onResetCircuit={async (accountId) => {
              try {
                await resetCircuit({ account_id: accountId }).unwrap();
                await refetchMetrics();
                toast.success("Circuit breaker reset");
              } catch (e) {
                toast.error(rtkErrorMessage(e));
              }
            }}
          />
        </TabsContent>

        <TabsContent value="keys" className="mt-0">
          <AccessKeysTab
            keys={accessKeys}
            tokenReveal={tokenReveal}
            onDismissToken={() => setTokenReveal(null)}
            models={keyModels}
            onCreate={async (name, expiresIn, allowedModels, allowedCapabilities) => {
              try {
                const res = await postAccessKey({
                  name,
                  expires_in: expiresIn,
                  allowed_models: allowedModels,
                  allowed_capabilities: allowedCapabilities,
                }).unwrap();
                setTokenReveal(res.token);
                toast.info(`Access key “${name}” created`);
                await refetch();
              } catch (e) {
                toast.error(rtkErrorMessage(e));
                throw e;
              }
            }}
            onToggle={async (id, next) => {
              try {
                await patchAccessKey({ id, body: { enabled: next } }).unwrap();
                toast.success(`Key ${next ? "enabled" : "disabled"}`);
              } catch (e) {
                toast.error(rtkErrorMessage(e));
              }
            }}
            onDelete={async (id) => {
              try {
                await deleteAccessKey(id).unwrap();
                toast.success("Key deleted");
              } catch (e) {
                toast.error(rtkErrorMessage(e));
              }
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
