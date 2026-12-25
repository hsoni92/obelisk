import type { CatalogProvider } from "@/lib/types";

/** A picker row: a route or plain id, or one provider's copy of a model. */
export type ModelRef = { id: string; alias?: string };

/**
 * Allowlist rules for models several providers serve: "alias/model" allows one provider's copy,
 * a plain "model" allows any of them.
 */
export function modelSelection(providers: CatalogProvider[], routes: string[] = []) {
  // A route owns its plain name: a model sharing it is only reachable as "alias/model".
  const routeNames = new Set(routes);
  const servedBy = new Map<string, Set<string>>();
  for (const p of providers)
    for (const m of p.models)
      servedBy.set(m.id, (servedBy.get(m.id) ?? new Set()).add(p.alias));
  // An unread list may hold the same model, so don't widen a tick to "any provider".
  const incomplete = providers.some((p) => p.failed);

  /** What ticking a row stores. */
  const entry = ({ id, alias }: ModelRef) =>
    alias && (incomplete || routeNames.has(id) || (servedBy.get(id)?.size ?? 0) > 1)
      ? `${alias}/${id}`
      : id;

  const isOn = (selected: Set<string>, { id, alias }: ModelRef) =>
    alias
      ? selected.has(`${alias}/${id}`) || (!routeNames.has(id) && selected.has(id))
      : selected.has(id);

  function toggle(value: string[], refs: ModelRef[], on: boolean): string[] {
    const next = new Set(value);
    for (const ref of refs) {
      if (on) {
        if (!isOn(next, ref)) next.add(entry(ref));
        continue;
      }
      if (ref.alias) {
        next.delete(`${ref.alias}/${ref.id}`);
        if (routeNames.has(ref.id)) continue;
      }
      if (next.delete(ref.id) && ref.alias) {
        // "Any provider" minus this one leaves the others, by name.
        for (const other of servedBy.get(ref.id) ?? [])
          if (other !== ref.alias) next.add(`${other}/${ref.id}`);
      }
    }
    return [...next];
  }

  /** Every entry the loaded lists can account for. */
  const known = new Set<string>();
  for (const [id, aliases] of servedBy) {
    known.add(id);
    for (const alias of aliases) known.add(`${alias}/${id}`);
  }

  return { entry, isOn, toggle, known };
}
