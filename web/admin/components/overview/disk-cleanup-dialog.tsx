"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { formatBytes } from "@/lib/format-bytes";
import {
  useGetDiskCleanupStatusQuery,
  useLazyGetDiskScanQuery,
  useStartDiskCleanupMutation,
  rtkErrorMessage,
} from "@/lib/store/obelisk-api";
import type {
  DiskCleanupCategory,
  DiskCleanupCategoryResult,
  DiskUsageInfo,
} from "@/lib/types";
import { cn } from "@/lib/utils";

function diskPct(d?: DiskUsageInfo): number {
  if (!d || d.total_bytes <= 0) return 0;
  return Math.min(100, Math.max(0, (d.used_bytes / d.total_bytes) * 100));
}

function RiskBadge({ risk }: { risk: DiskCleanupCategory["risk"] }) {
  if (risk === "safe") {
    return (
      <Badge variant="success" className="text-[10px]">
        safe
      </Badge>
    );
  }
  if (risk === "review") {
    return (
      <Badge variant="warning" className="text-[10px]">
        review
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-[10px] text-muted-foreground">
      protected
    </Badge>
  );
}

function ResultIcon({ state }: { state: DiskCleanupCategoryResult["state"] }) {
  switch (state) {
    case "running":
      return <Loader2 className="size-4 shrink-0 animate-spin text-primary" />;
    case "done":
      return <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />;
    case "failed":
      return <XCircle className="size-4 shrink-0 text-destructive" />;
    case "skipped":
      return <AlertTriangle className="size-4 shrink-0 text-warning" />;
    default:
      return <span className="size-4 shrink-0 rounded-full border border-muted-foreground/40" />;
  }
}

export function DiskCleanupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [triggerScan, scanState] = useLazyGetDiskScanQuery();
  const [startCleanup, startState] = useStartDiskCleanupMutation();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [polling, setPolling] = React.useState(false);
  const [hideLastResults, setHideLastResults] = React.useState(false);
  const scannedForOpenRef = React.useRef(false);

  const statusQuery = useGetDiskCleanupStatusQuery(undefined, {
    skip: !open,
    pollingInterval: polling ? 1500 : 0,
  });

  const job = statusQuery.data;
  const isRunning = job?.state === "running";
  const isDone = job?.state === "done" || job?.state === "failed";

  // Keep polling while job is running; stop when finished.
  React.useEffect(() => {
    if (isRunning && !polling) {
      setPolling(true);
    } else if (!isRunning && polling) {
      setPolling(false);
    }
  }, [isRunning, polling]);

  // Refresh job status when dialog opens; wait for status before scanning so
  // reopening during an active background cleanup doesn't trigger a needless scan.
  React.useEffect(() => {
    if (!open) {
      scannedForOpenRef.current = false;
      return;
    }
    setActionError(null);
    setHideLastResults(false);
    void statusQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  React.useEffect(() => {
    if (!open || scannedForOpenRef.current || statusQuery.isLoading || statusQuery.isFetching) {
      return;
    }
    scannedForOpenRef.current = true;
    if (statusQuery.data?.state !== "running") {
      void triggerScan();
    }
  }, [open, statusQuery.isLoading, statusQuery.isFetching, statusQuery.data?.state, triggerScan]);

  // Pre-select default safe categories on fresh scan.
  React.useEffect(() => {
    const cats = scanState.data?.categories;
    if (!cats) return;
    const defaults = new Set<string>();
    for (const c of cats) {
      if (c.available && c.default_selected && c.risk !== "protected") {
        defaults.add(c.id);
      }
    }
    setSelected(defaults);
  }, [scanState.data]);

  const categories = scanState.data?.categories ?? [];
  const cleanable = categories.filter((c) => c.risk !== "protected");
  const protectedItems = categories.filter((c) => c.risk === "protected");

  const estimatedReclaim = cleanable
    .filter((c) => c.available && selected.has(c.id))
    .reduce((sum, c) => sum + c.bytes, 0);

  const disk = (isDone && job?.after_disk?.total_bytes ? job.after_disk : scanState.data?.disk) ?? undefined;
  const usedPct = diskPct(disk);

  const toggleCategory = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleRun = async () => {
    setActionError(null);
    setHideLastResults(false);
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    try {
      await startCleanup({ categories: ids, journal_keep_mb: 500 }).unwrap();
      setPolling(true);
      void statusQuery.refetch();
    } catch (err) {
      setActionError(rtkErrorMessage(err));
    }
  };

  const handleRescan = () => {
    setActionError(null);
    setHideLastResults(true);
    void triggerScan();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HardDrive className="size-4 text-muted-foreground" />
            Disk cleanup
          </DialogTitle>
          <DialogDescription>
            Reclaim space from build cache, unused container images, logs, and temporary files.
            Cleanup runs in the background so large jobs won&apos;t time out.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
          {/* Current disk summary bar */}
          {disk && disk.total_bytes > 0 ? (
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">
                  {formatBytes(disk.used_bytes)} used of {formatBytes(disk.total_bytes)}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {formatBytes(disk.avail_bytes)} free ({Math.round(usedPct)}%)
                </span>
              </div>
              <Progress value={usedPct} className="mt-2 h-2" />
              {!isRunning && !isDone && estimatedReclaim > 0 && (
                <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-emerald-600 dark:text-emerald-400">
                  <Sparkles className="size-3.5" />
                  Estimated reclaimable from selection: <strong>{formatBytes(estimatedReclaim)}</strong>
                </p>
              )}
            </div>
          ) : null}

          {actionError && (
            <div className="rounded-md border border-destructive/40 bg-destructive-tint px-3 py-2 text-xs text-destructive">
              {actionError}
            </div>
          )}

          {/* Running / completed async progress view */}
          {job && (isRunning || (!hideLastResults && isDone && (job.results?.length ?? 0) > 0)) ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    {isRunning && <Loader2 className="size-3.5 animate-spin text-primary" />}
                    {job.message}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{job.percent}%</span>
                </div>
                <Progress value={job.percent} className="h-2" />
              </div>

              <div className="divide-y divide-border/50 rounded-lg border border-border/60">
                {job.results?.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ResultIcon state={r.state} />
                      <div className="min-w-0">
                        <div className="font-medium text-foreground">{r.label}</div>
                        {r.message && (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {r.message}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      {r.reclaimed_bytes > 0 ? (
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          +{formatBytes(r.reclaimed_bytes)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground capitalize">{r.state}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Scan selection view */}
          {!isRunning && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">
                  {scanState.isFetching ? "Scanning disk usage…" : "Select categories to clean"}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={handleRescan}
                  disabled={scanState.isFetching}
                >
                  <RefreshCw className={cn("mr-1 size-3", scanState.isFetching && "animate-spin")} />
                  Rescan
                </Button>
              </div>

              {scanState.isFetching && categories.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-lg border border-border/60 py-8 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Inspecting Docker, k3s images, logs, and caches…
                </div>
              ) : (
                <div className="divide-y divide-border/50 rounded-lg border border-border/60">
                  {cleanable.map((cat) => {
                    const checked = cat.available && selected.has(cat.id);
                    return (
                      <label
                        key={cat.id}
                        className={cn(
                          "flex items-start justify-between gap-3 px-3 py-2.5 transition-colors",
                          cat.available
                            ? "cursor-pointer hover:bg-muted/40"
                            : "cursor-not-allowed opacity-60",
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <Checkbox
                            className="mt-0.5"
                            checked={checked}
                            disabled={!cat.available}
                            onCheckedChange={(v) => toggleCategory(cat.id, Boolean(v))}
                          />
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-foreground">
                                {cat.label}
                              </span>
                              <RiskBadge risk={cat.risk} />
                              {cat.item_count ? (
                                <span className="text-[11px] text-muted-foreground">
                                  ({cat.item_count})
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {cat.available ? cat.description : cat.reason || cat.description}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium tabular-nums text-foreground">
                          {cat.available ? formatBytes(cat.bytes) : "—"}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              {protectedItems.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <ShieldCheck className="size-3.5" />
                    Protected (never deleted)
                  </p>
                  <div className="divide-y divide-border/40 rounded-lg border border-dashed border-border/60 bg-muted/20">
                    {protectedItems.map((cat) => (
                      <div
                        key={cat.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-[11.5px] text-muted-foreground"
                      >
                        <div>
                          <span className="font-medium text-foreground/80">{cat.label}</span>
                          {cat.reason ? <span className="ml-1.5">— {cat.reason}</span> : null}
                        </div>
                        <span className="shrink-0 tabular-nums">{formatBytes(cat.bytes)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
            {isRunning ? "Run in background" : "Close"}
          </Button>
          {!isRunning && (
            <Button
              className="w-full sm:w-auto"
              onClick={handleRun}
              disabled={selected.size === 0 || startState.isLoading}
            >
              {startState.isLoading ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 size-3.5" />
              )}
              Clean selected
              {estimatedReclaim > 0 ? ` (${formatBytes(estimatedReclaim)})` : ""}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
