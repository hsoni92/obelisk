"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, MoreHorizontal, Plus, Rocket } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { DeploymentSheet } from "@/components/deployments/deployment-sheet";
import { NewDeploymentDialog } from "@/components/deployments/new-deployment-dialog";
import { RegistriesDialog } from "@/components/deployments/registries-dialog";
import {
  apiError,
  peerQuery,
  POLICY_LABEL,
  STATUS_LABEL,
  statusTone,
  timeAgo,
  type Deployment,
  type RegistryCredential,
  type RolloutEvent,
  type UnmanagedContainer,
} from "@/components/deployments/types";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/ui/status-dot";
import { federatedPeerLabel } from "@/lib/federated-peer-label";
import { formatPeerLabel } from "@/lib/peer-label";
import { toast } from "@/lib/toast";

export default function DeploymentsPage() {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [registries, setRegistries] = useState<RegistryCredential[]>([]);
  const [peers, setPeers] = useState<{ id: string; name?: string; admitted?: boolean }[]>([]);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unmanaged, setUnmanaged] = useState<UnmanagedContainer[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [showRegistries, setShowRegistries] = useState(false);
  const [selected, setSelected] = useState<Deployment | null>(null);
  const [rollouts, setRollouts] = useState<RolloutEvent[]>([]);
  const [logs, setLogs] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Deployment | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [dRes, rRes, uRes, pRes] = await Promise.all([
        fetch("/api/v1/deployments"),
        fetch("/api/v1/registries"),
        fetch("/api/v1/deployments/unmanaged"),
        fetch("/api/v1/peers").catch(() => null),
      ]);
      if (dRes.ok) setDeployments((await dRes.json()).deployments ?? []);
      if (rRes.ok) setRegistries((await rRes.json()).registries ?? []);
      if (uRes.ok) setUnmanaged((await uRes.json()).containers ?? []);
      if (pRes?.ok) {
        const pData = await pRes.json().catch(() => ({}));
        const list = Array.isArray(pData.peers) ? pData.peers : [];
        setPeers(
          list
            .filter((p: { id?: string; admitted?: boolean }) => p.id && p.admitted !== false)
            .map(
              (p: {
                id: string;
                machine_id?: string;
                identity?: { machine_name?: string };
              }) => ({
                id: p.id,
                name: formatPeerLabel({
                  id: p.id,
                  machine_id: p.machine_id,
                  machine_name: p.identity?.machine_name,
                }),
              }),
            ),
        );
      }
    } catch (e) {
      toast.error("Failed to load deployments", e instanceof Error ? e.message : undefined);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    void loadAll();
  }, [loadAll]);

  const openDetails = useCallback(async (dep: Deployment) => {
    setSelected(dep);
    const pq = peerQuery(dep);
    const [dRes, lRes] = await Promise.all([
      fetch(`/api/v1/deployments/${dep.id}${pq}`),
      fetch(`/api/v1/deployments/${dep.id}/logs${pq}`),
    ]);
    if (dRes.ok) {
      const data = await dRes.json();
      setSelected({ ...data.deployment, remote: dep.remote, peer_id: dep.peer_id, peer_name: dep.peer_name });
      setRollouts(data.rollouts ?? []);
    }
    setLogs(lRes.ok ? ((await lRes.json()).logs ?? "") : "");
  }, []);

  useEffect(() => {
    const busy = deployments.some((d) => d.status === "updating") || selected?.status === "updating";
    if (!busy) return;
    const id = setInterval(() => {
      void loadAll();
      if (selected) void openDetails(selected);
    }, 4000);
    return () => clearInterval(id);
  }, [deployments, selected, loadAll, openDetails]);

  const deploymentKey = (d: Pick<Deployment, "id" | "peer_id">) =>
    d.peer_id ? `${d.peer_id}:${d.id}` : d.id;

  const triggerAction = async (
    target: Deployment,
    action: "check" | "update" | "rollback" | "hibernate" | "wake",
  ) => {
    const busyKey = `${deploymentKey(target)}:${action}`;
    const rolloutAction = action === "update" || action === "rollback" || action === "check";
    if (rolloutAction) setActionBusyKey(busyKey);
    try {
      const res = await fetch(`/api/v1/deployments/${target.id}/${action}${peerQuery(target)}`, { method: "POST" });
      if (!res.ok) {
        toast.error(`Couldn’t ${action}`, await apiError(res, "Please try again."));
        return;
      }
      const rolloutStarted = res.status === 202;
      if (rolloutStarted && selected && deploymentKey(selected) === deploymentKey(target)) {
        const body = (await res.json().catch(() => null)) as Deployment | null;
        if (body?.status === "updating") {
          setSelected((prev) =>
            prev && deploymentKey(prev) === deploymentKey(target)
              ? {
                  ...prev,
                  ...body,
                  remote: prev.remote,
                  peer_id: prev.peer_id,
                  peer_name: prev.peer_name,
                }
              : prev,
          );
        }
      }
      toast.success(
        action === "check"
          ? rolloutStarted
            ? "New image found — update started"
            : "Checked registry — up to date"
          : action === "update"
            ? "Update started"
            : action === "rollback"
              ? "Rollback started"
              : action === "hibernate"
                ? "Container hibernated"
                : "Container waking",
      );
      await loadAll();
      if (selected && deploymentKey(selected) === deploymentKey(target)) await openDetails(target);
    } finally {
      if (rolloutAction) setActionBusyKey(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    const target = deployments.find((d) => d.id === id) ?? deleteTarget;
    const res = await fetch(`/api/v1/deployments/${id}${peerQuery(target)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      toast.error("Couldn’t delete deployment", await apiError(res, "Please try again."));
      setDeleteTarget(null);
      return;
    }
    if (selected?.id === id) setSelected(null);
    setDeleteTarget(null);
    toast.success("Deployment removed");
    await loadAll();
  };

  const removeUnmanaged = async (c: UnmanagedContainer) => {
    const res = await fetch(`/api/v1/deployments/unmanaged/${c.id}${peerQuery(c)}`, { method: "DELETE" });
    if (!res.ok) toast.error("Couldn’t remove container", await apiError(res, "Please try again."));
    else toast.success("Container removed");
    await loadAll();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        section="deployments"
        action={
          <>
            <Button variant="outline" onClick={() => setShowRegistries(true)}>
              <KeyRound className="size-4" />
              Registries
              {registries.length > 0 && (
                <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">
                  {registries.length}
                </span>
              )}
            </Button>
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="size-4" /> New deployment
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="space-y-2 rounded-2xl bg-card p-3 ring-1 ring-border">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : deployments.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl bg-card px-6 py-16 text-center ring-1 ring-border">
          <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-muted">
            <Rocket className="size-5 text-muted-foreground" />
          </span>
          <h2 className="text-base font-semibold">Ship your first container</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Pick an image, set a port, and Obelisk keeps it running — polling the registry, health-checking
            every swap, and rolling back on failure.
          </p>
          <div className="mt-5 flex gap-2">
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="size-4" /> New deployment
            </Button>
            {registries.length === 0 && (
              <Button variant="outline" onClick={() => setShowRegistries(true)}>
                Connect registry
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
          <div className="overflow-x-auto">
            <table className="table-sticky-first w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5 font-normal">Deployment</th>
                  <th className="px-4 py-2.5 font-normal">Status</th>
                  <th className="hidden px-4 py-2.5 font-normal md:table-cell">Updates</th>
                  <th className="hidden px-4 py-2.5 font-normal lg:table-cell">Checked</th>
                  <th className="w-12 px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {deployments.map((d) => (
                  <tr
                    key={deploymentKey(d)}
                    onClick={() => void openDetails(d)}
                    className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-muted/50"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <p className="font-medium">{d.name}</p>
                        {d.remote && (
                          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-400">
                            Remote · {federatedPeerLabel(d)}
                          </span>
                        )}
                      </div>
                      <p className="max-w-[28rem] truncate font-mono text-xs text-muted-foreground">
                        {d.image}:{d.tag}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        <StatusDot tone={statusTone(d.status)} />
                        {STATUS_LABEL[d.status] ?? d.status}
                      </span>
                      {d.last_error && (
                        <p className="mt-0.5 max-w-xs truncate text-xs text-destructive">
                          {d.last_error.split("\n")[0]}
                        </p>
                      )}
                    </td>
                    <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">
                      {POLICY_LABEL[d.update_policy]}
                    </td>
                    <td className="hidden px-4 py-3 text-muted-foreground lg:table-cell">
                      {timeAgo(d.last_checked_at)}
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" size="sm" className="size-8 px-0" aria-label={`Actions for ${d.name}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => void openDetails(d)}>View details</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void triggerAction(d, "check")}>Check for update</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void triggerAction(d, "update")}>Update now</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void triggerAction(d, "rollback")}>Roll back</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive" onSelect={() => setDeleteTarget(d)}>
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {unmanaged.length > 0 && (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">Unmanaged containers</h2>
            <p className="text-xs text-muted-foreground">
              Docker is running these for deployments Obelisk no longer tracks, so they are not in the list
              above. Remove them if they are leftovers.
            </p>
          </div>
          <ul>
            {unmanaged.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-mono text-xs">{c.name}</p>
                    {c.remote && (
                      <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-400">
                        Remote · {federatedPeerLabel(c)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <StatusDot tone={c.crash_looping ? "bad" : "ok"} />
                    {c.crash_looping ? "Crash-looping" : c.state}
                    {c.restart_count > 0 && ` · ${c.restart_count} restarts`}
                    {c.stage && " · staging"}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void removeUnmanaged(c)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <RegistriesDialog
        open={showRegistries}
        onOpenChange={setShowRegistries}
        registries={registries}
        onChanged={loadAll}
      />
      <NewDeploymentDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        registries={registries}
        peers={peers}
        onCreated={loadAll}
        onManageRegistries={() => {
          setShowCreate(false);
          setShowRegistries(true);
        }}
      />
      <DeploymentSheet
        deployment={selected}
        rollouts={rollouts}
        logs={logs}
        onClose={() => setSelected(null)}
        onAction={triggerAction}
        onRefresh={async () => {
          await loadAll();
          if (selected) await openDetails(selected);
        }}
        actionBusy={
          selected != null &&
          actionBusyKey != null &&
          actionBusyKey.startsWith(`${deploymentKey(selected)}:`)
        }
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The container is stopped and removed. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
