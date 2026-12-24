"use client";

import { GatewayCardSkeleton } from "@/components/skeletons";
import {
  GatewayCard,
  type GatewayAccount,
} from "@/components/exposure/gateway-card";
import type { KeyModelScope } from "@/components/exposure/gateway-access-keys";
import {
  rtkErrorMessage,
  useDeleteOpenRouterAccountMutation,
  useGetOpenRouterConfigQuery,
  useGetProviderCatalogQuery,
  useDeleteOpenRouterAccessKeyMutation,
  usePatchOpenRouterAccessKeyMutation,
  usePatchOpenRouterAccountMutation,
  usePatchOpenRouterConfigMutation,
  usePostOpenRouterAccessKeyMutation,
  usePostOpenRouterAccountMutation,
  useValidateProviderMutation,
  useTestOpenRouterMutation,
} from "@/lib/api";
import { LLMMetricsPanel } from "@/components/exposure/llm-metrics";
import { EndpointDocs } from "@/components/exposure/endpoint-docs";
import { GatewayRoutes } from "@/components/exposure/gateway-routes";
import { CAPABILITIES } from "@/lib/capabilities";
import { toast } from "@/lib/toast";
import { Sparkles } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The catalog is already loading with the page, so opening a dialog needs nothing more. */
const ignoreOpen = () => {};

