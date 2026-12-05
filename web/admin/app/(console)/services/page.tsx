"use client";

import { PageHeader } from "@/components/layout/page-header";
import {
  NewInstanceButton,
  type CreateInstanceInput,
} from "@/components/services/create-instance-dialog";
import { ServicesFilters } from "@/components/services/services-filters";
import { DiagnosticsResultsDialog } from "@/components/services/diagnostics-results-dialog";
import {
  runServicesBulkAction,
  runServicesBulkRestart,
  ServicesBulkActionsMenu,
  useBulkActionCounts,
} from "@/components/services/services-bulk-actions";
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
import {
  ServicesTable,
  ServicesTableSkeleton,
} from "@/components/services/services-table";
import {
  ConfigureInstanceDialog,
  type ConfigureInstanceSave,
} from "@/components/services/configure-instance-dialog";
import { ServiceUnlockConfirmDialog } from "@/components/services/service-unlock-confirm-dialog";
import { TerminateBlockedDialog } from "@/components/services/terminate-blocked-dialog";
import {
  bulkLockActionCounts,
  categorizeTerminateSelection,
  isManuallyLocked,
  type TerminateBlockedRow,
} from "@/lib/instance-lock";
import {
  rtkErrorMessage,
  rtkQueryLoadFailed,
  statusPollOptions,
  useCreateInstanceMutation,
  useGetBackupConfigQuery,
  useGetConnectionsQuery,
  useGetOverviewQuery,
  overviewPollOptions,
  useGetStatusQuery,
  useRunDiagnosticsMutation,
  useDeleteInstanceMutation,
  usePatchInstanceMutation,
  useRestartInstanceMutation,
  type ServiceInstance,
} from "@/lib/api";
import type { DiagnosticInstanceResult } from "@/lib/types";
import {
  applyFilters,
  SERVICES_SURFACE,
  servicesFilterConfig,
} from "@/lib/filters";
import { buildServiceRows, serviceRowKey } from "@/lib/service-rows";
import { useSurfaceFilters } from "@/lib/store/hooks";
import { toast } from "@/lib/toast";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";

const TYPES = [
  "postgres",
  "mysql",
  "mongodb",
  "redis",
  "rustfs",
  "qdrant",
  "searxng",
  "redpanda",
  "unimeter",
  "bunqueue",
  "browserless",
  "forgejo",
  "silverbullet",
  "victorialogs",
] as const;

