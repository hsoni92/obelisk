import { relativeTime } from "@/lib/overview-series";
import type { PeerIdentity } from "@/lib/types";

function memory(mb?: number): string | undefined {
  if (!mb) return undefined;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}

/** One line for list rows: host · OS · platform. */
export function identitySummary(id?: PeerIdentity): string {
  if (!id) return "";
  return [id.hostname, id.os, id.platform].filter(Boolean).join(" · ");
}

/**
 * The facts a gateway admin uses to recognise where a peer comes from.
 * `remoteAddr` is what the gateway saw on the wire, not self-reported.
 */
export function PeerIdentityGrid({
  identity,
  machineId,
  remoteAddr,
}: {
  identity?: PeerIdentity;
  machineId?: string;
  remoteAddr?: string;
}) {
  const rows: [string, string | undefined][] = [
    ["Host name", identity?.hostname],
    ["Machine ID", machineId],
    ["Seen from", remoteAddr],
    ["OS", identity?.os],
    ["Kernel", identity?.kernel],
    ["Platform", identity?.platform],
    [
      "Resources",
      identity?.cpus
        ? [`${identity.cpus} CPU`, memory(identity.memory_mb)].filter(Boolean).join(" · ")
        : undefined,
    ],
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
