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
  usePatchOpenRouterAccessKeyMutation,
  usePatchOpenRouterAccountMutation,
  usePatchOpenRouterConfigMutation,
  usePostOpenRouterAccessKeyMutation,
  usePostOpenRouterAccountMutation,
  useValidateProviderMutation,
  useTestOpenRouterMutation,
} from "@/lib/api";
import { LLMMetricsPanel } from "@/components/exposure/llm-metrics";
import { GatewayRoutes } from "@/components/exposure/gateway-routes";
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

export function OpenRouterPanel({
  onBusy,
}: {
  onBusy: (key: string | null) => void;
}) {
  const { data: config, refetch, isLoading } = useGetOpenRouterConfigQuery();
  const [patchConfig] = usePatchOpenRouterConfigMutation();
  const [postAccessKey] = usePostOpenRouterAccessKeyMutation();
  const [patchAccessKey] = usePatchOpenRouterAccessKeyMutation();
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

  // The model catalog is only fetched once a key dialog needs it.
  const [catalogRequested, setCatalogRequested] = useState(false);
  const requestCatalog = useCallback(() => setCatalogRequested(true), []);
  const modelsQuery = useGetProviderCatalogQuery(undefined, {
    skip: !catalogRequested,
  });
  const routes = useMemo(() => config?.routes ?? [], [config?.routes]);
  const keyModels: KeyModelScope = useMemo(
    () => ({
      catalog: {
        routes: routes.map((r) => ({ name: r.name })),
        providers: modelsQuery.data?.providers ?? [],
      },
      loading: catalogRequested && modelsQuery.isLoading,
      error:
        catalogRequested && modelsQuery.error
          ? rtkErrorMessage(modelsQuery.error)
          : undefined,
      onOpen: requestCatalog,
      onSave: async (id, models) => {
        try {
          await patchAccessKey({
            id,
            body: { allowed_models: models },
          }).unwrap();
          toast.success(
            models.length === 0
              ? "Key can use all models"
              : `Key limited to ${models.length} model${models.length === 1 ? "" : "s"}`,
          );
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
      catalogRequested,
      requestCatalog,
      patchAccessKey,
    ],
  );

  const baseURL = useMemo(() => {
    const path = config?.gateway_public_path ?? "/llm/v1";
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

  const accounts: GatewayAccount[] = (config?.accounts ?? []).map((a) => ({
    id: a.id,
    label: a.label,
    provider: a.provider,
    subtitle: [
      a.kind === "openai_compat" ? hostOf(a.base_url) : a.upstream_label,
      a.key_tail ? `…${a.key_tail}` : undefined,
    ]
      .filter(Boolean)
      .join(" · "),
    enabled: a.enabled,
    warning: a.has_api_key ? undefined : "no key",
    removeNote: routeNote(a.id),
  }));

  if (isLoading) return <GatewayCardSkeleton />;

  return (
    <GatewayCard
      icon={Sparkles}
      aside={<LLMMetricsPanel />}
      extra={
        <GatewayRoutes
          routes={routes}
          accounts={config?.accounts ?? []}
          accessKeys={config?.access_keys ?? []}
        />
      }
      title="LLM Gateway"
      description="One OpenAI-compatible endpoint: named routes with fallbacks, or direct models"
      baseURL={baseURL}
      noun="provider"
      enabled={config?.enabled ?? false}
      tokenConfigured={config?.gateway_token_configured ?? false}
      accessKeys={config?.access_keys ?? []}
      accounts={accounts}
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
      onCreateAccessKey={(name, expiresIn, allowedModels) =>
        act("or-key", async () => {
          const res = await postAccessKey({
            name,
            expires_in: expiresIn,
            allowed_models: allowedModels,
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
      onRemoveAccount={(id) =>
        act(`or-del-${id}`, async () => {
          await deleteAccount({ id }).unwrap();
          toast.success("Provider removed");
        })
      }
    />
  );
}
