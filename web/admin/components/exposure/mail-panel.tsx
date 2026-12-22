"use client";

import { GatewayCardSkeleton } from "@/components/skeletons";
import {
  GatewayCard,
  type GatewayAccount,
} from "@/components/exposure/gateway-card";
import {
  rtkErrorMessage,
  useDeleteMailAccountMutation,
  useGetMailConfigQuery,
  useDeleteMailAccessKeyMutation,
  usePatchMailAccessKeyMutation,
  usePatchMailAccountMutation,
  usePatchMailConfigMutation,
  usePostMailAccessKeyMutation,
  usePostMailAccountMutation,
  useTestMailMutation,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import { Mail } from "lucide-react";
import { useMemo, useState } from "react";

export function MailPanel({
  onBusy,
}: {
  onBusy: (key: string | null) => void;
}) {
  const { data: config, refetch, isLoading } = useGetMailConfigQuery();
  const [patchConfig] = usePatchMailConfigMutation();
  const [postAccessKey] = usePostMailAccessKeyMutation();
  const [patchAccessKey] = usePatchMailAccessKeyMutation();
  const [deleteAccessKey] = useDeleteMailAccessKeyMutation();
  const [postAccount] = usePostMailAccountMutation();
  const [patchAccount] = usePatchMailAccountMutation();
  const [deleteAccount] = useDeleteMailAccountMutation();
  const [testMail] = useTestMailMutation();

  const [tokenReveal, setTokenReveal] = useState<string | null>(null);

  const baseURL = useMemo(() => {
    const path = config?.gateway_public_path ?? "/mail/api/v1";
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

  const accounts: GatewayAccount[] = (config?.accounts ?? []).map((a) => ({
    id: a.id,
    label: a.label,
    subtitle: a.address,
    enabled: a.enabled,
    warning: a.has_secret ? undefined : "no secret",
  }));

  if (isLoading) return <GatewayCardSkeleton />;

  return (
    <GatewayCard
      icon={Mail}
      title="Mail gateway"
      description="HTTP send through pooled mailboxes — POST /send"
      baseURL={baseURL}
      noun="mailbox"
      enabled={config?.enabled ?? false}
      tokenConfigured={config?.gateway_token_configured ?? false}
      accessKeys={config?.access_keys ?? []}
      accounts={accounts}
      addFields={[
        { name: "label", label: "Label", placeholder: "e.g. notifications" },
        {
          name: "address",
          label: "Email address",
          type: "email",
          placeholder: "name@example.com",
        },
        { name: "secret", label: "App password", type: "password" },
      ]}
      tokenReveal={tokenReveal}
      onDismissToken={() => setTokenReveal(null)}
      testLabel="Test send"
      testDisabledReason={
        !config?.enabled
          ? "Turn the gateway on first"
          : !config?.gateway_token_configured
            ? "Add an access key first"
            : "Add and enable a mailbox with a secret"
      }
      onToggle={(enabled) =>
        act("mail-enable", async () => {
          await patchConfig({ enabled }).unwrap();
          toast.success(
            enabled ? "Mail gateway enabled" : "Mail gateway disabled",
          );
        })
      }
      onCreateAccessKey={(name, expiresIn) =>
        act("mail-key", async () => {
          const res = await postAccessKey({
            name,
            expires_in: expiresIn,
          }).unwrap();
          setTokenReveal(res.token);
          toast.info(`Access key “${name}” created`);
          await refetch();
        })
      }
      onToggleAccessKey={(id, enabled) =>
        act(`mail-key-${id}`, async () => {
          await patchAccessKey({ id, body: { enabled } }).unwrap();
          toast.success(`Key ${enabled ? "enabled" : "disabled"}`);
        })
      }
      onDeleteAccessKey={(id) =>
        act(`mail-key-${id}`, async () => {
          await deleteAccessKey(id).unwrap();
          toast.success("Key deleted");
        })
      }
      onTest={() =>
        act("mail-test", async () => {
          const res = await testMail().unwrap();
          if (res.ok) {
            toast.success(`Test send OK to ${res.to ?? "mailbox"}`);
          } else {
            toast.error("Test send failed", res.error ?? "Test failed");
          }
        })
      }
      onAdd={async (v) => {
        try {
          await postAccount({
            label: v.label,
            address: v.address,
            secret: v.secret,
          }).unwrap();
          toast.success("Mailbox added");
        } catch (e) {
          throw new Error(rtkErrorMessage(e));
        }
      }}
      onToggleAccount={(id, enabled) =>
        act(`mail-acc-${id}`, async () => {
          await patchAccount({ id, body: { enabled } }).unwrap();
          toast.success(`Mailbox ${enabled ? "enabled" : "disabled"}`);
        })
      }
      onRemoveAccount={(id) =>
        act(`mail-del-${id}`, async () => {
          await deleteAccount({ id }).unwrap();
          toast.success("Mailbox removed");
        })
      }
    />
  );
}
