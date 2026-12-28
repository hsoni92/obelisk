"use client";

import {
  diskUsedPct,
  formatMemoryMB,
  formatStorageMB,
  summarizePeerCapacity,
} from "@/components/connectivity/peer-stats";
import type { ConnectivityPeer } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { useMemo } from "react";

type FleetCapacityStripProps = {
  peers: ConnectivityPeer[];
  /** Compact variant fits tighter cards like the Overview Connectivity widget. */
  compact?: boolean;
  className?: string;
};

function Meter({
  pct,
  tone = "success",
}: {
  pct: number;
  tone?: "success" | "warning" | "destructive" | "neutral";
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const fill =
    tone === "destructive"
      ? "bg-destructive"
      : tone === "warning"
        ? "bg-warning"
        : tone === "neutral"
          ? "bg-muted-foreground/50"
          : "bg-success";
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn("h-full rounded-full transition-all duration-300", fill)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/**
 * Quiet, executive-grade strip showing the combined compute & storage capacity
 * offered by peered machines (with live online share and free disk).
 */
export function FleetCapacityStrip({
  peers,
  compact = false,
  className,
}: FleetCapacityStripProps) {
  const cap = useMemo(() => summarizePeerCapacity(peers), [peers]);

  if (cap.peersWithCompute === 0 && cap.peersWithDisk === 0) {
    return null;
  }

  const cpuPct = cap.totalCpus ? (cap.onlineCpus / cap.totalCpus) * 100 : 0;
  const memPct = cap.totalMemoryMB
    ? (cap.onlineMemoryMB / cap.totalMemoryMB) * 100
    : 0;
  const storageUsedPct =
    cap.totalDiskMB > 0 && cap.freeDiskMB >= 0
      ? diskUsedPct(cap.totalDiskMB, cap.freeDiskMB)
      : null;
  const storageTone =
    storageUsedPct === null
      ? "neutral"
      : storageUsedPct >= 90
        ? "destructive"
        : storageUsedPct >= 80
          ? "warning"
          : "success";

  const cellClass = cn(
    "min-w-0 rounded-lg bg-muted/35 ring-1 ring-border/50",
    compact ? "px-3 py-2" : "px-3.5 py-2.5",
  );

  return (
    <div
      className={cn(
        "grid gap-2",
        compact
          ? "grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3"
          : "grid-cols-1 sm:grid-cols-3",
        className,
      )}
    >
      {/* CPU */}
      <div className={cellClass}>
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Cpu className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            Compute
          </span>
          <span className="tabular-nums text-[10.5px]">
            {cap.onlineCpus}/{cap.totalCpus} live
          </span>
        </div>
        <p
          className={cn(
            "mt-1 font-medium leading-none tracking-tight text-foreground tabular-nums",
            compact ? "text-[15px]" : "text-[17px]",
          )}
        >
          {cap.totalCpus}{" "}
          <span className="text-[11px] font-normal text-muted-foreground">
            vCPU
          </span>
        </p>
        <div className="mt-2">
          <Meter
            pct={cpuPct}
            tone={cap.onlineCpus < cap.totalCpus ? "warning" : "success"}
          />
        </div>
      </div>

      {/* Memory */}
      <div className={cellClass}>
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <MemoryStick
              className="size-3 shrink-0 text-muted-foreground"
              aria-hidden
            />
            Memory
          </span>
          <span className="tabular-nums text-[10.5px]">
            {formatMemoryMB(cap.onlineMemoryMB)} live
          </span>
        </div>
        <p
          className={cn(
            "mt-1 font-medium leading-none tracking-tight text-foreground tabular-nums",
            compact ? "text-[15px]" : "text-[17px]",
          )}
        >
          {formatMemoryMB(cap.totalMemoryMB)}
        </p>
        <div className="mt-2">
          <Meter
            pct={memPct}
            tone={cap.onlineMemoryMB < cap.totalMemoryMB ? "warning" : "success"}
          />
        </div>
      </div>

      {/* Storage */}
      <div className={cellClass}>
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <HardDrive
              className="size-3 shrink-0 text-muted-foreground"
              aria-hidden
            />
            Storage
          </span>
          <span className="tabular-nums text-[10.5px]">
            {cap.peersWithDisk > 0
              ? `${formatStorageMB(cap.freeDiskMB)} free`
              : "Unreported"}
          </span>
        </div>
        <p
          className={cn(
            "mt-1 font-medium leading-none tracking-tight text-foreground tabular-nums",
            compact ? "text-[15px]" : "text-[17px]",
          )}
        >
          {cap.peersWithDisk > 0 ? formatStorageMB(cap.totalDiskMB) : "—"}
        </p>
        <div className="mt-2">
          <Meter
            pct={storageUsedPct ?? 0}
            tone={storageTone}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Compact per-peer cell showing CPU, RAM, and Disk with a hairline usage bar.
 * Designed to fit cleanly in a single dense peer row.
 */
export function PeerResourceCell({ peer }: { peer: ConnectivityPeer }) {
  const id = peer.identity;
  const hasCompute = Boolean(id?.cpus || id?.memory_mb);
  const hasDisk = Boolean(id?.disk_total_mb && id.disk_total_mb > 0);
  const usedPct = diskUsedPct(id?.disk_total_mb, id?.disk_free_mb);
  const diskTone =
    usedPct === null
      ? "neutral"
      : usedPct >= 90
        ? "destructive"
        : usedPct >= 80
          ? "warning"
          : "success";

  if (!hasCompute && !hasDisk) {
    return (
      <span className="text-[11px] text-muted-foreground/70">Unreported</span>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      {/* CPU · RAM */}
      <div className="flex items-center gap-1.5 text-[12px] leading-tight text-foreground tabular-nums">
        {id?.cpus ? (
          <span className="font-medium">
            {id.cpus}
            <span className="ml-0.5 text-[10.5px] font-normal text-muted-foreground">
              c
            </span>
          </span>
        ) : null}
        {id?.cpus && id?.memory_mb ? (
          <span className="text-muted-foreground/50">·</span>
        ) : null}
        {id?.memory_mb ? (
          <span className="font-medium">{formatMemoryMB(id.memory_mb)}</span>
        ) : null}
      </div>

      {/* Disk + hairline usage bar */}
      {hasDisk ? (
        <div
          className="space-y-0.5"
          title={
            usedPct !== null
              ? `${formatStorageMB(id?.disk_free_mb)} free of ${formatStorageMB(id?.disk_total_mb)} (${Math.round(usedPct)}% used)`
              : `${formatStorageMB(id?.disk_total_mb)} disk`
          }
        >
          <div className="flex items-center justify-between gap-2 text-[10.5px] leading-tight text-muted-foreground tabular-nums">
            <span className="truncate">{formatStorageMB(id?.disk_total_mb)}</span>
            {usedPct !== null ? (
              <span
                className={cn(
                  "shrink-0",
                  usedPct >= 90
                    ? "text-destructive"
                    : usedPct >= 80
                      ? "text-warning"
                      : "text-muted-foreground",
                )}
              >
                {formatStorageMB(id?.disk_free_mb)} free
              </span>
            ) : null}
          </div>
          {usedPct !== null ? <Meter pct={usedPct} tone={diskTone} /> : null}
        </div>
      ) : (
        <p className="text-[10.5px] leading-tight text-muted-foreground/70">
          Disk unreported
        </p>
      )}
    </div>
  );
}
