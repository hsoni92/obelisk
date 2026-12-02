import type { InstanceInUseProject, ServiceInstance } from "@/lib/types";

export function instanceStateKey(inst: { type: string; id: string }) {
  return `${inst.type}/${inst.id}`;
}

export function inUseProjects(inst: ServiceInstance): InstanceInUseProject[] {
  return inst.in_use_projects ?? [];
}

export function isProjectLocked(inst: ServiceInstance) {
  return inst.project_locked ?? inUseProjects(inst).length > 0;
}

export function isManuallyLocked(inst: ServiceInstance) {
  return Boolean(inst.locked);
}

export type TerminateBlockReason = "projects" | "locked";

export function terminateBlockReason(
  inst: ServiceInstance,
): TerminateBlockReason | null {
  if (isProjectLocked(inst)) return "projects";
  if (isManuallyLocked(inst)) return "locked";
  return null;
}

export function canTerminate(inst: ServiceInstance) {
  return terminateBlockReason(inst) === null;
}

/** Counts for bulk Lock / Unlock in the services Actions menu. */
export function bulkLockActionCounts(
  rows: { rowKey: string; instance: ServiceInstance }[],
  selected: Set<string>,
): { lock: number; unlock: number } {
  let lock = 0;
  let unlock = 0;
  for (const row of rows) {
    if (!selected.has(row.rowKey)) continue;
    if (row.instance.origin === "federated") continue;
    if (isManuallyLocked(row.instance)) unlock += 1;
    else lock += 1;
  }
  return { lock, unlock };
}

export type TerminateBlockedRow = {
  rowKey: string;
  label: string;
  stateKey: string;
  reason: TerminateBlockReason;
  projects?: InstanceInUseProject[];
};

export function categorizeTerminateSelection(
  rows: {
    rowKey: string;
    instance: ServiceInstance;
  }[],
): {
  allowed: typeof rows;
  blocked: TerminateBlockedRow[];
} {
  const allowed: typeof rows = [];
  const blocked: TerminateBlockedRow[] = [];
  for (const row of rows) {
    const reason = terminateBlockReason(row.instance);
    if (!reason) {
      allowed.push(row);
      continue;
    }
    blocked.push({
      rowKey: row.rowKey,
      label: row.instance.display_name || row.instance.id,
      stateKey: instanceStateKey(row.instance),
      reason,
      projects: reason === "projects" ? inUseProjects(row.instance) : undefined,
    });
  }
  return { allowed, blocked };
}