"use client";

import { modelCost, modelLimits, modelQuota } from "@/components/exposure/model-meta";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { CatalogModel, CatalogProvider } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Loader2, Search, X } from "lucide-react";
import * as React from "react";

export type ModelCatalog = {
  routes: { name: string }[];
  providers: CatalogProvider[];
};

type Item =
  | { kind: "header"; key: string; title: string; sub?: string; ids: string[]; tone: string; route?: boolean }
  | { kind: "model"; key: string; id: string; name: string; note?: string; tone: string; model?: CatalogModel };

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
 * Selection is by model id (that is what the gateway matches), so a model served by
 * several providers ticks everywhere at once.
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

  const items = React.useMemo(() => {
    const hit = (id: string, name: string) =>
      !q || id.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    const out: Item[] = [];

    const routes = catalog.routes.filter((r) => hit(r.name, r.name));
    if (routes.length) {
      out.push({
        kind: "header",
        key: "h:routes",
        title: "Routes",
        sub: "allows all of a route's targets",
        ids: routes.map((r) => r.name),
        tone: ROUTE_TONE,
        route: true,
      });
      for (const r of routes)
        out.push({ kind: "model", key: `r:${r.name}`, id: r.name, name: r.name, tone: ROUTE_TONE });
    }

    const known = new Set(catalog.routes.map((r) => r.name));
    for (const p of catalog.providers) {
      for (const m of p.models) known.add(m.id);
      const models = p.models.filter((m) => hit(m.id, m.name));
      // A provider whose list failed still gets a header, so the reason is visible.
      if (!models.length && !(p.error && !q)) continue;
      const tone = p.error ? ORPHAN_TONE : PROVIDER_TONE;
      out.push({
        kind: "header",
        key: `h:${p.account_id}`,
        title: p.label,
        sub: p.error ?? p.provider ?? p.host,
        ids: models.map((m) => m.id),
        tone,
      });
      for (const m of models)
        out.push({
          kind: "model",
          key: `${p.account_id}:${m.id}`,
          id: m.id,
          name: m.name,
          note: m.name !== m.id ? m.id : undefined,
          tone,
          model: m,
        });
    }

    const orphans = value.filter((id) => !known.has(id) && hit(id, id));
    if (orphans.length) {
      out.push({
        kind: "header",
        key: "h:orphans",
        title: catalog.providers.some((p) => p.error)
          ? "Not in any loaded model list"
          : "Not offered by any provider",
        ids: orphans,
        tone: ORPHAN_TONE,
      });
      for (const id of orphans)
        out.push({ kind: "model", key: `o:${id}`, id, name: id, tone: ORPHAN_TONE });
    }
    return out;
  }, [catalog, q, value]);

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(value);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange([...next]);
  };

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i].kind === "header" ? HEADER_H : ROW_H),
    overscan: 12,
    getItemKey: (i) => items[i].key,
  });

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="space-y-2 border-b border-border/60 px-6 py-3">
        <div className="relative">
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
            {q ? "No models match your search." : "No models available."}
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
                    <GroupHeader item={it} selected={selected} toggle={toggle} />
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
                        style={selected.has(it.id) ? { background: tint(it.tone, 10) } : undefined}
                      >
                        <Checkbox
                          className="size-4"
                          checked={selected.has(it.id)}
                          onCheckedChange={(c) => toggle([it.id], c === true)}
                          aria-label={it.id}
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
  selected,
  toggle,
}: {
  item: Extract<Item, { kind: "header" }>;
  selected: Set<string>;
  toggle: (ids: string[], on: boolean) => void;
}) {
  const n = item.ids.filter((id) => selected.has(id)).length;
  const initials = item.route ? "R" : item.title.slice(0, 2);
  return (
    <label
      className="flex h-full cursor-pointer items-center gap-2.5 border-l-[3px] px-5 text-[11px] text-muted-foreground"
      style={{ borderColor: item.tone, background: tint(item.tone, 9) }}
    >
      <Checkbox
        className="size-4"
        disabled={item.ids.length === 0}
        checked={n === 0 ? false : n === item.ids.length ? true : "indeterminate"}
        onCheckedChange={(c) => toggle(item.ids, c === true)}
        aria-label={`Select all in ${item.title}`}
      />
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
      <span className="text-[12px] font-semibold text-foreground">{item.title}</span>
      {item.sub && <span className="truncate font-mono text-[10px]">{item.sub}</span>}
      <span
        className="ml-auto rounded-full px-1.5 py-px tabular-nums"
        style={{ background: tint(item.tone, 16), color: "var(--foreground)" }}
      >
        {n > 0 ? `${n} / ` : ""}
        {item.ids.length}
      </span>
    </label>
  );
}
