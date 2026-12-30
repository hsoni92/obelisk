"use client";

import { RestoreWizard } from "@/components/blueprint/restore-wizard";
import { DRPanel } from "@/components/dr/dr-panel";
import { DRServiceBackupsPanel } from "@/components/dr/dr-service-backups-panel";
import { PageHeader } from "@/components/layout/page-header";
import { MachineIdentityCard } from "@/components/platform/machine-identity-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  rtkErrorMessage,
  rtkQueryLoadFailed,
  statusPollOptions,
  useGetBackupConfigQuery,
  useGetBackupRunStatusQuery,
  useGetStatusQuery,
  useRunBackupMutation,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const PHASE_LABELS: Record<string, string> = {
  starting: "Starting",
  dumping: "Dumping",
  uploading: "Uploading",
  committing: "Committing",
  pruning: "Pruning GFS",
  done: "Complete",
  failed: "Failed",
};

export default function DRPage() {
  const [busy, setBusy] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const lastNotifiedFinishRef = useRef<string | null>(null);
  const wasRunningRef = useRef(false);

  const {
    data: status,
    error: statusError,
    isLoading: statusLoading,
    isFetching: statusFetching,
  } = useGetStatusQuery(undefined, statusPollOptions);
  const { data: backupCfg, refetch: refetchBackupCfg } =
    useGetBackupConfigQuery();
  const [runBackup] = useRunBackupMutation();
  const { data: runJob, refetch: refetchRunStatus } =
    useGetBackupRunStatusQuery(undefined, {
      pollingInterval: polling ? 1500 : 0,
    });

  const backupReady = backupCfg?.backup_ready ?? status?.backup?.ready;
  const isRunning = runJob?.state === "running";

  useEffect(() => {
    if (runJob?.state === "running") {
      wasRunningRef.current = true;
      setPolling(true);
      return;
    }
    setPolling(false);
    if (!wasRunningRef.current) {
      if (runJob?.finished_at) {
        lastNotifiedFinishRef.current = runJob.finished_at;
      }
      return;
    }
    wasRunningRef.current = false;
    if (
      runJob?.finished_at &&
      runJob.finished_at !== lastNotifiedFinishRef.current
    ) {
      lastNotifiedFinishRef.current = runJob.finished_at;
      if (runJob.state === "done") {
        toast.success("Backup complete", runJob.message || "All snapshots saved");
        void refetchBackupCfg();
      } else if (runJob.state === "failed") {
        toast.error("Backup failed", runJob.error || runJob.message);
      }
    }
  }, [runJob, refetchBackupCfg]);

  useEffect(() => {
    if (
      rtkQueryLoadFailed(statusError, status, statusLoading, statusFetching)
    ) {
      toast.error(
        "Could not load appliance status",
        rtkErrorMessage(statusError),
      );
    }
  }, [statusError, status, statusLoading, statusFetching]);

  async function backupNow() {
    setBusy("backup");
    try {
      const res = await runBackup().unwrap();
      setPolling(true);
      void refetchRunStatus();
      toast.info(
        res.status === "running" ? "Backup already running" : "Backup started",
        res.message ?? "Running in background — track progress below.",
      );
    } catch (e) {
      toast.error("Backup failed to start", rtkErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader section="dr" />

      <Tabs defaultValue="backups" className="space-y-4">
        <TabsList>
          <TabsTrigger value="backups">Service backups</TabsTrigger>
          <TabsTrigger value="setup">Setup &amp; restore</TabsTrigger>
        </TabsList>

        <TabsContent value="backups" className="mt-4">
          <DRServiceBackupsPanel />
        </TabsContent>

        <TabsContent value="setup" className="mt-4 space-y-4">
          <MachineIdentityCard />
          <RestoreWizard />
          <DRPanel onBusy={setBusy} />

          <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-rb-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  onClick={() => void backupNow()}
                  disabled={!!busy || isRunning || backupReady === false}
                  title={
                    backupReady === false
                      ? "Add a destination, save keys, and pass connection test first"
                      : undefined
                  }
                >
                  {isRunning ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Backing up…
                    </>
                  ) : (
                    "Backup now"
                  )}
                </Button>
                {runJob && runJob.state !== "idle" ? (
                  <Badge
                    variant={
                      runJob.state === "done"
                        ? "success"
                        : runJob.state === "failed"
                          ? "warning"
                          : "info"
                    }
                  >
                    {PHASE_LABELS[runJob.phase] ?? runJob.phase}
                  </Badge>
                ) : null}
              </div>
              {runJob && runJob.state !== "idle" ? (
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {Math.max(0, Math.min(100, runJob.percent))}%
                </span>
              ) : null}
            </div>

            {runJob && runJob.state !== "idle" ? (
              <div className="space-y-2">
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ease-out ${
                      runJob.state === "failed"
                        ? "bg-destructive"
                        : runJob.state === "done"
                          ? "bg-emerald-500"
                          : "bg-primary"
                    }`}
                    style={{
                      width: `${Math.max(0, Math.min(100, runJob.percent))}%`,
                    }}
                  />
                </div>
                <div className="flex items-start gap-2 text-xs text-muted-foreground">
                  {runJob.state === "running" ? (
                    <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                  ) : runJob.state === "done" ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                  )}
                  <span className="leading-snug">
                    {runJob.error || runJob.message || "Working…"}
                  </span>
                </div>
              </div>
            ) : null}

            {backupReady === false && (
              <p className="text-metadata text-muted-foreground">
                Use Test on a destination row (or Test all) before backup.
              </p>
            )}
            {status?.reconcileMode === "off" && (
              <p className="text-metadata text-muted-foreground">
                Reconcile off: DB dumps need{" "}
                <code className="font-mono text-[11px]">make dev</code> (k3d) or
                local pg_dump with port-forward.
              </p>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}
