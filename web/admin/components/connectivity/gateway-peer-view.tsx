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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PeerFlowScene } from "@/components/connectivity/peer-flow-scene";
import { availability } from "@/components/connectivity/peer-stats";
import { PeerStrip } from "@/components/connectivity/peer-strip";
import {
  PeerIdentityGrid,
  identitySummary,
} from "@/components/connectivity/peer-identity";
import {
  STATE_LABEL,
  formatSpan,
} from "@/components/connectivity/connectivity-format";
import { relativeTime } from "@/lib/overview-series";
import {
  connectivityPollOptions,
  rtkErrorMessage,
  useApproveFederationPeerMutation,
  useDeleteFederationPeerMutation,
  useDenyFederationPeerMutation,
  useGetConnectivityQuery,
} from "@/lib/store/obelisk-api";
import { toast } from "@/lib/toast";
import type { ConnectivityPeer, PairingRequest } from "@/lib/types";
import { ShieldQuestion, Unplug } from "lucide-react";
import * as React from "react";

/** One sentence per peer: how long it has been in its current state. */
function describeState(peer: ConnectivityPeer): string {
  const prefix = peer.state_since_capped ? "≥ " : "";
  switch (peer.state) {
    case "connected":
      return `Up for ${prefix}${formatSpan(peer.observed_seconds)}`;
    case "offline":
      return `Down for ${prefix}${formatSpan(peer.observed_seconds)}`;
    case "degraded":
      return `Degraded for ${prefix}${formatSpan(peer.observed_seconds)}`;
    case "never":
      return "Waiting for its first heartbeat";
    default:
      return STATE_LABEL[peer.state];
  }
}

function probeLine(peer: ConnectivityPeer): string {
  if (!peer.probe_known) return "Reachability check pending";
  const checked = peer.probe_checked_at
    ? ` · checked ${relativeTime(peer.probe_checked_at)}`
    : "";
  if (peer.probe_reachable) return `Reachable${checked}`;
  return `Not reachable${checked}`;
}

function stateBadge(peer: ConnectivityPeer) {
  switch (peer.state) {
    case "connected":
      return <Badge variant="success">{STATE_LABEL.connected}</Badge>;
    case "degraded":
      return <Badge variant="warning">{STATE_LABEL.degraded}</Badge>;
    case "offline":
      return (
        <Badge className="bg-destructive-tint text-destructive">
          {STATE_LABEL.offline}
        </Badge>
      );
    default:
      return <Badge variant="outline">{STATE_LABEL[peer.state]}</Badge>;
  }
}

