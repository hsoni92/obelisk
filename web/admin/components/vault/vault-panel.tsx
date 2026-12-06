"use client";

import { SyncBadge } from "@/components/blueprint/sync-badge";
import { CopyButton } from "@/components/services/copy-button";
import { Button } from "@/components/ui/button";
import { CardHeading } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  rtkErrorMessage,
  useCreateVaultEnvironmentMutation,
  useCreateVaultProjectMutation,
  useCreateVaultTokenMutation,
  useDeleteVaultSecretMutation,
  useGetBlueprintStatusQuery,
  useGetVaultEnvironmentsQuery,
  useGetVaultProjectsQuery,
  useGetVaultSecretsQuery,
  useGetVaultStatusQuery,
  usePutVaultSecretMutation,
} from "@/lib/api";
import { obeliskApiBaseUrl } from "@/lib/store/api-base";
import { toast } from "@/lib/toast";
import { Download, KeyRound, Lock, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

export function VaultPanel() {
  const { data: status, isLoading: statusLoading } = useGetVaultStatusQuery(
    undefined,
    { pollingInterval: 5000 },
  );
  const { data: blueprint } = useGetBlueprintStatusQuery(undefined, {
    pollingInterval: 5000,
  });
  const { data: projects, isLoading: projectsLoading } =
    useGetVaultProjectsQuery();

  const [projectId, setProjectId] = useState<string>("");
  const [envName, setEnvName] = useState<string>("");
  const [showValues, setShowValues] = useState(false);

  const { data: environments, isLoading: envsLoading } =
    useGetVaultEnvironmentsQuery(
      { project: projectId },
      { skip: !projectId },
    );

  const { data: secrets, isLoading: secretsLoading } = useGetVaultSecretsQuery(
    { project: projectId, env: envName, values: showValues },
    { skip: !projectId || !envName },
  );

  const [createProject] = useCreateVaultProjectMutation();
  const [createEnvironment] = useCreateVaultEnvironmentMutation();
  const [putSecret] = usePutVaultSecretMutation();
  const [deleteSecret] = useDeleteVaultSecretMutation();
  const [createToken] = useCreateVaultTokenMutation();

  const [projectDialog, setProjectDialog] = useState(false);
  const [envDialog, setEnvDialog] = useState(false);
  const [secretDialog, setSecretDialog] = useState(false);
  const [tokenDialog, setTokenDialog] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newEnvName, setNewEnvName] = useState("");
  const [secretName, setSecretName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [secretDesc, setSecretDesc] = useState("");
  const [tokenLabel, setTokenLabel] = useState("");
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!projectId && projects?.length) {
      setProjectId(projects[0]!.id);
    }
  }, [projects, projectId]);

  useEffect(() => {
    if (!envName && environments?.length) {
      setEnvName(environments[0]!.name);
    }
  }, [environments, envName]);

  const envUrl = useMemo(() => {
    if (!projectId || !envName) return "";
    return `${obeliskApiBaseUrl}/vault/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(envName)}/env`;
  }, [projectId, envName]);

  const curlExample = useMemo(() => {
    if (!projectId || !envName) return "";
    return `curl -sS -H "Authorization: Bearer obk_vault_…" \\
  "${typeof window !== "undefined" ? window.location.origin : ""}/…/v1/projects/${projectId}/environments/${envName}/env"`;
  }, [projectId, envName]);

  if (statusLoading || projectsLoading) {
    return <Skeleton className="h-48 w-full" />;
  }

  const locked = !status?.unlocked;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={locked ? "warning" : "success"}>
          {locked ? (
            <span className="inline-flex items-center gap-1">
              <Lock className="size-3" aria-hidden />
              Locked — unlock blueprint on Platform
            </span>
          ) : (
            "Unlocked"
          )}
        </Badge>
        {status && (
          <Badge variant="outline">revision {status.revision}</Badge>
        )}
        <SyncBadge />
      </div>

      {locked && (
        <p className="text-muted-foreground text-sm">
          Secrets are encrypted at rest. Unlock blueprint crypto on{" "}
          <Link href="/platform" className="text-primary underline">
            Platform
          </Link>{" "}
          to view or edit values.
        </p>
      )}

      <section className="rounded-lg border bg-card p-4 shadow-sm">
        <CardHeading
          title="Scope"
          description="Pick a vault project and environment (independent from discovery Projects)."
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Vault project</Label>
            <div className="flex gap-2">
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="Select project" />
                </SelectTrigger>
                <SelectContent>
                  {(projects ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="New vault project"
                onClick={() => setProjectDialog(true)}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Environment</Label>
            <div className="flex gap-2">
              <Select
                value={envName}
                onValueChange={setEnvName}
                disabled={!projectId || envsLoading}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="Select environment" />
                </SelectTrigger>
                <SelectContent>
                  {(environments ?? []).map((e) => (
                    <SelectItem key={e.id} value={e.name}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="New environment"
                disabled={!projectId}
                onClick={() => setEnvDialog(true)}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardHeading title="Secrets" />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={locked || !projectId || !envName}
              onClick={() => setShowValues((v) => !v)}
            >
              {showValues ? "Hide values" : "Show values"}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={locked || !projectId || !envName}
              onClick={() => {
                setSecretName("");
                setSecretValue("");
                setSecretDesc("");
                setSecretDialog(true);
              }}
            >
              <Plus className="size-4" aria-hidden />
              Add secret
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!projectId || !envName}
              asChild
            >
              <a href={envUrl} download=".env" target="_blank" rel="noreferrer">
                <Download className="size-4" aria-hidden />
                Download .env
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!projectId || !envName}
              onClick={() => {
                setTokenLabel("");
                setRevealedToken(null);
                setTokenDialog(true);
              }}
            >
              <KeyRound className="size-4" aria-hidden />
              Read token
            </Button>
          </div>
        </div>

        {secretsLoading ? (
          <Skeleton className="mt-4 h-24 w-full" />
        ) : !secrets?.length ? (
          <p className="text-muted-foreground mt-4 text-sm">
            No secrets in this environment yet.
          </p>
        ) : (
          <ul className="mt-4 divide-y rounded-md border">
            {secrets.map((s) => (
              <li
                key={s.name}
                className="flex flex-wrap items-start justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm font-medium">{s.name}</p>
                  {s.description ? (
                    <p className="text-muted-foreground text-xs">
                      {s.description}
                    </p>
                  ) : null}
                  {showValues && s.value !== undefined ? (
                    <p className="mt-1 font-mono text-xs break-all">{s.value}</p>
                  ) : (
                    <p className="text-muted-foreground mt-1 text-xs">
                      ••••••••
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={locked}
                  aria-label={`Delete ${s.name}`}
                  onClick={async () => {
                    if (!projectId || !envName) return;
                    setBusy(true);
                    try {
                      await deleteSecret({
                        project: projectId,
                        env: envName,
                        name: s.name,
                      }).unwrap();
                      toast.success("Secret deleted");
                    } catch (e) {
                      toast.error(rtkErrorMessage(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {blueprint?.repository && (
        <p className="text-muted-foreground text-xs">
          Off-appliance copy: encrypted <code>vault.snap.enc</code> in blueprint{" "}
          {blueprint.repository} when sync is active.
        </p>
      )}

      <Dialog open={projectDialog} onOpenChange={setProjectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New vault project</DialogTitle>
            <DialogDescription>
              Logical app or repo (e.g. my-saas).
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Label htmlFor="vault-project-name">Name</Label>
            <Input
              id="vault-project-name"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              autoFocus
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={busy || !newProjectName.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  const p = await createProject({
                    name: newProjectName.trim(),
                  }).unwrap();
                  setProjectId(p.id);
                  setEnvName("");
                  setProjectDialog(false);
                  setNewProjectName("");
                  toast.success("Project created");
                } catch (e) {
                  toast.error(rtkErrorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={envDialog} onOpenChange={setEnvDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New environment</DialogTitle>
            <DialogDescription>
              e.g. development, staging, production
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Label htmlFor="vault-env-name">Name</Label>
            <Input
              id="vault-env-name"
              value={newEnvName}
              onChange={(e) => setNewEnvName(e.target.value)}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={busy || !newEnvName.trim() || !projectId}
              onClick={async () => {
                setBusy(true);
                try {
                  const e = await createEnvironment({
                    project: projectId,
                    name: newEnvName.trim(),
                  }).unwrap();
                  setEnvName(e.name);
                  setEnvDialog(false);
                  setNewEnvName("");
                  toast.success("Environment created");
                } catch (err) {
                  toast.error(rtkErrorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={secretDialog} onOpenChange={setSecretDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add secret</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div>
              <Label htmlFor="secret-name">Name</Label>
              <Input
                id="secret-name"
                value={secretName}
                onChange={(e) => setSecretName(e.target.value)}
                placeholder="API_KEY"
              />
            </div>
            <div>
              <Label htmlFor="secret-value">Value</Label>
              <Input
                id="secret-value"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="secret-desc">Description (optional)</Label>
              <Input
                id="secret-desc"
                value={secretDesc}
                onChange={(e) => setSecretDesc(e.target.value)}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={
                busy || !secretName.trim() || !secretValue || !projectId || !envName
              }
              onClick={async () => {
                setBusy(true);
                try {
                  await putSecret({
                    project: projectId,
                    env: envName,
                    name: secretName.trim(),
                    value: secretValue,
                    description: secretDesc,
                  }).unwrap();
                  setSecretDialog(false);
                  toast.success("Secret saved");
                } catch (e) {
                  toast.error(rtkErrorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={tokenDialog} onOpenChange={setTokenDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Read-only API token</DialogTitle>
            <DialogDescription>
              Use on the vault listener (port 8084) for CI and local dev. Shown
              once.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {revealedToken ? (
              <div className="flex items-center gap-2">
                <code className="bg-muted flex-1 truncate rounded px-2 py-1 text-xs">
                  {revealedToken}
                </code>
                <CopyButton value={revealedToken} label="Copy token" />
              </div>
            ) : (
              <>
                <Label htmlFor="token-label">Label</Label>
                <Input
                  id="token-label"
                  value={tokenLabel}
                  onChange={(e) => setTokenLabel(e.target.value)}
                  placeholder="ci-read"
                />
                {curlExample ? (
                  <p className="text-muted-foreground text-xs">
                    External export path:{" "}
                    <code className="text-[11px]">/v1/projects/…/env</code>
                  </p>
                ) : null}
              </>
            )}
          </DialogBody>
          <DialogFooter>
            {!revealedToken ? (
              <Button
                type="button"
                disabled={busy || !projectId || !envName}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await createToken({
                      project_id: projectId,
                      environment: envName,
                      label: tokenLabel,
                    }).unwrap();
                    setRevealedToken(res.token);
                    toast.success("Token created");
                  } catch (e) {
                    toast.error(rtkErrorMessage(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Generate
              </Button>
            ) : (
              <Button type="button" onClick={() => setTokenDialog(false)}>
                Done
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}