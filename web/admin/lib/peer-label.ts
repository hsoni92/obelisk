/**
 * Consistent display label for any peer or machine across the Admin UI:
 * machine_name || machine_id || id
 */
export function formatPeerLabel(peer: {
  id?: string;
  machine_id?: string;
  machine_name?: string;
  identity?: { machine_name?: string; hostname?: string } | null;
}): string {
  const name =
    peer.machine_name?.trim() || peer.identity?.machine_name?.trim() || "";
  if (name) return name;
  const machineId = peer.machine_id?.trim() || "";
  if (machineId) return machineId;
  return peer.id?.trim() || "Unknown machine";
}

export function shortMachineId(id?: string): string {
  const v = (id ?? "").trim();
  if (v.length <= 10) return v;
  return v.slice(0, 8);
}
