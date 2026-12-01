import type { ServiceInstance } from "@/lib/types";

const RELATIONAL = new Set(["postgres", "mysql", "mongodb"]);

export function isRelationalInstanceType(type: string): boolean {
  return RELATIONAL.has(type);
}

/** Bootstrap + additional logical databases configured on the instance. */
export function relationalDatabaseNames(inst: {
  type: string;
  credentials?: { database?: string };
  databases?: string[];
}): string[] {
  if (!isRelationalInstanceType(inst.type)) {
    return [];
  }
  const bootstrap = (
    inst.credentials?.database?.trim() || "default"
  ).toLowerCase();
  const seen = new Set<string>([bootstrap]);
  const out = [bootstrap];
  for (const d of inst.databases ?? []) {
    const n = d.trim().toLowerCase();
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

export function relationalDatabaseNamesFromStatus(
  statusInstances: ServiceInstance[] | undefined,
  ref: string,
): string[] {
  const [type, id] = ref.split("/", 2);
  if (!type || !id) return [];
  const inst = statusInstances?.find((i) => i.type === type && i.id === id);
  if (!inst) return [];
  return relationalDatabaseNames(inst);
}