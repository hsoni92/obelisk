import type { ServiceInstance } from "@/lib/types";

export function isVictoriaLogsInstanceType(type: string): boolean {
  return type === "victorialogs";
}

/** Bootstrap + additional log tenants configured on the instance. */
export function victoriaLogsTenantNames(inst: {
  type: string;
  log_tenants?: { name: string }[];
}): string[] {
  if (!isVictoriaLogsInstanceType(inst.type)) {
    return [];
  }
  const out = ["default"];
  const seen = new Set<string>(["default"]);
  for (const t of inst.log_tenants ?? []) {
    const n = t.name.trim().toLowerCase();
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

export function victoriaLogsTenantNamesFromStatus(
  statusInstances: ServiceInstance[] | undefined,
  ref: string,
): string[] {
  const [type, id] = ref.split("/", 2);
  if (!type || !id) return [];
  const inst = statusInstances?.find((i) => i.type === type && i.id === id);
  if (!inst) return [];
  return victoriaLogsTenantNames(inst);
}