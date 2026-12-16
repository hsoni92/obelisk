"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  ChevronDown,
  Database,
  Globe,
  Layers,
  ListChecks,
  Search,
  ScrollText,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

export type PickerItem = {
  ref: string;
  label: string;
  /** Service type, or "gateway" for exposure gateways. */
  type: string;
  enabled: boolean;
  /** Shown under the label, e.g. a warning about an unconfigured gateway. */
  note?: { tone: "muted" | "warn"; text: string };
};

/** What can be narrowed on a member: logical databases or log tenants. */
export type PickerScope = {
  noun: string;
  icon: "database" | "logs";
  options: string[];
  selected: Set<string>;
};

type Props = {
  items: PickerItem[];
  selected: Set<string>;
  onSetMany: (refs: string[], on: boolean) => void;
  scopeFor: (ref: string) => PickerScope | null;
  onScopeToggle: (ref: string, value: string, on: boolean) => void;
  onScopeAll: (ref: string, on: boolean) => void;
};

const GATEWAY = "gateway";

function groupLabel(type: string) {
  return type === GATEWAY ? "Exposure gateways" : type;
}

export function MemberPicker({
  items,
  selected,
  onSetMany,
  scopeFor,
  onScopeToggle,
  onScopeAll,
}: Props) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [openScope, setOpenScope] = useState<string | null>(null);

  const types = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.type, (m.get(i.type) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => {
      if (a[0] === GATEWAY) return 1;
      if (b[0] === GATEWAY) return -1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });
  }, [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (typeFilter && i.type !== typeFilter) return false;
      if (selectedOnly && !selected.has(i.ref)) return false;
      if (!q) return true;
      return (
        i.label.toLowerCase().includes(q) ||
        i.ref.toLowerCase().includes(q) ||
        i.type.toLowerCase().includes(q)
      );
    });
  }, [items, query, typeFilter, selectedOnly, selected]);

  const groups = useMemo(() => {
    const m = new Map<string, PickerItem[]>();
    for (const i of visible) {
      const arr = m.get(i.type) ?? [];
      arr.push(i);
      m.set(i.type, arr);
    }
    return [...m.entries()].sort((a, b) => {
      if (a[0] === GATEWAY) return 1;
      if (b[0] === GATEWAY) return -1;
      return a[0].localeCompare(b[0]);
    });
  }, [visible]);

  const chosen = useMemo(
    () => items.filter((i) => selected.has(i.ref)),
    [items, selected],
  );
  const visibleUnselected = visible.filter((i) => !selected.has(i.ref));

  return (
    <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:grid-rows-[minmax(0,1fr)]">
      {/* Available */}
      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
        <div className="space-y-3 border-b border-border/70 bg-muted/40 p-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${items.length} services and gateways`}
              aria-label="Search services"
              className="field w-full pl-9"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterChip active={!typeFilter} onClick={() => setTypeFilter(null)}>
              All <span className="opacity-60">{items.length}</span>
            </FilterChip>
            {types.map(([t, n]) => (
              <FilterChip
                key={t}
                active={typeFilter === t}
                onClick={() => setTypeFilter(typeFilter === t ? null : t)}
              >
                {groupLabel(t)} <span className="opacity-60">{n}</span>
              </FilterChip>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">
          <span>
            {visible.length} shown
            {visible.length !== items.length ? ` of ${items.length}` : ""}
          </span>
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-[var(--secondary)]"
                checked={selectedOnly}
                onChange={(e) => setSelectedOnly(e.target.checked)}
              />
              Selected only
            </label>
            <button
              type="button"
              disabled={visibleUnselected.length === 0}
              onClick={() => onSetMany(visibleUnselected.map((i) => i.ref), true)}
              className="font-medium text-secondary hover:underline disabled:pointer-events-none disabled:opacity-40"
            >
              Select {query || typeFilter ? "shown" : "all"}
            </button>
          </div>
        </div>

        <div className="max-h-[18rem] min-h-[12rem] flex-1 overflow-y-auto lg:max-h-none lg:min-h-0">
          {items.length === 0 ? (
            <EmptyHint text="No services yet. Create them under Services." />
          ) : groups.length === 0 ? (
            <EmptyHint text="Nothing matches your filters." />
          ) : (
            groups.map(([type, list]) => {
              const refs = list.map((i) => i.ref);
              const allOn = refs.every((r) => selected.has(r));
              return (
                <div key={type}>
                  <div className="sticky top-0 z-[1] flex items-center justify-between border-b border-border/50 bg-card/95 px-3 py-1.5 backdrop-blur">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {type === GATEWAY ? (
                        <Globe className="size-3" aria-hidden />
                      ) : (
                        <Layers className="size-3" aria-hidden />
                      )}
                      {groupLabel(type)}
                      <span className="font-normal">{list.length}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onSetMany(refs, !allOn)}
                      className="text-[11px] font-medium text-secondary hover:underline"
                    >
                      {allOn ? "Clear" : "Select all"}
                    </button>
                  </div>
                  <ul>
                    {list.map((i) => {
                      const on = selected.has(i.ref);
                      return (
                        <li key={i.ref}>
                          <label
                            className={cn(
                              "flex cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/50",
                              on && "bg-secondary/[0.07]",
                            )}
                          >
                            <Checkbox
                              checked={on}
                              onCheckedChange={(v) => onSetMany([i.ref], !!v)}
                            />
                            <span className="min-w-0 flex-1">
                              <span
                                className={cn(
                                  "block truncate text-sm",
                                  !i.enabled && "text-muted-foreground",
                                )}
                              >
                                {i.label}
                              </span>
                              <span className="block truncate font-mono text-[11px] text-muted-foreground">
                                {i.ref}
                              </span>
                              {i.note ? (
                                <span
                                  className={cn(
                                    "block text-[11px]",
                                    i.note.tone === "warn"
                                      ? "text-amber-700 dark:text-amber-400"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {i.note.text}
                                </span>
                              ) : null}
                            </span>
                            {!i.enabled ? (
                              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                                disabled
                              </span>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Selected */}
      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-secondary/25 bg-secondary/[0.04]">
        <div className="flex items-center justify-between border-b border-secondary/15 px-3 py-3">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <ListChecks className="size-4 text-secondary" aria-hidden />
            In this project
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium tabular-nums text-secondary-foreground">
              {chosen.length}
            </span>
          </span>
          {chosen.length > 0 ? (
            <button
              type="button"
              onClick={() => onSetMany(chosen.map((i) => i.ref), false)}
              className="text-xs text-muted-foreground hover:text-destructive"
            >
              Clear all
            </button>
          ) : null}
        </div>
        <div className="max-h-[18rem] min-h-[12rem] flex-1 overflow-y-auto lg:max-h-none lg:min-h-0">
          {chosen.length === 0 ? (
            <EmptyHint text="Pick services from the list. Their database and tenant scope is set here." />
          ) : (
            <ul className="divide-y divide-secondary/10">
              {chosen.map((i) => {
                const scope = scopeFor(i.ref);
                const expanded = openScope === i.ref;
                const ScopeIcon = scope?.icon === "logs" ? ScrollText : Database;
                return (
                  <li key={i.ref} className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {i.label}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {groupLabel(i.type)}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${i.label}`}
                        onClick={() => onSetMany([i.ref], false)}
                        className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </div>
                    {scope ? (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => setOpenScope(expanded ? null : i.ref)}
                          aria-expanded={expanded}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs ring-1 ring-inset transition-colors hover:bg-secondary/10",
                            scope.selected.size === 0
                              ? "bg-destructive/5 text-destructive ring-destructive/30"
                              : "bg-card text-foreground/80 ring-border",
                          )}
                        >
                          <ScopeIcon className="size-3.5 text-secondary" aria-hidden />
                          <span className="flex-1">
                            {scope.selected.size === 0
                              ? `Choose at least one`
                              : `${scope.selected.size} of ${scope.options.length} ${scope.noun}`}
                          </span>
                          <ChevronDown
                            className={cn(
                              "size-3.5 text-muted-foreground transition-transform",
                              expanded && "rotate-180",
                            )}
                            aria-hidden
                          />
                        </button>
                        {expanded ? (
                          <div className="mt-2 space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground">
                                Discovery exposes only the checked {scope.noun}
                              </span>
                              <span className="flex gap-2 text-secondary">
                                <button
                                  type="button"
                                  className="hover:underline"
                                  onClick={() => onScopeAll(i.ref, true)}
                                >
                                  All
                                </button>
                                <button
                                  type="button"
                                  className="hover:underline"
                                  onClick={() => onScopeAll(i.ref, false)}
                                >
                                  None
                                </button>
                              </span>
                            </div>
                            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                              {scope.options.map((o) => {
                                const on = scope.selected.has(o);
                                return (
                                  <button
                                    key={o}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => onScopeToggle(i.ref, o, !on)}
                                    className={cn(
                                      "rounded-md px-2 py-0.5 font-mono text-[11px] ring-1 ring-inset transition-colors",
                                      on
                                        ? "bg-secondary text-secondary-foreground ring-secondary"
                                        : "bg-card text-muted-foreground ring-border hover:text-foreground",
                                    )}
                                  >
                                    {o}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors",
        active
          ? "bg-secondary text-secondary-foreground ring-secondary"
          : "bg-card text-muted-foreground ring-border hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="grid h-full min-h-[10rem] place-items-center px-6 py-8 text-center text-xs text-muted-foreground">
      {text}
    </div>
  );
}
