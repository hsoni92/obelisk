import { formatPeerLabel } from "@/lib/peer-label";

/** Label for a federated row when the API returns peer_id and optional peer_name. */
export function federatedPeerLabel(peer?: {
  peer_id?: string;
  peer_name?: string;
  machine_id?: string;
}): string {
  if (!peer?.peer_id) return "";
  return formatPeerLabel({
    id: peer.peer_id,
    machine_id: peer.machine_id,
    machine_name: peer.peer_name,
  });
}