"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface VaultIntegrationDocsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  environments: string[];
  defaultEnv: string;
  token?: string | null;
}

type DocTab = "urls" | "k3s" | "curl" | "openbao";

function CopyRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`Copied ${label}`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  return (
    <div className="space-y-1 rounded-md border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">{label}</p>
          {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
        </div>
        <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 gap-1.5 text-[11px]" onClick={() => void handleCopy()}>
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-background px-2.5 py-2 font-mono text-[11px] leading-relaxed text-foreground border">
        {value}
      </pre>
    </div>
  );
}

export function VaultIntegrationDocs({
  open,
  onOpenChange,
  projectId,
  environments,
  defaultEnv,
  token,
}: VaultIntegrationDocsProps) {
  const [tab, setTab] = useState<DocTab>("urls");
  const [env, setEnv] = useState<string>(defaultEnv || environments[0] || "production");

  const activeEnv = environments.includes(env) ? env : defaultEnv || environments[0] || "production";
  const baseUrl =
    typeof window !== "undefined" ? `${window.location.origin}` : "https://<your-obelisk-vault-url>";
  const tok = token || "obk_vault_<your-token>";
  const exampleKey = "DATABASE_URL";

  const dotenvUrl = `${baseUrl}/v1/projects/${projectId}/environments/${activeEnv}/env`;
  const jsonEnvUrl = `${dotenvUrl}?format=json`;
  const singleSecretUrl = `${baseUrl}/v1/projects/${projectId}/environments/${activeEnv}/secrets/${exampleKey}`;
  const kv2EnvUrl = `${baseUrl}/v1/secret/data/${projectId}/${activeEnv}`;
  const kv2SecretUrl = `${kv2EnvUrl}/${exampleKey}`;
  const kv2MetaUrl = `${baseUrl}/v1/secret/metadata/${projectId}/${activeEnv}`;
  const lookupUrl = `${baseUrl}/v1/auth/token/lookup-self`;

  const esoTokenCmd = `kubectl create secret generic obelisk-vault-token \\
  --namespace external-secrets \\
  --from-literal=token='${tok}'`;

  const clusterStoreYaml = `apiVersion: external-secrets.io/v1beta1
kind: ClusterSecretStore
metadata:
  name: obelisk-vault
spec:
  provider:
    vault:
      server: "${baseUrl}"
      path: "secret"
      version: "v2"
      auth:
        tokenSecretRef:
          name: obelisk-vault-token
          namespace: external-secrets
          key: token`;

  const externalSecretYaml = `apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: ${projectId}-env
  namespace: default
spec:
  refreshInterval: 1m
  secretStoreRef:
    name: obelisk-vault
    kind: ClusterSecretStore
  target:
    name: ${projectId}-env
  dataFrom:
    - extract:
        key: "${projectId}/${activeEnv}"`;

  const curlDotenv = `curl -sfH "Authorization: Bearer ${tok}" \\
  "${dotenvUrl}" -o .env`;

  const curlJson = `curl -sfH "Authorization: Bearer ${tok}" \\
  "${jsonEnvUrl}"`;

  const curlKv2 = `curl -sfH "X-Vault-Token: ${tok}" \\
  "${kv2SecretUrl}"`;

  const baoSnippet = `export VAULT_ADDR="${baseUrl}"
export VAULT_TOKEN="${tok}"

# Read entire environment as OpenBao KV v2
bao kv get secret/${projectId}/${activeEnv}

# Read a single secret
bao kv get -field=value secret/${projectId}/${activeEnv}/${exampleKey}`;

  const tabs: { id: DocTab; label: string }[] = [
    { id: "urls", label: "Copy-paste URLs" },
    { id: "k3s", label: "k3s / ESO" },
    { id: "curl", label: "curl & CI" },
    { id: "openbao", label: "OpenBao CLI" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Vault integration &amp; API docs</DialogTitle>
          <DialogDescription>
            Zero-install HTTP endpoints for external apps, CI/CD, and k3s. Accepts{" "}
            <code className="font-mono text-[11px]">Authorization: Bearer</code> or{" "}
            <code className="font-mono text-[11px]">X-Vault-Token</code>.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {tabs.map((t) => (
                <Button
                  key={t.id}
                  type="button"
                  size="sm"
                  variant={tab === t.id ? "default" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </Button>
              ))}
            </div>
            {environments.length > 0 ? (
              <Select value={activeEnv} onValueChange={setEnv}>
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Target environment">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {environments.map((e) => (
                    <SelectItem key={e} value={e}>
                      {e}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>

          {tab === "urls" ? (
            <div className="space-y-2.5">
              <CopyRow label="Download .env file" value={dotenvUrl} hint="Returns text/plain dotenv format" />
              <CopyRow label="Environment JSON map" value={jsonEnvUrl} hint="Flat { KEY: VALUE } JSON object" />
              <CopyRow label="Single secret (native)" value={singleSecretUrl} hint="Replace DATABASE_URL with any secret key" />
              <CopyRow label="OpenBao KV v2 — full environment" value={kv2EnvUrl} hint="Used by ESO dataFrom.extract" />
              <CopyRow label="OpenBao KV v2 — single secret" value={kv2SecretUrl} hint="Standard KV v2 response envelope" />
              <CopyRow label="OpenBao KV v2 — list keys" value={kv2MetaUrl} hint="Metadata endpoint (no values)" />
              <CopyRow label="Token introspection" value={lookupUrl} hint="Verify token scope & policies" />
            </div>
          ) : null}

          {tab === "k3s" ? (
            <div className="space-y-2.5">
              <CopyRow label="1. Store vault token in k3s" value={esoTokenCmd} hint="Run once in the cluster" />
              <CopyRow label="2. ClusterSecretStore" value={clusterStoreYaml} hint="Points External Secrets Operator at Obelisk Vault" />
              <CopyRow
                label="3. ExternalSecret (whole env)"
                value={externalSecretYaml}
                hint={`Syncs ${projectId}/${activeEnv} into a native Kubernetes Secret every 1m`}
              />
            </div>
          ) : null}

          {tab === "curl" ? (
            <div className="space-y-2.5">
              <CopyRow label="Fetch .env file" value={curlDotenv} hint="Drop-in for Docker Compose or systemd EnvironmentFile" />
              <CopyRow label="Fetch JSON map" value={curlJson} hint="Great for CI scripts and jq" />
              <CopyRow label="KV v2 read (X-Vault-Token)" value={curlKv2} hint="Standard OpenBao/Vault HTTP call" />
            </div>
          ) : null}

          {tab === "openbao" ? (
            <div className="space-y-2.5">
              <CopyRow
                label="OpenBao / Vault CLI (remote)"
                value={baoSnippet}
                hint="No obelisk binary required on the consumer machine"
              />
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter className="flex items-center justify-between sm:justify-between">
          <a
            href="https://openbao.org/docs/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            OpenBao docs
            <ExternalLink className="size-3" aria-hidden />
          </a>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
