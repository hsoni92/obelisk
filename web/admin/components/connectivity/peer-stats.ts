import type { ConnectivityPeer, ConnectivityState } from "@/lib/types";

const RANK: Partial<Record<ConnectivityState, number>> = {
  offline: 0,
  degraded: 1,
  connected: 2,
};

/** One cell per time bin: the worst known peer state in that bin. */
export function aggregateStrip(peers: ConnectivityPeer[]): ConnectivityState[] {
  const bins = peers[0]?.strip.length ?? 0;
  return Array.from({ length: bins }, (_, i) => {
    let worst: ConnectivityState | null = null;
    for (const p of peers) {
      const s = p.strip[i];
      const r = RANK[s];
      if (r === undefined) continue;
      if (worst === null || r < (RANK[worst] ?? 99)) worst = s;
    }
    return worst ?? "no_data";
  });
}

/** Share of observed bins in which a peer was connected, across all peers. */
export function availability(peers: ConnectivityPeer[]): number | null {
  let known = 0;
  let up = 0;
  for (const p of peers) {
    for (const s of p.strip) {
      if (RANK[s] === undefined) continue;
      known++;
      if (s === "connected") up++;
    }
  }
  return known ? (up / known) * 100 : null;
}

/** Share of observed bins in which a single peer was connected. */
export function peerAvailability(bins: ConnectivityState[]): number | null {
  let known = 0;
  let up = 0;
  for (const s of bins) {
    if (RANK[s] === undefined) continue;
    known++;
    if (s === "connected") up++;
  }
  return known ? (up / known) * 100 : null;
}

export type PeerCapacitySummary = {
  totalCpus: number;
  onlineCpus: number;
  totalMemoryMB: number;
  onlineMemoryMB: number;
  totalDiskMB: number;
  freeDiskMB: number;
  onlineDiskMB: number;
  onlineFreeDiskMB: number;
  peersWithCompute: number;
  peersWithDisk: number;
};

/** Aggregate CPU, memory, and disk capacity across peers (total vs live). */
export function summarizePeerCapacity(peers: ConnectivityPeer[]): PeerCapacitySummary {
  let totalCpus = 0;
  let onlineCpus = 0;
  let totalMemoryMB = 0;
  let onlineMemoryMB = 0;
  let totalDiskMB = 0;
  let freeDiskMB = 0;
  let onlineDiskMB = 0;
  let onlineFreeDiskMB = 0;
  let peersWithCompute = 0;
  let peersWithDisk = 0;

  for (const p of peers) {
    const id = p.identity;
    if (!id) continue;
    const isOnline = p.state === "connected" || p.state === "degraded";
    if (id.cpus || id.memory_mb) peersWithCompute++;
    if (id.cpus) {
      totalCpus += id.cpus;
      if (isOnline) onlineCpus += id.cpus;
    }
    if (id.memory_mb) {
      totalMemoryMB += id.memory_mb;
      if (isOnline) onlineMemoryMB += id.memory_mb;
    }
    if (id.disk_total_mb && id.disk_total_mb > 0) {
      peersWithDisk++;
      totalDiskMB += id.disk_total_mb;
      const free = Math.max(0, Math.min(id.disk_free_mb ?? 0, id.disk_total_mb));
      if (id.disk_free_mb !== undefined) {
        freeDiskMB += free;
      }
      if (isOnline) {
        onlineDiskMB += id.disk_total_mb;
        if (id.disk_free_mb !== undefined) {
          onlineFreeDiskMB += free;
        }
      }
    }
  }

  return {
    totalCpus,
    onlineCpus,
    totalMemoryMB,
    onlineMemoryMB,
    totalDiskMB,
    freeDiskMB,
    onlineDiskMB,
    onlineFreeDiskMB,
    peersWithCompute,
    peersWithDisk,
  };
}

/** Format MiB as concise RAM size: 512 MB, 12 GB, 12.5 GB, 128 GB. */
export function formatMemoryMB(mb?: number): string {
  if (!mb || mb <= 0) return "—";
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return Number.isInteger(gb) || gb >= 100
    ? `${Math.round(gb)} GB`
    : `${gb.toFixed(1).replace(/\.0$/, "")} GB`;
}

/** Format MiB as concise storage size: 64 GB, 512 GB, 1.2 TB. */
export function formatStorageMB(mb?: number): string {
  if (mb === undefined || mb < 0) return "—";
  if (mb === 0) return "0 GB";
  const gb = mb / 1024;
  if (gb < 1) return `${Math.round(mb)} MB`;
  if (gb < 1024) {
    return gb >= 100 ? `${Math.round(gb)} GB` : `${gb.toFixed(1).replace(/\.0$/, "")} GB`;
  }
  const tb = gb / 1024;
  return `${tb.toFixed(tb >= 10 ? 0 : 1).replace(/\.0$/, "")} TB`;
}

/** Percentage of disk currently used (0–100), or null when free space is unknown. */
export function diskUsedPct(totalMB?: number, freeMB?: number): number | null {
  if (!totalMB || totalMB <= 0 || freeMB === undefined) return null;
  const used = Math.max(0, totalMB - Math.max(0, freeMB));
  return Math.min(100, Math.max(0, (used / totalMB) * 100));
}