function ServicesPageContent() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [terminateConfirm, setTerminateConfirm] = useState(false);
  const [terminateBusy, setTerminateBusy] = useState(false);
  const [terminateBlocked, setTerminateBlocked] = useState<
    TerminateBlockedRow[] | null
  >(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [unlockTargets, setUnlockTargets] = useState<ServiceInstance[]>([]);
  const [deleteBackupsOnTerminate, setDeleteBackupsOnTerminate] = useState(false);
  const [configureTarget, setConfigureTarget] =
    useState<ServiceInstance | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResults, setDiagResults] =
    useState<DiagnosticInstanceResult[] | null>(null);
  const {
    filters: serviceFilters,
    activeCount: serviceFilterCount,
    reset: resetServiceFilters,
  } = useSurfaceFilters(SERVICES_SURFACE);

  const {
    data: status,
    error: statusError,
    isLoading: statusLoading,
    isFetching: statusFetching,
  } = useGetStatusQuery(undefined, statusPollOptions);
  const {
    data: connections,
    error: connectionsError,
    isFetching: connectionsFetching,
  } = useGetConnectionsQuery(undefined, statusPollOptions);

  const { data: backupConfig } = useGetBackupConfigQuery(undefined, {
    pollingInterval: 30_000,
  });

  // Same query args as the Overview page, so the cache entry is shared.
  const { data: overview } = useGetOverviewQuery(
    { hours: 6 },
    overviewPollOptions,
  );
  const vitalsByKey = useMemo(
    () =>
      Object.fromEntries((overview?.vitals?.rows ?? []).map((r) => [r.key, r])),
    [overview?.vitals?.rows],
  );

  const statusHints = useMemo(() => {
    const hints: Record<string, string> = {};
    for (const c of overview?.components ?? []) {
      if (c.kind !== "instance" || !c.type || !c.instance_id) continue;
      const parts = [c.reason, c.helm_status ? `helm: ${c.helm_status}` : ""]
        .filter(Boolean)
        .join(" · ");
      if (parts) {
        hints[`${c.type}-${c.instance_id}`] = parts;
      }
    }
    return hints;
  }, [overview?.components]);

  const [createInstance] = useCreateInstanceMutation();
  const [patchInstance] = usePatchInstanceMutation();
  const [restartInstance] = useRestartInstanceMutation();
  const [deleteInstance] = useDeleteInstanceMutation();
  const [runDiagnostics] = useRunDiagnosticsMutation();

  useEffect(() => {
    if (
      rtkQueryLoadFailed(
        statusError,
        status,
        statusLoading,
        statusFetching,
      )
    ) {
      toast.error("Could not load services", rtkErrorMessage(statusError));
      return;
    }
    if (
      rtkQueryLoadFailed(
        connectionsError,
        connections,
        statusLoading,
        connectionsFetching,
      )
    ) {
      toast.error("Could not load services", rtkErrorMessage(connectionsError));
    }
  }, [
    statusError,
    connectionsError,
    status,
    connections,
    statusLoading,
    statusFetching,
    connectionsFetching,
  ]);

  const allTableRows = useMemo(
    () =>
      buildServiceRows(
        status?.instances ?? [],
        status?.serviceStates,
        connections ?? null,
        !statusLoading && status !== undefined,
        backupConfig?.last_backup_by_instance,
        vitalsByKey,
      ),
    [status, connections, statusLoading, backupConfig, vitalsByKey],
  );

  const tableRows = useMemo(() => {
    const withHints = allTableRows.map((row) => ({
      ...row,
      statusHint: row.statusHint ?? statusHints[row.rowKey],
    }));
    return applyFilters(withHints, serviceFilters, servicesFilterConfig);
  }, [allTableRows, serviceFilters, statusHints]);

  const bulkCounts = useBulkActionCounts(tableRows, selected);
  const lockCounts = useMemo(
    () => bulkLockActionCounts(tableRows, selected),
    [tableRows, selected],
  );
  const diagnoseCount = useMemo(() => {
    let n = 0;
    for (const row of tableRows) {
      if (!selected.has(row.rowKey)) continue;
      if (row.instance.enabled) n += 1;
    }
    return n;
  }, [tableRows, selected]);

  const selectedRows = useMemo(
    () => tableRows.filter((r) => selected.has(r.rowKey)),
    [tableRows, selected],
  );

  const terminateSelection = useMemo(
    () => categorizeTerminateSelection(selectedRows),
    [selectedRows],
  );

  async function runBulk(action: "start" | "stop") {
    setBulkBusy(true);
    try {
      await runServicesBulkAction(
        tableRows,
        selected,
        action,
        setEnabled,
        () => setSelected(new Set()),
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function restartOne(inst: ServiceInstance): Promise<boolean> {
    try {
      const res = await restartInstance({ id: inst.id, type: inst.type }).unwrap();
      return res.status === "accepted" || res.status === "skipped";
    } catch {
      return false;
    }
  }

  async function runBulkRestart() {
    setBulkBusy(true);
    try {
      await runServicesBulkRestart(
        tableRows,
        selected,
        restartOne,
        () => setSelected(new Set()),
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function runBulkTerminate() {
    if (selectedRows.length === 0) {
      toast.warning("Nothing to terminate", "Select one or more services first.");
      return;
    }
    const { blocked } = categorizeTerminateSelection(selectedRows);
    if (blocked.length > 0) {
      setTerminateBlocked(blocked);
      return;
    }
    setDeleteBackupsOnTerminate(false);
    setTerminateConfirm(true);
  }

  async function patchInstancesUnlocked(instances: ServiceInstance[]) {
    setUnlockBusy(true);
    let ok = 0;
    try {
      for (const inst of instances) {
        await patchInstance({
          id: inst.id,
          body: {
            type: inst.type,
            locked: false,
            unlock_confirm: "confirm",
          },
        }).unwrap();
        ok += 1;
      }
      if (ok > 0) {
        toast.success(
          ok === 1 ? "Service unlocked" : "Services unlocked",
          "Operator lock removed. Remove project members before terminate if still in use.",
        );
      }
      setUnlockConfirmOpen(false);
      setUnlockTargets([]);
    } catch (e) {
      toast.error("Unlock failed", rtkErrorMessage(e));
    } finally {
      setUnlockBusy(false);
    }
  }

  async function unlockBlockedRows(rows: TerminateBlockedRow[]) {
    const instances = rows
      .map((row) => selectedRows.find((r) => r.rowKey === row.rowKey)?.instance)
      .filter((inst): inst is ServiceInstance => !!inst);
    await patchInstancesUnlocked(instances);
  }

  function beginUnlock(instances: ServiceInstance[]) {
    const manual = instances.filter(isManuallyLocked);
    if (manual.length === 0) {
      toast.warning(
        "Nothing to unlock",
        "Unlock only removes operator locks. Services in use by projects stay protected until detached.",
      );
      return;
    }
    setUnlockTargets(manual);
    setUnlockConfirmOpen(true);
  }

  async function runBulkLock() {
    const targets = selectedRows.filter(
      (r) =>
        r.instance.origin !== "federated" && !isManuallyLocked(r.instance),
    );
    if (targets.length === 0) {
      toast.warning("Nothing to lock", "Select local services that are not already locked.");
      return;
    }
    setBulkBusy(true);
    let ok = 0;
    let fail = 0;
    try {
      for (const row of targets) {
        const key = row.rowKey;
        setBusy(key);
        try {
          await patchInstance({
            id: row.instance.id,
            body: { type: row.instance.type, locked: true },
          }).unwrap();
          ok += 1;
        } catch (e) {
          fail += 1;
          toast.error(
            `Lock failed (${row.instance.type}/${row.instance.id})`,
            rtkErrorMessage(e),
          );
        } finally {
          setBusy(null);
        }
      }
      if (ok > 0 && fail === 0) {
        toast.success(
          ok === 1 ? "Service locked" : "Services locked",
          "Terminate is blocked until you unlock with confirm.",
        );
      }
    } finally {
      setBulkBusy(false);
    }
  }

  function runBulkUnlock() {
    beginUnlock(selectedRows.map((r) => r.instance));
  }

  async function lockOne(inst: ServiceInstance) {
    if (inst.origin === "federated" || isManuallyLocked(inst)) return;
    const key = serviceRowKey(inst);
    setBusy(key);
    try {
      await patchInstance({
        id: inst.id,
        body: { type: inst.type, locked: true },
      }).unwrap();
      toast.success("Service locked", "Terminate is blocked until you unlock with confirm.");
    } catch (e) {
      toast.error("Lock failed", rtkErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function unlockOne(inst: ServiceInstance) {
    beginUnlock([inst]);
  }

  async function confirmBulkTerminate() {
    setTerminateBusy(true);
    setBulkBusy(true);
    let ok = 0;
    let fail = 0;
    const { allowed } = categorizeTerminateSelection(selectedRows);
    for (const row of allowed) {
      const key = row.rowKey;
      setBusy(key);
      try {
        await deleteInstance({
          id: row.instance.id,
          type: row.instance.type,
          delete_backups: deleteBackupsOnTerminate,
        }).unwrap();
        ok += 1;
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      } catch (e) {
        fail += 1;
        toast.error(
          `Terminate failed (${row.instance.type}/${row.instance.id})`,
          rtkErrorMessage(e),
        );
      } finally {
        setBusy(null);
      }
    }
    setTerminateBusy(false);
    setBulkBusy(false);
    setTerminateConfirm(false);
    if (ok > 0 && fail === 0) {
      toast.success(
        "Instances terminated",
        `${ok} removed from the cluster (Helm releases and PVCs).`,
      );
      setSelected(new Set());
    } else if (ok > 0 && fail > 0) {
      toast.warning("Partially terminated", `${ok} removed, ${fail} failed.`);
    }
  }

  async function runConnectionDiagnostics() {
    const instances = tableRows
      .filter((r) => selected.has(r.rowKey) && r.instance.enabled)
      .map((r) => ({ type: r.instance.type, id: r.instance.id }));
    if (instances.length === 0) {
      toast.warning(
        "Nothing to test",
        "Select enabled services that expose connection URLs.",
      );
      return;
    }
    setDiagOpen(true);
    setDiagResults(null);
    setDiagRunning(true);
    setBulkBusy(true);
    try {
      const res = await runDiagnostics({ instances }).unwrap();
      setDiagResults(res.results);
      const failed = res.results.filter((r) => !r.ok && !r.skipped).length;
      const passed = res.results.filter((r) => r.ok && !r.skipped).length;
      if (failed === 0 && passed > 0) {
        toast.success(
          "Connections OK",
          `${passed} endpoint${passed === 1 ? "" : "s"} reachable.`,
        );
      } else if (failed > 0) {
        toast.warning(
          "Some checks failed",
          `${failed} of ${res.results.length} could not use the published URL.`,
        );
      }
    } catch (e) {
      toast.error("Diagnostics failed", rtkErrorMessage(e));
      setDiagOpen(false);
    } finally {
      setDiagRunning(false);
      setBulkBusy(false);
    }
  }

  async function addInstance(input: CreateInstanceInput) {
    const res = await createInstance({
      type: input.type,
      display_name: input.name,
      from_backup: input.fromBackup,
    }).unwrap();
    return res;
  }

  /** Resolves true when the change was accepted, false if the request failed. */
  async function setEnabled(
    inst: ServiceInstance,
    enabled: boolean,
  ): Promise<boolean> {
    const key = serviceRowKey(inst);
    setBusy(key);
    try {
      await patchInstance({
        id: inst.id,
        body: { enabled, type: inst.type },
      }).unwrap();
      return true;
    } catch (e) {
      toast.error(rtkErrorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveConfiguration(id: string, patch: ConfigureInstanceSave) {
    const inst = allTableRows.find((r) => r.instance.id === id)?.instance;
    setBusy(inst ? serviceRowKey(inst) : id);
    try {
      await patchInstance({
        id,
        body: { ...patch, type: inst?.type },
      }).unwrap();
      toast.success("Instance updated");
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <ServiceUnlockConfirmDialog
        open={unlockConfirmOpen}
        onOpenChange={(o) => {
          if (!o && !unlockBusy) {
            setUnlockConfirmOpen(false);
            setUnlockTargets([]);
          }
        }}
        count={unlockTargets.length}
        busy={unlockBusy}
        onConfirm={() => patchInstancesUnlocked(unlockTargets)}
      />

      <TerminateBlockedDialog
        blocked={terminateBlocked ?? []}
        open={terminateBlocked !== null && terminateBlocked.length > 0}
        onOpenChange={(o) => {
          if (!o) setTerminateBlocked(null);
        }}
        onUnlockManual={(rows) => unlockBlockedRows(rows)}
        unlockBusy={unlockBusy}
      />

      <DiagnosticsResultsDialog
        open={diagOpen}
        onOpenChange={setDiagOpen}
        results={diagResults}
        running={diagRunning}
      />

      <AlertDialog
        open={terminateConfirm}
        onOpenChange={(o) => {
          if (terminateBusy) return;
          setTerminateConfirm(o);
          if (!o) setDeleteBackupsOnTerminate(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Terminate {terminateSelection.allowed.length} instance
              {terminateSelection.allowed.length === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This removes each instance from the appliance config, uninstalls
              its Helm release, and deletes local volume data (PVCs). It cannot
              be undone. Use <strong>Stop</strong> if you only want to scale
              down and keep data.
            </AlertDialogDescription>
            <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={deleteBackupsOnTerminate}
                onChange={(e) => setDeleteBackupsOnTerminate(e.target.checked)}
              />
              <span>
                Also delete remote backups for these instances (unchecked by
                default — lineage stays in DR storage as orphans).
              </span>
            </label>
            {deleteBackupsOnTerminate ? (
              <p className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                Remote backup blobs and lineage metadata for these instances
                will be permanently deleted from all enabled destinations. This
                cannot be undone.
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={terminateBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={terminateBusy || terminateSelection.allowed.length === 0}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmBulkTerminate();
              }}
            >
              {terminateBusy ? "Terminating…" : "Terminate permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {configureTarget && (
        <ConfigureInstanceDialog
          instance={configureTarget}
          open={!!configureTarget}
          onOpenChange={(open) => !open && setConfigureTarget(null)}
          onSave={(patch) => saveConfiguration(configureTarget.id, patch)}
        />
      )}

      <PageHeader
        section="services"
        action={<NewInstanceButton onCreate={addInstance} />}
      />

      <div className="space-y-4">
        <ServicesFilters
          trailing={
            <ServicesBulkActionsMenu
              selectedCount={selected.size}
              startCount={bulkCounts.start}
              stopCount={bulkCounts.stop}
              restartCount={bulkCounts.restart}
              diagnoseCount={diagnoseCount}
              lockCount={lockCounts.lock}
              unlockCount={lockCounts.unlock}
              busy={bulkBusy}
              disabled={busy !== null}
              onStart={() => void runBulk("start")}
              onStop={() => void runBulk("stop")}
              onRestart={() => void runBulkRestart()}
              onDiagnose={() => void runConnectionDiagnostics()}
              onLock={() => void runBulkLock()}
              onUnlock={() => runBulkUnlock()}
              onTerminate={() => void runBulkTerminate()}
              onClear={() => setSelected(new Set())}
            />
          }
        />
        <ServicesTable
          loading={statusLoading}
          rows={tableRows}
          totalCount={allTableRows.length}
          filtered={serviceFilterCount > 0}
          busyKey={busy}
          selected={selected}
          onSelectedChange={setSelected}
          selectionDisabled={bulkBusy}
          inClusterNotes={connections?.in_cluster_notes}
          onClearFilters={() => {
            resetServiceFilters();
            router.replace("/services", { scroll: false });
          }}
          onConfigure={setConfigureTarget}
          onLock={(inst) => void lockOne(inst)}
          onUnlock={unlockOne}
        />
      </div>
    </>
  );
}

export default function ServicesPage() {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader section="services" />
          <ServicesTableSkeleton />
        </>
      }
    >
      <ServicesPageContent />
    </Suspense>
  );
}