export function OpenRouterPanel({
  onBusy,
}: {
  onBusy: (key: string | null) => void;
}) {
  const { data: config, refetch, isLoading } = useGetOpenRouterConfigQuery();
  const [patchConfig] = usePatchOpenRouterConfigMutation();
  const [postAccessKey] = usePostOpenRouterAccessKeyMutation();
  const [patchAccessKey] = usePatchOpenRouterAccessKeyMutation();
  const [deleteAccessKey] = useDeleteOpenRouterAccessKeyMutation();
  const [postAccount] = usePostOpenRouterAccountMutation();
  const [validateProvider] = useValidateProviderMutation();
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
  const [patchAccount] = usePatchOpenRouterAccountMutation();
  const [deleteAccount] = useDeleteOpenRouterAccountMutation();
  const [testOpenRouter] = useTestOpenRouterMutation();

  const [tokenReveal, setTokenReveal] = useState<string | null>(null);

  // Fetched with the page: provider rows and the endpoint list show what each one offers.
  const modelsQuery = useGetProviderCatalogQuery();
  const routes = useMemo(() => config?.routes ?? [], [config?.routes]);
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
    [
      routes,
      modelsQuery.data,
      modelsQuery.isLoading,
      modelsQuery.error,
      patchAccessKey,
    ],
  );

  const baseURL = useMemo(() => {
    const path = config?.gateway_public_path ?? "/ai/v1";
    return typeof window === "undefined"
      ? path
      : `${window.location.origin}${path}`;
  }, [config?.gateway_public_path]);

  async function act(key: string, fn: () => Promise<void>) {
    onBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      onBusy(null);
    }
  }

  function routeNote(accountId: string) {
    const names = routes
      .filter((r) => r.tiers.some((t) => t.targets.some((x) => x.account_id === accountId)))
      .map((r) => r.name);
    return names.length
      ? `Routes using it (${names.join(", ")}) will skip its targets.`
      : undefined;
  }

  /** Capabilities a provider's models cover; models it says nothing about don't count. */
  function capabilitiesOf(accountId: string) {
    const models =
      modelsQuery.data?.providers.find((p) => p.account_id === accountId)?.models ?? [];
    const found = new Set(models.map((m) => m.capability));
    return CAPABILITIES.filter((c) => found.has(c.id));
  }
  const offered = CAPABILITIES.filter((c) =>
    (config?.accounts ?? []).some(
      (a) => a.enabled && capabilitiesOf(a.id).some((x) => x.id === c.id),
    ),
  ).map((c) => c.id);

  const accounts: GatewayAccount[] = (config?.accounts ?? []).map((a) => {
    const openRouter = a.kind !== "openai_compat";
    const offers = capabilitiesOf(a.id).map((c) => c.label.toLowerCase());
    const NEURONS_FREE_LIMIT = 10_000;
    const neuronsFormatted =
      a.neurons_used !== undefined
        ? a.neurons_used < 10
          ? a.neurons_used.toFixed(2)
          : Math.round(a.neurons_used).toLocaleString()
        : undefined;
    const overFreeLimit = (a.neurons_used ?? 0) > NEURONS_FREE_LIMIT;
    const neuronsLabel = neuronsFormatted
      ? overFreeLimit
        ? `${neuronsFormatted} neurons used today (over 10,000 free limit)`
        : `${neuronsFormatted} / 10,000 neurons today`
      : undefined;
    const details: GatewayAccount["details"] = [
      { label: "Endpoint", value: hostOf(a.base_url) },
      { label: "Model suffix", value: a.alias ? `@${a.alias}` : "" },
      { label: "Key", value: a.key_tail ? `…${a.key_tail}` : "" },
      // OpenRouter's own name for the key; for other providers there is none.
      { label: "Key name", value: (openRouter && a.upstream_label) || "" },
      { label: "Offers", value: offers.join(", ") },
      ...(a.neurons_used !== undefined && neuronsFormatted
        ? [
            {
              label: "Neurons today",
              value: overFreeLimit
                ? `${neuronsFormatted} / 10,000 (over limit)`
                : `${neuronsFormatted} / 10,000`,
              progress: {
                value: a.neurons_used,
                max: NEURONS_FREE_LIMIT,
                tone: overFreeLimit
                  ? ("danger" as const)
                  : a.neurons_used >= NEURONS_FREE_LIMIT * 0.8
                    ? ("warning" as const)
                    : ("default" as const),
              },
            },
          ]
        : []),
    ].filter((d) => d.value);
    return {
      id: a.id,
      label: a.label,
      namespace: (a.provider || hostOf(a.base_url)).toLowerCase().replace(/\s+/g, "-"),
      subtitle: neuronsLabel,
      details,
      enabled: a.enabled,
      warning: a.has_api_key ? undefined : "no key",
      removeNote: routeNote(a.id),
    };
  });

  if (isLoading) return <GatewayCardSkeleton />;

  return (
    <GatewayCard
      icon={Sparkles}
      aside={<LLMMetricsPanel />}
      endpointDocs={<EndpointDocs baseURL={baseURL} offered={offered} />}
      extra={
        <GatewayRoutes
          routes={routes}
          accounts={config?.accounts ?? []}
          accessKeys={config?.access_keys ?? []}
        />
      }
      title="Model Gateway"
      description="One OpenAI-style API for chat, images, speech, decisions and more: named routes with fallbacks, or direct models"
      baseURL={baseURL}
      noun="provider"
      enabled={config?.enabled ?? false}
      tokenConfigured={config?.gateway_token_configured ?? false}
      accessKeys={config?.access_keys ?? []}
      accounts={accounts}
      labelError={(label, accountId) => {
        // Mirrors ValidateProviderLabel and ProviderLabelTaken, which have the final say.
        if (!/^[A-Za-z0-9]([A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/.test(label))
          return "Use up to 40 letters, digits, '.', '_' or '-', starting and ending with a letter or digit.";
        const name = label.toLowerCase();
        const taken = (config?.accounts ?? []).some(
          (a) => a.id !== accountId && (a.label.toLowerCase() === name || a.alias === name),
        );
        return taken ? "Another provider already uses this name." : undefined;
      }}
      addFields={[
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
      ]}
      tokenReveal={tokenReveal}
      onDismissToken={() => setTokenReveal(null)}
      testLabel="Test /models"
      testDisabledReason={
        !config?.enabled
          ? "Turn the gateway on first"
          : !config?.gateway_token_configured
            ? "Add an access key first"
            : "Add and enable a provider with a key"
      }
      onToggle={(enabled) =>
        act("or-enable", async () => {
          await patchConfig({ enabled }).unwrap();
          toast.success(enabled ? "Gateway enabled" : "Gateway disabled");
        })
      }
      keyModels={keyModels}
      onCreateAccessKey={(name, expiresIn, allowedModels, allowedCapabilities) =>
        act("or-key", async () => {
          const res = await postAccessKey({
            name,
            expires_in: expiresIn,
            allowed_models: allowedModels,
            allowed_capabilities: allowedCapabilities,
          }).unwrap();
          setTokenReveal(res.token);
          toast.info(`Access key “${name}” created`);
          await refetch();
        })
      }
      onToggleAccessKey={(id, enabled) =>
        act(`or-key-${id}`, async () => {
          await patchAccessKey({ id, body: { enabled } }).unwrap();
          toast.success(`Key ${enabled ? "enabled" : "disabled"}`);
        })
      }
      onDeleteAccessKey={(id) =>
        act(`or-key-${id}`, async () => {
          await deleteAccessKey(id).unwrap();
          toast.success("Key deleted");
        })
      }
      onTest={() =>
        act("or-test", async () => {
          const res = await testOpenRouter({
            gateway_url:
              config?.gateway_local_base_url ?? "http://127.0.0.1:18081",
          }).unwrap();
          if (res.ok) {
            toast.success(`Test OK (HTTP ${res.status_code})`);
          } else {
            const detail =
              ("message" in res &&
                typeof res.message === "string" &&
                res.message) ||
              res.body_preview?.trim() ||
              res.error ||
              `HTTP ${res.status_code ?? "?"}`;
            toast.error("Gateway test failed", detail);
          }
        })
      }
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
      onToggleAccount={(id, enabled) =>
        act(`or-acc-${id}`, async () => {
          await patchAccount({ id, body: { enabled } }).unwrap();
          toast.success(`Provider ${enabled ? "enabled" : "disabled"}`);
        })
      }
      onEditAccount={async (id, edit) => {
        try {
          await patchAccount({ id, body: edit }).unwrap();
          toast.success(edit.api_key ? "Provider key updated" : "Provider renamed");
        } catch (e) {
          throw new Error(rtkErrorMessage(e));
        }
      }}
      onRemoveAccount={(id) =>
        act(`or-del-${id}`, async () => {
          await deleteAccount({ id }).unwrap();
          toast.success("Provider removed");
        })
      }
    />
  );
}
