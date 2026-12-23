"use client";

import { modelCost, modelLimits, modelQuota } from "@/components/exposure/model-meta";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { modelSelection, type ModelRef } from "@/lib/model-selection";
import type { CatalogModel, CatalogProvider } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Loader2,
  Search,
  X,
} from "lucide-react";
import * as React from "react";

export type ModelCatalog = {
  routes: { name: string }[];
  providers: CatalogProvider[];
};

type View = "all" | "selected";

type Row = { key: string; ref: ModelRef; name: string; note?: string; model?: CatalogModel };

type Section = { key: string; title: string; sub?: string; tone: string; route?: boolean };

type Group = Section & { rows: Row[]; error?: boolean };

type Item =
  | (Section & { kind: "header"; open: boolean; refs: ModelRef[]; picked: number; total: number })
  | (Row & { kind: "model"; tone: string });

// Theme accents, so groups follow whichever theme is active.
const ROUTE_TONE = "var(--broadcast)";
const PROVIDER_TONE = "var(--link)";
const ORPHAN_TONE = "var(--warning)";

const tint = (tone: string, pct: number) =>
  `color-mix(in srgb, ${tone} ${pct}%, transparent)`;

const HEADER_H = 34;
const ROW_H = 44;

/**
 * Flat, virtualized allowlist: routes first, then one group per provider.
 * A model served by several providers is ticked per provider (see modelSelection).
 */