function PeerRow({
  peer,
  windowStart,
  binMinutes,
  onRemove,
  removing,
}: {
  peer: ConnectivityPeer;
  windowStart?: string;
  binMinutes: number;
  onRemove: (id: string) => void;
  removing: boolean;
}) {
  return (
    <li className="space-y-2.5 bg-card px-5 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{peer.id}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {identitySummary(peer.identity) ||
              peer.machine_id ||
              (peer.tunnel_connected ? "Tunnel connected" : "Tunnel disconnected")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stateBadge(peer)}
          <span className="text-metadata text-muted-foreground">
            {describeState(peer)}
          </span>
          {peer.tunnel_connected || (peer.probe_known && peer.probe_reachable) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              asChild
            >
              <a
                href={`/api/v1/peers/${encodeURIComponent(peer.id)}/ui/`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open Admin UI
              </a>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled
              title="Tunnel disconnected and peer is not reachable over tailnet"
            >
              Open Admin UI
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-destructive border-destructive/30 hover:bg-destructive/10"
            disabled={removing}
            onClick={() => onRemove(peer.id)}
          >
            Remove
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-metadata text-muted-foreground">
        <span>
          {peer.last_seen ? `Heartbeat ${relativeTime(peer.last_seen)}` : "No heartbeat yet"}
        </span>
        <span title={peer.probe_error || undefined} className="truncate">
          {probeLine(peer)}
        </span>
        {peer.duplicate_machine_id ? (
          <Badge variant="warning">Duplicate machine ID</Badge>
        ) : null}
      </div>

      <details className="group text-metadata">
        <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
          Machine details
        </summary>
        <div className="mt-2">
          <PeerIdentityGrid
            identity={peer.identity}
            machineId={peer.machine_id}
            remoteAddr={peer.remote_addr}
          />
          {peer.approved_at ? (
            <p className="mt-2 text-muted-foreground">
              Approved {relativeTime(peer.approved_at)}
            </p>
          ) : null}
        </div>
      </details>

      <PeerStrip
        peerId={peer.id}
        bins={peer.strip}
        windowStart={windowStart}
        binMinutes={binMinutes}
      />
    </li>
  );
}

function StripLegend() {
  const items: { label: string; color: string }[] = [
    { label: "Connected", color: "var(--success)" },
    { label: "Degraded", color: "var(--warning)" },
    { label: "Offline", color: "var(--destructive)" },
    { label: "No data", color: "var(--muted)" },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            className="inline-block size-2.5 rounded-sm"
            style={{ backgroundColor: item.color }}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

function PairingRequestCard({
  request,
  busy,
  onApprove,
  onDeny,
  onForget,
}: {
  request: PairingRequest;
  busy: boolean;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
  onForget: (id: string) => void;
}) {
  return (
    <li className="space-y-2.5 bg-card px-5 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {request.identity?.hostname || request.id}
          </p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            Peer ID {request.id}
            {request.requested_at ? ` · requested ${relativeTime(request.requested_at)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {request.denied ? (
            <>
              <Badge className="bg-destructive-tint text-destructive">Denied</Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onForget(request.id)}
              >
                Forget
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive border-destructive/30 hover:bg-destructive/10"
                disabled={busy}
                onClick={() => onDeny(request.id)}
              >
                Deny
              </Button>
              <Button type="button" size="sm" disabled={busy} onClick={() => onApprove(request.id)}>
                Approve
              </Button>
            </>
          )}
        </div>
      </div>
      <PeerIdentityGrid
        identity={request.identity}
        machineId={request.machine_id}
        remoteAddr={request.remote_addr}
      />
    </li>
  );
}

export function GatewayPeerView() {
  const { data, error } = useGetConnectivityQuery(
    undefined,
    connectivityPollOptions,
  );
  const [deletePeer, deleteState] = useDeleteFederationPeerMutation();
  const [approvePeer, approveState] = useApproveFederationPeerMutation();
  const [denyPeer, denyState] = useDenyFederationPeerMutation();
  const [peerToRemove, setPeerToRemove] = React.useState<string | null>(null);

  async function onConfirmRemove() {
    const id = peerToRemove;
    if (!id) return;
    try {
      await deletePeer(id).unwrap();
      toast.success(`Removed peer ${id}`);
      setPeerToRemove(null);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function onApprove(id: string) {
    try {
      await approvePeer(id).unwrap();
      toast.success(`Approved ${id}. It connects on its next check-in.`);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function onDeny(id: string) {
    try {
      await denyPeer(id).unwrap();
      toast.success(`Denied ${id}`);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function onForget(id: string) {
    try {
      await deletePeer(id).unwrap();
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  if (error && !data) {
    return (
      <Card className="p-6">
        <p className="text-sm text-destructive">{rtkErrorMessage(error)}</p>
      </Card>
    );
  }
  // Render nothing until the role is known. A local host never shows this card.
  if (!data) return null;
  if (!data.peer_view_enabled) return null;

  const peers = data.peers;
  const avail = availability(peers);
  const counts = data.counts;
  const requests = data.pairing_requests ?? [];
  const requestBusy = approveState.isLoading || denyState.isLoading || deleteState.isLoading;
  return (
    <section aria-labelledby="peers-heading" className="space-y-4">
      {requests.length > 0 ? (
        <Card className="divide-y divide-border/60 border-warning/40 p-0">
          <div className="flex items-center gap-2.5 px-5 py-3.5">
            <ShieldQuestion className="size-4 shrink-0 text-warning" aria-hidden />
            <h2 className="text-sm font-medium text-foreground">
              Pairing requests
            </h2>
            <span className="text-[11px] text-muted-foreground">
              Verify machine details before approving
            </span>
          </div>
          <ul className="divide-y divide-border/60">
            {requests.map((r) => (
              <PairingRequestCard
                key={r.id}
                request={r}
                busy={requestBusy}
                onApprove={(id) => void onApprove(id)}
                onDeny={(id) => void onDeny(id)}
                onForget={(id) => void onForget(id)}
              />
            ))}
          </ul>
        </Card>
      ) : null}
      <Card className="divide-y divide-border/60 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 id="peers-heading" className="text-sm font-medium text-foreground">
              Peers
            </h2>
            {peers.length > 0 ? (
              <Badge variant="success" className="tabular-nums">
                {peers.length}
              </Badge>
            ) : null}
          </div>
          <span
            className="text-[11px] text-muted-foreground tabular-nums"
            title={
              data.monitoring_since
                ? `Monitoring since ${new Date(data.monitoring_since).toLocaleString()}`
                : undefined
            }
          >
            {data.monitoring_since
              ? `Since ${new Date(data.monitoring_since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · `
              : "Not monitoring · "}
            offline after {Math.round(data.heartbeat_stale_seconds / 60)}m
          </span>
        </div>

        {peers.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-6">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Unplug className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                No peers connected
              </p>
              <p className="text-metadata text-muted-foreground">
                Paste the advertise URL on another Obelisk to pair.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid items-center gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[17.5rem_minmax(0,1fr)]">
              <div
                role="img"
                aria-label={`${counts.connected ?? 0} of ${peers.length} peers connected`}
                className="mx-auto w-full max-w-[17.5rem]"
              >
                <PeerFlowScene peers={peers} connected={counts.connected ?? 0} />
              </div>
              <div className="space-y-2.5">
                <div className="flex items-baseline gap-2">
                  <p className="text-3xl font-normal leading-none tabular-nums text-foreground">
                    {avail === null ? "—" : `${avail >= 99.95 ? 100 : avail.toFixed(1)}%`}
                  </p>
                  <p className="text-metadata text-muted-foreground">
                    available, {data.window_hours} h
                  </p>
                </div>
                <ul className="flex flex-wrap gap-x-5 gap-y-1 text-metadata">
                  <li className="text-muted-foreground">
                    <span className="font-medium tabular-nums" style={{ color: "var(--success)" }}>
                      {counts.connected ?? 0}
                    </span>{" "}
                    connected
                  </li>
                  <li className="text-muted-foreground">
                    <span className="font-medium tabular-nums" style={{ color: "var(--warning)" }}>
                      {counts.degraded ?? 0}
                    </span>{" "}
                    degraded
                  </li>
                  <li className="text-muted-foreground">
                    <span className="font-medium tabular-nums" style={{ color: "var(--destructive)" }}>
                      {counts.offline ?? 0}
                    </span>{" "}
                    offline
                  </li>
                  {counts.never ? (
                    <li className="text-muted-foreground">
                      <span className="font-medium tabular-nums">{counts.never}</span> waiting
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
            <ul className="divide-y divide-border/60">
              {peers.map((peer) => (
                <PeerRow
                  key={peer.id}
                  peer={peer}
                  windowStart={data.window_start}
                  binMinutes={data.bin_minutes}
                  onRemove={setPeerToRemove}
                  removing={deleteState.isLoading}
                />
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <StripLegend />
            </div>
          </>
        )}
      </Card>

      <AlertDialog
        open={peerToRemove != null}
        onOpenChange={(open) => !open && setPeerToRemove(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove peer from gateway?</AlertDialogTitle>
            <AlertDialogDescription>
              Federated services for <span className="font-mono">{peerToRemove}</span>{" "}
              disappear from this gateway until the peer registers again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void onConfirmRemove()}
            >
              Remove peer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
