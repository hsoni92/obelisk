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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import {
  STATE_LABEL,
  formatSpan,
} from "@/components/connectivity/connectivity-format";
import {
  FleetCapacityStrip,
  PeerResourceCell,
} from "@/components/connectivity/peer-capacity-bar";
import { PeerFlowScene } from "@/components/connectivity/peer-flow-scene";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PeerIdentityGrid,
  identitySummary,
} from "@/components/connectivity/peer-identity";
import {
  availability,
  peerAvailability,
} from "@/components/connectivity/peer-stats";
import { PeerStrip } from "@/components/connectivity/peer-strip";
import { formatPeerLabel } from "@/lib/peer-label";
import { relativeTime } from "@/lib/overview-series";
import {
  connectivityPollOptions,
  rtkErrorMessage,
  useApproveFederationPeerMutation,
  useDeleteFederationPeerMutation,
  useDenyFederationPeerMutation,
  useGetConnectivityQuery,
  useTriggerPeerUpdateMutation,
} from "@/lib/store/obelisk-api";
import { toast } from "@/lib/toast";
import type {
  ConnectivityPeer,
  ConnectivityState,
  PairingRequest,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Search,
  ShieldQuestion,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import * as React from "react";

type StatusFilter = "all" | "connected" | "degraded" | "offline" | "never";
type SortKey = "status" | "cpu" | "memory" | "disk" | "name";

const STATUS_RANK: Record<ConnectivityState, number> = {
  connected: 0,
  degraded: 1,
  offline: 2,
  never: 3,
  no_data: 4,
  unknown: 5,
};

const PEER_ROW_GRID =
  "xl:grid-cols-[minmax(0,1.45fr)_minmax(128px,0.9fr)_minmax(96px,0.68fr)_minmax(128px,0.92fr)_minmax(96px,0.66fr)_auto]";

function peerTone(state: ConnectivityState): StatusTone {
  switch (state) {
    case "connected":
      return "ok";
    case "degraded":
      return "warn";
    case "offline":
      return "bad";
    default:
      return "idle";
  }
}

function stateTextClass(state: ConnectivityState): string {
  switch (state) {
    case "connected":
      return "text-success";
    case "degraded":
      return "text-warning";
    case "offline":
      return "text-destructive";
    default:
      return "text-muted-foreground";
  }
}

function shortStateLabel(state: ConnectivityState): string {
  if (state === "never") return "Waiting";
  return STATE_LABEL[state];
}

function compactSpan(peer: ConnectivityPeer): string {
  const prefix = peer.state_since_capped ? "≥ " : "";
  switch (peer.state) {
    case "connected":
      return `Up ${prefix}${formatSpan(peer.observed_seconds)}`;
    case "offline":
      return `Down ${prefix}${formatSpan(peer.observed_seconds)}`;
    case "degraded":
      return `${prefix}${formatSpan(peer.observed_seconds)}`;
    case "never":
      return "First check-in";
    default:
      return "—";
  }
}

function formatAvailPct(val: number | null): string {
  if (val === null) return "—";
  return `${val >= 99.95 ? 100 : val.toFixed(1)}%`;
}

function matchesSearch(peer: ConnectivityPeer, q: string): boolean {
  if (!q) return true;
  const hay = [
    peer.id,
    peer.machine_id,
    peer.identity?.machine_name,
    peer.tailnet_host,
    peer.remote_addr,
    peer.identity?.hostname,
    peer.identity?.os,
    peer.identity?.platform,
    ...(peer.identity?.ips ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function copyText(text: string, label: string) {
  if (typeof navigator === "undefined" || !navigator.clipboard) return;
  void navigator.clipboard.writeText(text).then(
    () => toast.success(`Copied ${label}`),
    () => toast.error(`Failed to copy ${label}`),
  );
}

function PeerRow({
  peer,
  windowStart,
  binMinutes,
  onRequestUpdate,
  updating,
  onRemove,
  removing,
}: {
  peer: ConnectivityPeer;
  windowStart?: string;
  binMinutes: number;
  onRequestUpdate: (peer: ConnectivityPeer, targetBuild: number) => void;
  updating: boolean;
  onRemove: (id: string) => void;
  removing: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const canOpenUI =
    peer.tunnel_connected || (peer.probe_known && peer.probe_reachable);
  const avail = peerAvailability(peer.strip);
  const summary =
    identitySummary(peer.identity) ||
    peer.machine_id ||
    (peer.tunnel_connected ? "Tunnel connected" : "Tunnel disconnected");
  const id = peer.identity;
  const displayLabel = formatPeerLabel(peer);
  const installedBuild = id?.installed_build;
  const latestBuild = id?.latest_build;
  const isUpdating = id?.update_phase === "running";
  const isQueued = !isUpdating && Boolean(peer.pending_update_build);
  const isFailed = !isUpdating && !isQueued && id?.update_phase === "failed";
  const hasNewerBuild = Boolean(
    id?.update_available &&
      latestBuild &&
      (!installedBuild || latestBuild > installedBuild),
  );
  const targetBuild =
    peer.pending_update_build ??
    (isUpdating ? id?.update_target_build : undefined) ??
    (hasNewerBuild ? latestBuild : undefined) ??
    id?.update_target_build ??
    latestBuild;
  const canUpdate =
    !isUpdating &&
    !isQueued &&
    Boolean(hasNewerBuild);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <li className="group bg-card transition-colors hover:bg-muted/25">
        <div
          className={cn(
            "grid grid-cols-1 items-center gap-x-4 gap-y-3 px-4 py-3 sm:grid-cols-2 sm:px-5 xl:min-h-[54px] xl:gap-y-2.5 xl:py-2.5",
            PEER_ROW_GRID,
          )}
        >
          {/* Peer identity */}
          <div className="flex min-w-0 items-center gap-3 sm:col-span-2 xl:col-span-1">
            <StatusDot
              tone={peerTone(peer.state)}
              pulse={peer.state === "degraded"}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="truncate text-[13px] font-medium text-foreground"
                  title={displayLabel !== peer.id ? `${displayLabel} (${peer.id})` : peer.id}
                >
                  {displayLabel}
                </span>
                {peer.duplicate_machine_id ? (
                  <Badge
                    variant="warning"
                    className="shrink-0 px-1.5 py-0 text-[10px] leading-4"
                  >
                    Duplicate ID
                  </Badge>
                ) : null}
                {isUpdating ? (
                  <Badge
                    variant="info"
                    className="shrink-0 gap-1 px-1.5 py-0 text-[10px] leading-4 tabular-nums"
                  >
                    <Loader2 className="size-2.5 animate-spin" aria-hidden />
                    Updating{targetBuild ? ` → ${targetBuild}` : ""}
                  </Badge>
                ) : isQueued ? (
                  <Badge
                    variant="outline"
                    className="shrink-0 gap-1 px-1.5 py-0 text-[10px] leading-4 tabular-nums"
                    title="Will start on the peer's next heartbeat"
                  >
                    Queued{targetBuild ? ` · ${targetBuild}` : ""}
                  </Badge>
                ) : isFailed ? (
                  <Badge
                    className="shrink-0 bg-destructive-tint px-1.5 py-0 text-[10px] leading-4 text-destructive"
                    title={id?.update_error || "Last update attempt failed"}
                  >
                    Update failed
                  </Badge>
                ) : canUpdate && targetBuild ? (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onRequestUpdate(peer, targetBuild)}
                    title={`Queue update from build-${installedBuild ?? "?"} to build-${targetBuild}`}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-link-tint px-1.5 py-0 text-[10px] font-medium leading-4 text-link transition-opacity hover:opacity-80 disabled:opacity-50 tabular-nums"
                  >
                    <ArrowUpCircle className="size-2.5" aria-hidden />
                    Update → {targetBuild}
                  </button>
                ) : null}
              </div>
              <p
                className="truncate text-[11px] text-muted-foreground"
                title={summary}
              >
                {installedBuild ? (
                  <span className="mr-1.5 font-mono text-[10.5px] text-foreground/70">
                    build-{installedBuild}
                  </span>
                ) : null}
                {installedBuild && summary ? "· " : null}
                {summary}
              </p>
            </div>
          </div>

          {/* Resources: CPU · RAM · Disk */}
          <div className="min-w-0">
            <PeerResourceCell peer={peer} />
          </div>

          {/* Status & duration */}
          <div className="flex items-center justify-between gap-2 xl:block xl:min-w-0">
            <p
              className={cn(
                "text-[12px] font-medium leading-tight",
                stateTextClass(peer.state),
              )}
            >
              {shortStateLabel(peer.state)}
            </p>
            <p className="text-[11px] leading-tight text-muted-foreground tabular-nums xl:mt-0.5">
              {compactSpan(peer)}
            </p>
          </div>

          {/* 24h availability strip */}
          <div className="flex min-w-0 items-center gap-2.5">
            <PeerStrip
              peerId={peer.id}
              bins={peer.strip}
              windowStart={windowStart}
              binMinutes={binMinutes}
              className="h-2.5"
            />
            <span className="w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
              {formatAvailPct(avail)}
            </span>
          </div>

          {/* Last heartbeat & reachability */}
          <div className="flex items-center justify-between gap-2 xl:block xl:min-w-0">
            <p className="truncate text-[12px] leading-tight text-foreground tabular-nums">
              {peer.last_seen ? relativeTime(peer.last_seen) : "Never"}
            </p>
            <p
              className="mt-0.5 flex items-center gap-1 truncate text-[11px] leading-tight text-muted-foreground"
              title={peer.probe_error || undefined}
            >
              {!peer.probe_known ? (
                <>
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
                  <span className="truncate">Probe pending</span>
                </>
              ) : peer.probe_reachable ? (
                <>
                  <Check
                    className="size-3 shrink-0 text-success"
                    aria-hidden
                  />
                  <span className="truncate">Reachable</span>
                </>
              ) : (
                <>
                  <AlertCircle
                    className="size-3 shrink-0 text-warning"
                    aria-hidden
                  />
                  <span className="truncate text-warning">Unreachable</span>
                </>
              )}
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-1 sm:col-span-2 xl:col-span-1">
            {canOpenUI ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-[11.5px]"
                asChild
              >
                <a
                  href={`/api/v1/peers/${encodeURIComponent(peer.id)}/ui/`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open UI
                  <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-[11.5px]"
                disabled
                title="Tunnel disconnected and peer is not reachable over tailnet"
              >
                Open UI
                <ExternalLink className="size-3" aria-hidden />
              </Button>
            )}

            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="icon"
                size="icon"
                className="size-7 bg-transparent shadow-none text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                aria-label={
                  open ? `Hide details for ${peer.id}` : `Show details for ${peer.id}`
                }
                title="Machine details"
              >
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform duration-200",
                    open && "rotate-180",
                  )}
                  aria-hidden
                />
              </Button>
            </CollapsibleTrigger>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="icon"
                  size="icon"
                  className="size-7 bg-transparent shadow-none text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                  aria-label={`More actions for ${peer.id}`}
                >
                  <MoreHorizontal className="size-3.5" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onSelect={() => copyText(peer.id, "peer ID")}>
                  <Copy className="mr-2 size-3.5" aria-hidden />
                  Copy peer ID
                </DropdownMenuItem>
                {peer.machine_id ? (
                  <DropdownMenuItem
                    onSelect={() => copyText(peer.machine_id!, "machine ID")}
                  >
                    <Copy className="mr-2 size-3.5" aria-hidden />
                    Copy machine ID
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => setOpen((v) => !v)}>
                  <ChevronDown className="mr-2 size-3.5" aria-hidden />
                  {open ? "Hide details" : "Machine details"}
                </DropdownMenuItem>
                {targetBuild && (canUpdate || isFailed) ? (
                  <DropdownMenuItem
                    disabled={updating || isUpdating || isQueued}
                    onSelect={() => onRequestUpdate(peer, targetBuild)}
                  >
                    <ArrowUpCircle className="mr-2 size-3.5 text-link" aria-hidden />
                    {isFailed
                      ? `Retry update (build-${targetBuild})`
                      : `Update to build-${targetBuild}`}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                  disabled={removing}
                  onSelect={() => onRemove(peer.id)}
                >
                  <Trash2 className="mr-2 size-3.5" aria-hidden />
                  Remove peer
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <CollapsibleContent>
          <div className="border-t border-border/50 bg-muted/25 px-4 py-3.5 sm:px-5 xl:pl-10">
            {isFailed && id?.update_error ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive-tint px-3 py-2 text-[11.5px] text-destructive">
                <div className="flex min-w-0 items-start gap-2">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span className="break-all font-mono">{id.update_error}</span>
                </div>
                {targetBuild ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 border-destructive/30 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                    disabled={updating}
                    onClick={() => onRequestUpdate(peer, targetBuild)}
                  >
                    Retry update
                  </Button>
                ) : null}
              </div>
            ) : null}
            {peer.probe_error ? (
              <div className="mb-3 flex items-start gap-2 rounded-md border border-warning/30 bg-warning-tint px-3 py-2 text-[11.5px] text-warning">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span className="break-all font-mono">{peer.probe_error}</span>
              </div>
            ) : null}
            <PeerIdentityGrid
              identity={peer.identity}
              machineId={peer.machine_id}
              remoteAddr={peer.remote_addr}
              layout="grid"
            />
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/40 pt-2.5 text-[11px] text-muted-foreground">
              {peer.approved_at ? (
                <span>Approved {relativeTime(peer.approved_at)}</span>
              ) : null}
              {peer.probe_checked_at ? (
                <span>Probe checked {relativeTime(peer.probe_checked_at)}</span>
              ) : null}
              {peer.tailnet_host ? (
                <span className="font-mono">{peer.tailnet_host}</span>
              ) : null}
            </div>
          </div>
        </CollapsibleContent>
      </li>
    </Collapsible>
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
            className="inline-block size-2 rounded-[2px]"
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
  const [open, setOpen] = React.useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <li className="bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <StatusDot tone={request.denied ? "bad" : "warn"} pulse={!request.denied} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-foreground">
                {request.identity?.machine_name || request.identity?.hostname || request.id}
              </p>
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                {request.id}
                {request.requested_at
                  ? ` · requested ${relativeTime(request.requested_at)}`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="subscribed"
                size="sm"
                className="h-7 gap-1 bg-transparent px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Details
                <ChevronDown
                  className={cn(
                    "size-3 transition-transform duration-200",
                    open && "rotate-180",
                  )}
                  aria-hidden
                />
              </Button>
            </CollapsibleTrigger>
            {request.denied ? (
              <>
                <Badge className="bg-destructive-tint text-destructive">
                  Denied
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-[11.5px]"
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
                  className="h-7 border-destructive/30 px-2.5 text-[11.5px] text-destructive hover:bg-destructive/10"
                  disabled={busy}
                  onClick={() => onDeny(request.id)}
                >
                  Deny
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-[11.5px]"
                  disabled={busy}
                  onClick={() => onApprove(request.id)}
                >
                  Approve
                </Button>
              </>
            )}
          </div>
        </div>
        <CollapsibleContent>
          <div className="border-t border-border/50 bg-muted/25 px-5 py-3 md:pl-10">
            <PeerIdentityGrid
              identity={request.identity}
              machineId={request.machine_id}
              remoteAddr={request.remote_addr}
              layout="grid"
            />
          </div>
        </CollapsibleContent>
      </li>
    </Collapsible>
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
  const [triggerUpdate, updateState] = useTriggerPeerUpdateMutation();
  const [peerToRemove, setPeerToRemove] = React.useState<string | null>(null);
  const [pendingUpdate, setPendingUpdate] = React.useState<{
    peer: ConnectivityPeer;
    targetBuild: number;
  } | null>(null);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");
  const [sortBy, setSortBy] = React.useState<SortKey>("status");

  async function onConfirmUpdate() {
    if (!pendingUpdate) return;
    const { peer, targetBuild } = pendingUpdate;
    try {
      await triggerUpdate({ peerId: peer.id, targetBuild }).unwrap();
      toast.success(
        `Queued update for ${formatPeerLabel(peer)} to build-${targetBuild}. It starts on the next heartbeat.`,
      );
      setPendingUpdate(null);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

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
  const requestBusy =
    approveState.isLoading || denyState.isLoading || deleteState.isLoading;

  const query = search.trim().toLowerCase();
  const filteredPeers = peers
    .filter((peer) => {
      if (statusFilter !== "all" && peer.state !== statusFilter) return false;
      return matchesSearch(peer, query);
    })
    .sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case "cpu":
          cmp = (b.identity?.cpus ?? 0) - (a.identity?.cpus ?? 0);
          break;
        case "memory":
          cmp = (b.identity?.memory_mb ?? 0) - (a.identity?.memory_mb ?? 0);
          break;
        case "disk":
          cmp = (b.identity?.disk_total_mb ?? 0) - (a.identity?.disk_total_mb ?? 0);
          break;
        case "name":
          cmp = formatPeerLabel(a).localeCompare(formatPeerLabel(b));
          break;
        default:
          cmp = (STATUS_RANK[a.state] ?? 9) - (STATUS_RANK[b.state] ?? 9);
      }
      if (cmp !== 0) return cmp;
      return a.id.localeCompare(b.id);
    });

  const filterOptions: {
    key: StatusFilter;
    label: string;
    count: number;
  }[] = [
    { key: "all", label: "All", count: peers.length },
    { key: "connected", label: "Connected", count: counts.connected ?? 0 },
    { key: "degraded", label: "Degraded", count: counts.degraded ?? 0 },
    { key: "offline", label: "Offline", count: counts.offline ?? 0 },
    ...(counts.never
      ? [{ key: "never" as const, label: "Waiting", count: counts.never }]
      : []),
  ];

  return (
    <section aria-labelledby="peers-heading" className="space-y-4">
      {requests.length > 0 ? (
        <Card className="divide-y divide-border/60 border-warning/40 p-0">
          <div className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <ShieldQuestion
                className="size-4 shrink-0 text-warning"
                aria-hidden
              />
              <h2 className="text-sm font-medium text-foreground">
                Pairing requests
              </h2>
              <Badge variant="warning" className="tabular-nums">
                {requests.length}
              </Badge>
            </div>
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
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

      <Card className="divide-y divide-border/60 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2
              id="peers-heading"
              className="text-sm font-medium text-foreground"
            >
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
            {/* Visualization summary — intentionally preserved */}
            <div className="grid items-center gap-x-6 gap-y-4 px-4 py-4 sm:px-5 lg:grid-cols-[17.5rem_minmax(0,1fr)]">
              <div
                role="img"
                aria-label={`${counts.connected ?? 0} of ${peers.length} peers connected`}
                className="mx-auto w-full max-w-[17.5rem]"
              >
                <PeerFlowScene
                  peers={peers}
                  connected={counts.connected ?? 0}
                />
              </div>
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
                  <div className="flex items-baseline gap-2">
                    <p className="text-3xl font-normal leading-none tabular-nums text-foreground">
                      {avail === null
                        ? "—"
                        : `${avail >= 99.95 ? 100 : avail.toFixed(1)}%`}
                    </p>
                    <p className="text-metadata text-muted-foreground">
                      available, {data.window_hours} h
                    </p>
                  </div>
                  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-metadata">
                    <li className="text-muted-foreground">
                      <span
                        className="font-medium tabular-nums"
                        style={{ color: "var(--success)" }}
                      >
                        {counts.connected ?? 0}
                      </span>{" "}
                      connected
                    </li>
                    <li className="text-muted-foreground">
                      <span
                        className="font-medium tabular-nums"
                        style={{ color: "var(--warning)" }}
                      >
                        {counts.degraded ?? 0}
                      </span>{" "}
                      degraded
                    </li>
                    <li className="text-muted-foreground">
                      <span
                        className="font-medium tabular-nums"
                        style={{ color: "var(--destructive)" }}
                      >
                        {counts.offline ?? 0}
                      </span>{" "}
                      offline
                    </li>
                    {counts.never ? (
                      <li className="text-muted-foreground">
                        <span className="font-medium tabular-nums">
                          {counts.never}
                        </span>{" "}
                        waiting
                      </li>
                    ) : null}
                  </ul>
                </div>

                {/* Combined compute, memory & storage offered by the fleet */}
                <FleetCapacityStrip peers={peers} />
              </div>
            </div>

            {/* Compact toolbar: search + status filter pills */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-muted/15 px-5 py-2.5">
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search peers, hosts, IPs…"
                  aria-label="Search peers"
                  className="h-7 bg-background pl-8 pr-7 text-[12px]"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label="Clear search"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="tablist"
                  aria-label="Filter peers by status"
                  className="flex flex-wrap items-center gap-1"
                >
                  {filterOptions.map((opt) => {
                    const active = statusFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStatusFilter(opt.key)}
                        className={cn(
                          "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium transition-colors",
                          active
                            ? "bg-foreground text-background"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <span>{opt.label}</span>
                        <span
                          className={cn(
                            "tabular-nums text-[10.5px]",
                            active
                              ? "text-background/75"
                              : "text-muted-foreground/80",
                          )}
                        >
                          {opt.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <Select
                  value={sortBy}
                  onValueChange={(v) => setSortBy(v as SortKey)}
                >
                  <SelectTrigger
                    className="h-7 w-[118px] bg-background text-[11.5px]"
                    aria-label="Sort peers"
                  >
                    <SelectValue placeholder="Sort" />
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="status">Sort: Status</SelectItem>
                    <SelectItem value="cpu">Sort: CPU</SelectItem>
                    <SelectItem value="memory">Sort: Memory</SelectItem>
                    <SelectItem value="disk">Sort: Storage</SelectItem>
                    <SelectItem value="name">Sort: Name</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Aligned column headers (wide desktop where all 6 columns breathe) */}
            <div
              className={cn(
                "hidden items-center gap-x-4 bg-muted/25 px-5 py-2 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground xl:grid",
                PEER_ROW_GRID,
              )}
            >
              <span>Peer</span>
              <span>Resources</span>
              <span>Status</span>
              <span>{data.window_hours}h history</span>
              <span>Last seen</span>
              <span className="text-right">Actions</span>
            </div>

            {/* Compact peer rows */}
            {filteredPeers.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  No matching peers
                </p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  Try clearing your search or switching the status filter.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 h-7 text-[11.5px]"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                  }}
                >
                  Reset filters
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {filteredPeers.map((peer) => (
                  <PeerRow
                    key={peer.id}
                    peer={peer}
                    windowStart={data.window_start}
                    binMinutes={data.bin_minutes}
                    onRequestUpdate={(p, targetBuild) =>
                      setPendingUpdate({ peer: p, targetBuild })
                    }
                    updating={updateState.isLoading}
                    onRemove={setPeerToRemove}
                    removing={deleteState.isLoading}
                  />
                ))}
              </ul>
            )}

            {/* Lean footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/15 px-5 py-2.5">
              <StripLegend />
              <span className="text-[11px] text-muted-foreground tabular-nums">
                Showing {filteredPeers.length} of {peers.length}{" "}
                {peers.length === 1 ? "peer" : "peers"}
              </span>
            </div>
          </>
        )}
      </Card>

      <AlertDialog
        open={pendingUpdate != null}
        onOpenChange={(open) => !open && setPendingUpdate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Update peer appliance?</AlertDialogTitle>
            <AlertDialogDescription>
              Queue{" "}
              <span className="font-mono text-foreground">
                {pendingUpdate ? formatPeerLabel(pendingUpdate.peer) : ""}
              </span>{" "}
              to update from{" "}
              <span className="font-mono">
                {pendingUpdate?.peer.identity?.installed_build
                  ? `build-${pendingUpdate.peer.identity.installed_build}`
                  : "current build"}
              </span>{" "}
              to{" "}
              <span className="font-mono font-medium text-foreground">
                build-{pendingUpdate?.targetBuild}
              </span>
              . It will start on its next heartbeat and briefly reconnect while
              restarting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void onConfirmUpdate()}>
              Queue update
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={peerToRemove != null}
        onOpenChange={(open) => !open && setPeerToRemove(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove peer from gateway?</AlertDialogTitle>
            <AlertDialogDescription>
              Federated services for{" "}
              <span className="font-mono">{peerToRemove}</span> disappear from
              this gateway until the peer registers again.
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
