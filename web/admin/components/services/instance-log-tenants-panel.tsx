"use client";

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
import { CodeBlock } from "@/components/ui/code-block";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ServiceInstance } from "@/lib/api";
import { isManuallyLocked } from "@/lib/instance-lock";
import {
  rtkErrorMessage,
  useAddInstanceLogTenantMutation,
  useGetInstanceLogTenantsQuery,
  useRemoveInstanceLogTenantMutation,
} from "@/lib/store/obelisk-api";
import { toast } from "@/lib/toast";
import * as React from "react";

export function InstanceLogTenantsPanel({
  inst,
  enabled,
  running,
}: {
  inst: ServiceInstance;
  enabled: boolean;
  running: boolean;
}) {
  const [name, setName] = React.useState("");
  const [accountId, setAccountId] = React.useState("0");
  const [projectId, setProjectId] = React.useState("0");
  const [confirmRemoveTarget, setConfirmRemoveTarget] = React.useState<string | null>(null);
  const locked = isManuallyLocked(inst);

  if (inst.type !== "victorialogs") {
    return null;
  }

  const { data, isLoading, refetch } = useGetInstanceLogTenantsQuery(
    { id: inst.id, type: inst.type },
    { skip: !enabled },
  );
  const [addTenant, { isLoading: adding }] = useAddInstanceLogTenantMutation();
  const [removeTenant, { isLoading: removing }] =
    useRemoveInstanceLogTenantMutation();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) return;
    const account_id = Math.max(0, parseInt(accountId, 10) || 0);
    const project_id = Math.max(0, parseInt(projectId, 10) || 0);
    try {
      await addTenant({
        id: inst.id,
        type: inst.type,
        name: trimmed,
        account_id,
        project_id,
      }).unwrap();
      setName("");
      void refetch();
      toast.success(
        `Tenant "${trimmed}" saved — apps use AccountID / ProjectID headers`,
      );
    } catch (err) {
      toast.error(rtkErrorMessage(err));
    }
  }

  async function confirmRemove() {
    if (!confirmRemoveTarget) return;
    const tenant = confirmRemoveTarget;
    try {
      await removeTenant({
        id: inst.id,
        type: inst.type,
        name: tenant,
      }).unwrap();
      setConfirmRemoveTarget(null);
      void refetch();
      toast.success(`Removed tenant "${tenant}"`);
    } catch (err) {
      toast.error(rtkErrorMessage(err));
    }
  }

  if (!enabled) {
    return (
      <p className="text-metadata text-muted-foreground">
        Enable this instance to manage log tenants.
      </p>
    );
  }

  return (
    <div className="space-y-3 py-2">
      <p className="text-metadata text-muted-foreground">
        Bootstrap tenant <code className="text-xs">default</code> uses org{" "}
        <code className="text-xs">0</code> and project <code className="text-xs">0</code>
        . Add more tenants so each app can send logs with its own AccountID and
        ProjectID headers.
      </p>
      {isLoading ? (
        <p className="text-metadata text-muted-foreground">Loading…</p>
      ) : (
        <ul className="space-y-2">
          {(data?.tenants ?? []).map((t) => (
            <li
              key={t.name}
              className="rounded-lg border border-border bg-card px-3 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-eyebrow text-muted-foreground">
                    {t.name}
                    {t.name === (data?.bootstrap_tenant ?? "default")
                      ? " (bootstrap)"
                      : ""}{" "}
                    · org {t.account_id} / project {t.project_id}
                  </div>
                  <CodeBlock
                    className="mt-1"
                    language="env"
                    title="endpoints"
                    code={`AccountID=${t.account_id}\nProjectID=${t.project_id}\ninsert=${t.insert_url}\nselect=${t.select_url}`}
                    copyValue={`AccountID: ${t.account_id}\nProjectID: ${t.project_id}\n${t.insert_url}`}
                    copyLabel={`Copy ${t.name}`}
                  />
                </div>
                <div className="flex shrink-0 gap-1">
                  {t.name !== (data?.bootstrap_tenant ?? "default") ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={removing || !running || locked}
                      title={locked ? "Unlock this service to remove log tenants" : undefined}
                      onClick={() => setConfirmRemoveTarget(t.name)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void submit(e)} className="space-y-2 pt-1">
        <TenantFields
          name={name}
          setName={setName}
          accountId={accountId}
          setAccountId={setAccountId}
          projectId={projectId}
          setProjectId={setProjectId}
          disabled={!running || adding}
        />
        <Button type="submit" disabled={!running || adding || !name.trim()}>
          {adding ? "Adding…" : "Add tenant"}
        </Button>
      </form>
      {locked ? (
        <p className="text-metadata text-muted-foreground">
          Service is locked — unlock it to remove log tenants.
        </p>
      ) : null}
      {!running ? (
        <p className="text-metadata text-warning">
          Start the instance before adding tenants.
        </p>
      ) : null}
      <AlertDialog
        open={!!confirmRemoveTarget}
        onOpenChange={(o) => !o && setConfirmRemoveTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove log tenant &ldquo;{confirmRemoveTarget}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This removes the log tenant from {inst.id}. Apps using its
              AccountID and ProjectID headers will no longer be isolated. This
              action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={removing}
              onClick={() => void confirmRemove()}
            >
              {removing ? "Removing…" : "Remove tenant"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TenantFields({
  name,
  setName,
  accountId,
  setAccountId,
  projectId,
  setProjectId,
  disabled,
}: {
  name: string;
  setName: (v: string) => void;
  accountId: string;
  setAccountId: (v: string) => void;
  projectId: string;
  setProjectId: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <div className="sm:col-span-3">
        <Label htmlFor="vl-tenant-name">Tenant name</Label>
        <Input
          id="vl-tenant-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. analytics"
          pattern="[a-z][a-z0-9_]{0,62}"
          title="Lowercase letters, digits, underscore"
          disabled={disabled}
          autoComplete="off"
        />
      </div>
      <div>
        <Label htmlFor="vl-org-id">Org ID (AccountID)</Label>
        <Input
          id="vl-org-id"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          inputMode="numeric"
          disabled={disabled}
        />
      </div>
      <div>
        <Label htmlFor="vl-project-id">Project ID</Label>
        <Input
          id="vl-project-id"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          inputMode="numeric"
          disabled={disabled}
        />
      </div>
    </div>
  );
}