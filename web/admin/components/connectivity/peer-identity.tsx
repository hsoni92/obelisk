import {
  diskUsedPct,
  formatMemoryMB,
  formatStorageMB,
} from "@/components/connectivity/peer-stats";
import { relativeTime } from "@/lib/overview-series";
import type { PeerIdentity } from "@/lib/types";

/** One line for list rows: host · OS · platform. */
export function identitySummary(id?: PeerIdentity): string {
  if (!id) return "";
  return [id.hostname, id.os, id.platform].filter(Boolean).join(" · ");
}

function formatDiskDetail(totalMB?: number, freeMB?: number): string | undefined {
  if (!totalMB || totalMB <= 0) return undefined;
  const total = formatStorageMB(totalMB);
  const pct = diskUsedPct(totalMB, freeMB);
  if (pct === null) return total;
  return `${formatStorageMB(freeMB)} free / ${total} (${Math.round(pct)}% used)`;
}

/**
 * The facts a gateway admin uses to recognise where a peer comes from.
 * `remoteAddr` is what the gateway saw on the wire, not self-reported.
 */
export function PeerIdentityGrid({
  identity,
  machineId,
  remoteAddr,
  layout = "stacked",
}: {
  identity?: PeerIdentity;
  machineId?: string;
  remoteAddr?: string;
  layout?: "stacked" | "grid";
}) {
  const rows: [string, string | undefined][] = [
    ["Machine name", identity?.machine_name],
    ["Host name", identity?.hostname],
    ["Machine ID", machineId],
    ["Seen from", remoteAddr],
    ["Compute", identity?.cpus ? `${identity.cpus} vCPU` : undefined],
    ["Memory", identity?.memory_mb ? formatMemoryMB(identity.memory_mb) : undefined],
    ["Disk", formatDiskDetail(identity?.disk_total_mb, identity?.disk_free_mb)],
    [
      "Build",
      identity?.installed_build
        ? `build-${identity.installed_build}${
            identity.update_available && identity.latest_build
              ? ` (build-${identity.latest_build} available)`
              : ""
          }`
        : undefined,
    ],
    ["OS", identity?.os],
    ["Kernel", identity?.kernel],
    ["Platform", identity?.platform],
    ["Addresses", identity?.ips?.join(", ")],
    ["Public host", identity?.public_host],
    ["Profile", identity?.profile],
    ["Running since", identity?.started_at ? relativeTime(identity.started_at) : undefined],
  ];
  const shown = rows.filter(([, v]) => v);
  if (shown.length === 0) {
    return (
      <p className="text-metadata text-muted-foreground">
        No identity reported. This appliance may be running an older version.
      </p>
    );
  }
  if (layout === "grid") {
    return (
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-[12px] sm:grid-cols-2 lg:grid-cols-3">
        {shown.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
              {k}
            </dt>
            <dd
              className="mt-0.5 truncate font-mono text-[11.5px] text-foreground"
              title={v}
            >
              {v}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-metadata">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="truncate font-mono text-foreground" title={v}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}