export function ModelAccessPicker({
  value,
  onChange,
  catalog,
  loading = false,
  error,
  className,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  catalog: ModelCatalog;
  loading?: boolean;
  error?: string;
  className?: string;
}) {
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  const selected = React.useMemo(() => new Set(value), [value]);
  const selection = React.useMemo(
    () => modelSelection(catalog.providers, catalog.routes.map((r) => r.name)),
    [catalog],
  );

  const [view, setView] = React.useState<View>("all");
  // What was ticked on entering "Selected": unticked rows stay put, so a misclick can be undone.
  const [pinned, setPinned] = React.useState<Set<string>>(() => new Set());
  // Kept per view, so "Selected" always opens expanded.
  const [collapsedIn, setCollapsedIn] = React.useState<Record<View, Set<string>>>(() => ({
    all: new Set(),
    selected: new Set(),
  }));
  const collapsed = collapsedIn[view];

  const groups = React.useMemo(() => {
    const out: Group[] = [];
    if (catalog.routes.length) {
      out.push({
        key: "h:routes",
        title: "Routes",
        sub: "allows all of a route's targets",
        tone: ROUTE_TONE,
        route: true,
        rows: catalog.routes.map((r) => ({
          key: `r:${r.name}`,
          ref: { id: r.name },
          name: r.name,
        })),
      });
    }

    const known = new Set([...selection.known, ...catalog.routes.map((r) => r.name)]);
    for (const p of catalog.providers) {
      out.push({
        key: `h:${p.account_id}`,
        title: p.label,
        sub: p.error ?? p.provider ?? p.host,
        tone: p.error ? ORPHAN_TONE : PROVIDER_TONE,
        error: !!p.error,
        rows: p.models.map((m) => {
          const ref = { id: m.id, alias: p.alias };
          const entry = selection.entry(ref);
          const anyProvider =
            entry !== m.id && selection.isOn(new Set([m.id]), ref) && value.includes(m.id);
          return {
            key: `${p.account_id}:${m.id}`,
            ref,
            name: m.name,
            note: anyProvider
              ? `${m.id} · allowed on any provider`
              : entry !== m.id || m.name !== m.id
                ? entry
                : undefined,
            model: m,
          };
        }),
      });
    }

    const orphans = [...new Set(view === "selected" ? [...value, ...pinned] : value)].filter(
      (id) => !known.has(id),
    );
    if (orphans.length) {
      out.push({
        key: "h:orphans",
        title: catalog.providers.some((p) => p.error)
          ? "Not in any loaded model list"
          : "Not offered by any provider",
        tone: ORPHAN_TONE,
        rows: orphans.map((id) => ({ key: `o:${id}`, ref: { id }, name: id })),
      });
    }
    return out;
  }, [catalog, value, view, pinned, selection]);

  const items = React.useMemo(() => {
    const out: Item[] = [];
    for (const { rows, error: failed, ...group } of groups) {
      const shown = rows.filter(
        (r) =>
          (!q || r.ref.id.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) &&
          (view === "all" ||
            selection.isOn(selected, r.ref) ||
            selection.isOn(pinned, r.ref)),
      );
      // A provider whose list failed still gets a header, so the reason is visible.
      if (!shown.length && !(failed && !q && view === "all")) continue;
      // A search opens every section: a hidden match looks like no match.
      const open = !!q || !collapsed.has(group.key);
      out.push({
        ...group,
        kind: "header",
        open,
        refs: shown.map((r) => r.ref),
        picked: rows.filter((r) => selection.isOn(selected, r.ref)).length,
        total: rows.length,
      });
      if (open) for (const r of shown) out.push({ ...r, kind: "model", tone: group.tone });
    }
    return out;
  }, [groups, q, view, selected, pinned, collapsed, selection]);

  const toggle = (refs: ModelRef[], on: boolean) => onChange(selection.toggle(value, refs, on));
  const isOn = (ref: ModelRef) => selection.isOn(selected, ref);

  const headers = items.filter((i) => i.kind === "header");
  const allCollapsed = headers.length > 0 && headers.every((h) => !h.open);
  const setCollapsed = (next: Set<string>) =>
    setCollapsedIn((c) => ({ ...c, [view]: next }));
  const toggleSection = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
  };

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i].kind === "header" ? HEADER_H : ROW_H),
    overscan: 12,
    getItemKey: (i) => items[i].key,
  });

  const changeView = (next: string) => {
    // Radix reports "" when the active item is clicked again.
    if (next !== "all" && next !== "selected") return;
    if (next === "selected") {
      setPinned(new Set(value));
      setCollapsedIn((c) => ({ ...c, selected: new Set() }));
    }
    setView(next);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  const CollapseIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp;
  const collapseLabel = allCollapsed ? "Expand all sections" : "Collapse all sections";

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="space-y-2 border-b border-border/60 px-6 py-3">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models…"
              aria-label="Search models"
              className="h-9 pl-9 pr-8 text-[13px]"
              autoFocus
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <ToggleGroup
            type="single"
            value={view}
            onValueChange={changeView}
            aria-label="Show models"
            className="flex shrink-0 gap-0.5 rounded-full bg-muted p-0.5"
          >
            <ToggleGroupItem value="all" className="px-3 py-1 text-[12px]">
              All
            </ToggleGroupItem>
            <ToggleGroupItem value="selected" className="px-3 py-1 text-[12px]">
              Selected
              {value.length > 0 && (
                <span className="ml-1.5 font-semibold tabular-nums">{value.length}</span>
              )}
            </ToggleGroupItem>
          </ToggleGroup>
          <Button
            type="button"
            variant="icon"
            size="sm"
            className="size-8 shrink-0 p-0"
            aria-label={collapseLabel}
            title={collapseLabel}
            disabled={!!q || headers.length === 0}
            onClick={() =>
              setCollapsed(allCollapsed ? new Set() : new Set(headers.map((h) => h.key)))
            }
          >
            <CollapseIcon className="size-4" aria-hidden />
          </Button>
        </div>
        <p className="text-[10px] text-muted-foreground">
          Prices are USD per 1M tokens, input / output, as each provider reports them.
        </p>
        <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {value.length === 0 ? (
            <span>All models allowed. Tick models to restrict this key.</span>
          ) : (
            <>
              <span>
                <b className="tabular-nums text-foreground">{value.length}</b> allowed.
                Everything else is rejected.
              </span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="ml-auto font-medium text-link hover:underline"
              >
                Allow all
              </button>
            </>
          )}
        </p>
      </div>

      {error && (
        <p role="alert" className="px-6 pt-2 text-[12px] text-destructive">
          Couldn&apos;t load the model list: {error}
        </p>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {loading && items.length === 0 ? (
          <p className="flex items-center justify-center gap-2 py-10 text-[12px] text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading models…
          </p>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-[12px] text-muted-foreground">
            {q ? "No models match your search." : view === "selected"
              ? "Nothing selected, so every model is allowed."
              : "No models available."}
          </p>
        ) : (
          <ul className="relative" style={{ height: virt.getTotalSize() }}>
            {virt.getVirtualItems().map((v) => {
              const it = items[v.index];
              return (
                <li
                  key={v.key}
                  className="absolute left-0 top-0 w-full"
                  style={{ height: v.size, transform: `translateY(${v.start}px)` }}
                >
                  {it.kind === "header" ? (
                    <GroupHeader
                      item={it}
                      toggle={toggle}
                      isOn={isOn}
                      onCollapse={() => toggleSection(it.key)}
                      locked={!!q}
                    />
                  ) : (
                    <div className="relative h-full pl-6 pr-3">
                      {/* Guide rail tying the row to its group header. */}
                      <span
                        aria-hidden
                        className="absolute bottom-0 left-[1.6rem] top-0 w-0.5 rounded-full"
                        style={{ background: tint(it.tone, it.tone === ROUTE_TONE ? 80 : 45) }}
                      />
                      <label
                        className="ml-6 flex h-full cursor-pointer items-center gap-3 rounded-lg px-3 transition-colors hover:bg-muted/50"
                        style={isOn(it.ref) ? { background: tint(it.tone, 10) } : undefined}
                      >
                        <Checkbox
                          className="size-4"
                          checked={isOn(it.ref)}
                          onCheckedChange={(c) => toggle([it.ref], c === true)}
                          aria-label={it.ref.alias ? `${it.ref.id} from ${it.ref.alias}` : it.ref.id}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] leading-4">{it.name}</span>
                          {it.note && (
                            <span className="block truncate font-mono text-[10px] text-muted-foreground">
                              {it.note}
                            </span>
                          )}
                        </span>
                        {it.model && <ModelFacts model={it.model} />}
                      </label>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Right-hand column of a model row: cost or tier on top, limits below. */
function ModelFacts({ model }: { model: CatalogModel }) {
  const cost = modelCost(model);
  const limits = modelLimits(model);
  return (
    <span
      className="max-w-[45%] shrink-0 text-right text-[10px] leading-4 tabular-nums text-muted-foreground"
      title={modelQuota(model)}
    >
      {cost && (
        <span className={cn("block truncate font-medium", model.free ? "text-success" : "text-foreground")}>
          {cost}
        </span>
      )}
      {limits && <span className="block truncate">{limits}</span>}
    </span>
  );
}

function GroupHeader({
  item,
  isOn,
  toggle,
  onCollapse,
  locked,
}: {
  item: Extract<Item, { kind: "header" }>;
  isOn: (ref: ModelRef) => boolean;
  toggle: (refs: ModelRef[], on: boolean) => void;
  onCollapse: () => void;
  /** A search holds every section open. */
  locked: boolean;
}) {
  const n = item.refs.filter(isOn).length;
  const initials = item.route ? "R" : item.title.slice(0, 2);
  return (
    <div
      className="flex h-full items-center gap-2.5 border-l-[3px] pl-5 pr-3 text-[11px] text-muted-foreground"
      style={{ borderColor: item.tone, background: tint(item.tone, 9) }}
    >
      <Checkbox
        className="size-4"
        disabled={item.refs.length === 0}
        checked={n === 0 ? false : n === item.refs.length ? true : "indeterminate"}
        onCheckedChange={(c) => toggle(item.refs, c === true)}
        aria-label={`Select all in ${item.title}`}
      />
      <button
        type="button"
        onClick={onCollapse}
        disabled={locked || item.total === 0}
        aria-expanded={item.open}
        className="group flex h-full min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring enabled:cursor-pointer"
      >
        <span
          aria-hidden
          className="flex size-5 shrink-0 items-center justify-center rounded-md text-[9px] font-bold uppercase"
          style={
            item.route
              ? { background: item.tone, color: "var(--broadcast-foreground)" }
              : { background: tint(item.tone, 18), color: item.tone }
          }
        >
          {initials}
        </span>
        <span className="shrink-0 text-[12px] font-semibold text-foreground">{item.title}</span>
        {item.sub && <span className="truncate font-mono text-[10px]">{item.sub}</span>}
        <span
          className={cn(
            "ml-auto shrink-0 rounded-full px-2 py-px tabular-nums text-foreground",
            item.picked > 0 && "font-semibold",
          )}
          style={{ background: tint(item.tone, item.picked > 0 ? 34 : 14) }}
        >
          {item.picked > 0 ? `${item.picked} of ${item.total} selected` : item.total}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform duration-200 group-hover:text-foreground group-disabled:opacity-30",
            !item.open && "-rotate-90",
          )}
        />
      </button>
    </div>
  );
}
