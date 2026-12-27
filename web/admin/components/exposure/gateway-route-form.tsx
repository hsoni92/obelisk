"use client";

import { modelCost, modelLimits } from "@/components/exposure/model-meta";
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
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CAPABILITIES } from "@/lib/capabilities";
import { rtkErrorMessage, useGetProviderModelsQuery, useSaveLLMRouteMutation } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { CatalogModel, LLMRoute, LLMRouteTarget, LLMRouteTier, OpenRouterAccountView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CornerDownRight,
  Eye,
  Gauge,
  Layers,
  ListOrdered,
  Repeat,
  ShieldAlert,
  Sparkles,
  Waypoints,
  Wrench,
  Zap,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import * as React from "react";

const MAX_TIERS = 5;
const MAX_TARGETS = 16;
const ROW_H = 52;

const STRATEGY_LABEL: Record<LLMRouteTier["strategy"], string> = {
  round_robin: "Round robin",
  priority: "Priority order",
};

const STRATEGY_ICON = { round_robin: Repeat, priority: ListOrdered } as const;

type DraftTier = LLMRouteTier & { id: number };

const emptyTier = (): LLMRouteTier => ({ strategy: "round_robin", targets: [] });

/** Mirrors the server: look-alike route names collide. */
const nameKey = (name: string) => name.toLowerCase().replace(/[._:]/g, "-");

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

function isAccessExpansion(e: unknown): boolean {
  const data = (e as { data?: { error?: unknown } } | null)?.data;
  return data?.error === "access_expansion";
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/** Two-pane route editor: name and tier flow on the left, a searchable model browser on the right. */
export function RouteForm({
  route,
  accounts,
  takenNames,
  onClose,
}: {
  route: LLMRoute | null;
  accounts: OpenRouterAccountView[];
  takenNames: string[];
  onClose: () => void;
}) {
  // Tiers carry a client-side id so selection follows a tier when it is moved or removed.
  const nextId = React.useRef(route?.tiers.length ?? 1);
  const [name, setName] = React.useState(route?.name ?? "");
  const [capability, setCapability] = React.useState(route?.capability || "chat");
  const [tiers, setTiers] = React.useState<DraftTier[]>(() =>
    (route?.tiers ?? [emptyTier()]).map((t, id) => ({ ...t, id })),
  );
  const [activeId, setActiveId] = React.useState(0);
  const [confirmMessage, setConfirmMessage] = React.useState<string | null>(null);
  const [saveRoute, { isLoading: saving }] = useSaveLLMRouteMutation();

  const activeIdx = Math.max(0, tiers.findIndex((t) => t.id === activeId));
  const active = tiers[activeIdx];
  const labelOf = (id: string) => accounts.find((a) => a.id === id)?.label ?? "removed provider";

  const clash = route ? undefined : takenNames.find((n) => nameKey(n) === nameKey(name));
  const nameError = !name
    ? null
    : !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(name)
      ? "Use letters, digits, . _ : or - (no spaces or /)."
      : clash
        ? `Route “${clash}” already exists. Case and . _ : - don't make a name different.`
        : null;
  const total = tiers.reduce((n, t) => n + t.targets.length, 0);
  const emptyTiers = tiers.filter((t) => t.targets.length === 0).length;
  const complete = !!name && !nameError && emptyTiers === 0;

  const patchTier = (id: number, patch: Partial<LLMRouteTier>) =>
    setTiers((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  function addTier() {
    const id = nextId.current++;
    setTiers((l) => [...l, { ...emptyTier(), id }]);
    setActiveId(id);
  }

  async function save(confirm: boolean) {
    try {
      await saveRoute({
        route: {
          name,
          capability,
          tiers: tiers.map(({ strategy, targets }) => ({ strategy, targets })),
        },
        create: !route,
        confirm_access_expansion: confirm || undefined,
      }).unwrap();
      toast.success(`Route “${name}” saved`);
      onClose();
    } catch (e) {
      if (isAccessExpansion(e)) setConfirmMessage(rtkErrorMessage(e));
      else toast.error(rtkErrorMessage(e));
    }
  }

  const hint = !name
    ? "Name the route to continue"
    : nameError
      ? "Fix the route name"
      : emptyTiers > 0
        ? `${emptyTiers === 1 ? "A tier has" : `${emptyTiers} tiers have`} no models yet`
        : null;

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete) void save(false);
      }}
    >
      <DialogHeader className="border-b-0 bg-gradient-to-br from-primary/15 via-primary/5 to-transparent">
        <div className="flex items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Waypoints className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle>{route ? `Edit route · ${route.name}` : "Add route"}</DialogTitle>
            <DialogDescription>
              One model name for your clients, backed by tiers of models. Tiers are tried top to
              bottom; a rate-limited or failing model is skipped until it recovers.
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:overflow-hidden">
        {/* Left: name + tier flow */}
        <div className="min-h-0 space-y-4 border-border max-md:shrink-0 max-md:px-5 max-md:py-4 md:overflow-y-auto md:border-r md:px-6 md:py-5">
          <div>
            <label htmlFor="route-name" className="mb-1.5 flex items-center gap-2 text-[12px] font-medium">
              <StepDot n={1} /> Name your route
            </label>
            <Input
              id="route-name"
              placeholder="free-chat"
              autoComplete="off"
              autoFocus={!route}
              disabled={!!route}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 font-mono text-[13px]"
              aria-invalid={!!nameError}
            />
            {nameError ? (
              <p role="alert" className="mt-1 text-[11px] text-destructive">
                {nameError}
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Clients send this as the <span className="font-mono">model</span> field.
              </p>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[12px] font-medium">What should this route do?</p>
            <Select
              value={capability}
              disabled={!!route}
              onValueChange={(next) => {
                // Models picked for another capability can't serve this one.
                setCapability(next);
                setTiers((list) => list.map((t) => ({ ...t, targets: [] })));
              }}
            >
              <SelectTrigger aria-label="Capability" className="h-9 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CAPABILITIES.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Clients call{" "}
              <span className="font-mono">
                /ai/v1{CAPABILITIES.find((c) => c.id === capability)?.endpoint}
              </span>
              {capability === "embeddings" &&
                ". Use the same model on every target: other models' vectors aren't comparable."}
            </p>
          </div>

          <div>
            <div className="mb-2.5 flex items-center gap-2 text-[12px] font-medium">
              <StepDot n={2} /> Build the fallback chain
              <span className="ml-auto text-[11px] font-normal text-muted-foreground">
                {tiers.length}/{MAX_TIERS} tiers
              </span>
            </div>
            <ol className="relative space-y-0">
              {tiers.map((tier, i) => {
                const isActive = tier.id === active.id;
                return (
                  <li key={tier.id}>
                    {i > 0 && (
                      <div className="ml-[22px] flex items-center gap-1.5 border-l-2 border-dashed border-primary/30 py-2 pl-4 text-[11px] text-muted-foreground">
                        <CornerDownRight className="size-3 text-primary/70" aria-hidden />
                        if every model above fails
                      </div>
                    )}
                    <div
                      role="group"
                      aria-label={`Tier ${i + 1}`}
                      onClick={() => setActiveId(tier.id)}
                      className={cn(
                        "cursor-pointer space-y-2 rounded-xl p-3 ring-1 transition-shadow",
                        isActive
                          ? "bg-primary/[0.04] ring-2 ring-primary/60"
                          : "ring-border/70 hover:ring-border",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setActiveId(tier.id)}
                          className="flex min-w-0 items-center gap-2 text-left"
                          aria-label={`Select tier ${i + 1}`}
                        >
                          <span
                            className={cn(
                              "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                              isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                            )}
                          >
                            {i === 0 ? <Zap className="size-3" /> : i + 1}
                          </span>
                          <span className="truncate text-[13px] font-medium">
                            {i === 0 ? "Primary" : `Fallback ${i}`}
                          </span>
                          <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
                            {tier.targets.length}
                          </span>
                        </button>
                        <div className="ml-auto flex items-center gap-1">
                          <StrategyIcon strategy={tier.strategy} />
                          <Select
                            value={tier.strategy}
                            onValueChange={(v) =>
                              patchTier(tier.id, { strategy: v as LLMRouteTier["strategy"] })
                            }
                          >
                            <SelectTrigger
                              aria-label={`Tier ${i + 1} selection`}
                              className="h-7 w-32 px-2 text-[11px] sm:w-36"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(STRATEGY_LABEL).map(([value, label]) => (
                                <SelectItem key={value} value={value}>
                                  {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <IconButton
                            label={`Move tier ${i + 1} up`}
                            disabled={i === 0}
                            onClick={() => setTiers((l) => move(l, i, i - 1))}
                          >
                            <ArrowUp className="size-3.5" />
                          </IconButton>
                          <IconButton
                            label={`Move tier ${i + 1} down`}
                            disabled={i === tiers.length - 1}
                            onClick={() => setTiers((l) => move(l, i, i + 1))}
                          >
                            <ArrowDown className="size-3.5" />
                          </IconButton>
                          <IconButton
                            label={`Remove tier ${i + 1}`}
                            disabled={tiers.length === 1}
                            onClick={() => setTiers((l) => l.filter((_, j) => j !== i))}
                          >
                            <X className="size-3.5" />
                          </IconButton>
                        </div>
                      </div>

                      {tier.targets.length === 0 ? (
                        <p className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/30 px-3 py-3 text-center text-[11px] text-muted-foreground">
                          <Layers className="size-3.5 text-primary/60" aria-hidden />
                          {isActive
                            ? (
                              <>
                                Pick models from the list
                                <span className="hidden md:inline"> on the right</span>
                                <span className="md:hidden"> below</span>.
                              </>
                            )
                            : "No models yet. Select this tier to add some."}
                        </p>
                      ) : (
                        <ul className="ml-2.5 space-y-1 border-l-2 border-primary/25 pl-3" onClick={(e) => e.stopPropagation()}>
                          {tier.targets.map((t, k) => (
                            <li
                              key={`${t.account_id}/${t.model}`}
                              className="flex items-center gap-1 rounded-md bg-muted/50 py-1 pl-2 pr-1 transition-colors hover:bg-muted"
                            >
                              {tier.strategy === "priority" && (
                                <span className="w-4 shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                  {k + 1}.
                                </span>
                              )}
                              <span
                                className="min-w-0 flex-1 truncate font-mono text-[11px]"
                                title={t.model}
                              >
                                <span className="text-muted-foreground">{labelOf(t.account_id)} · </span>
                                {t.model}
                              </span>
                              {capability === "speech" && (
                                <Input
                                  aria-label={`Voice for ${t.model}`}
                                  title="Replaces the requested voice on this model"
                                  placeholder="voice"
                                  className="h-6 w-24 shrink-0 px-2 text-[11px]"
                                  value={t.voice ?? ""}
                                  onChange={(e) =>
                                    patchTier(tier.id, {
                                      targets: tier.targets.map((x, j) =>
                                        j === k ? { ...x, voice: e.target.value } : x,
                                      ),
                                    })
                                  }
                                  onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                                />
                              )}
                              {tier.strategy === "priority" && (
                                <>
                                  <IconButton
                                    label={`Move ${t.model} up`}
                                    disabled={k === 0}
                                    onClick={() =>
                                      patchTier(tier.id, { targets: move(tier.targets, k, k - 1) })
                                    }
                                  >
                                    <ArrowUp className="size-3" />
                                  </IconButton>
                                  <IconButton
                                    label={`Move ${t.model} down`}
                                    disabled={k === tier.targets.length - 1}
                                    onClick={() =>
                                      patchTier(tier.id, { targets: move(tier.targets, k, k + 1) })
                                    }
                                  >
                                    <ArrowDown className="size-3" />
                                  </IconButton>
                                </>
                              )}
                              <IconButton
                                label={`Remove ${t.model}`}
                                onClick={() =>
                                  patchTier(tier.id, {
                                    targets: tier.targets.filter((_, j) => j !== k),
                                  })
                                }
                              >
                                <X className="size-3" />
                              </IconButton>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3"
              disabled={tiers.length >= MAX_TIERS}
              onClick={addTier}
            >
              <Plus className="size-3" /> Add fallback tier
            </Button>
          </div>
        </div>

        {/* Right: model browser for the active tier */}
        <ModelBrowser
          key={`${active.id}-${capability}`}
          capability={capability}
          tierNumber={activeIdx + 1}
          accounts={accounts}
          targets={active.targets}
          taken={tiers.flatMap((t, j) => (j === activeIdx ? [] : t.targets.map((x) => ({ ...x, tier: j + 1 }))))}
          room={MAX_TARGETS - total}
          onChange={(targets) => patchTier(active.id, { targets })}
        />
      </div>

      <DialogFooter className="flex-wrap justify-between gap-2">
        <span className="text-[11px] text-muted-foreground" aria-live="polite">
          {hint ?? `${total} model${total === 1 ? "" : "s"} in ${tiers.length} tier${tiers.length === 1 ? "" : "s"}`}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!complete || saving}>
            {saving ? "Saving…" : "Save route"}
          </Button>
        </div>
      </DialogFooter>

      <AlertDialog
        open={confirmMessage !== null}
        onOpenChange={(o) => !o && setConfirmMessage(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Widen access for restricted keys?</AlertDialogTitle>
            <AlertDialogDescription>{confirmMessage}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void save(true)}>Save anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

type Row = { id: string; model?: CatalogModel; tier?: number };

/** Provider picker plus a searchable, virtualized model list that toggles models into a tier. */
function ModelBrowser({
  capability,
  tierNumber,
  accounts,
  targets,
  taken,
  room,
  onChange,
}: {
  capability: string;
  tierNumber: number;
  accounts: OpenRouterAccountView[];
  targets: LLMRouteTarget[];
  /** Targets used by other tiers, with that tier's number. */
  taken: (LLMRouteTarget & { tier: number })[];
  room: number;
  onChange: (next: LLMRouteTarget[]) => void;
}) {
  const [accountId, setAccountId] = React.useState(
    () => accounts.find((a) => a.enabled && a.has_api_key)?.id ?? accounts[0]?.id ?? "",
  );
  const [query, setQuery] = React.useState("");
  const [onlySelected, setOnlySelected] = React.useState(false);
  const { data, isFetching, error } = useGetProviderModelsQuery(accountId, { skip: !accountId });

  const takenMap = new Map(taken.filter((t) => t.account_id === accountId).map((t) => [t.model, t.tier]));
  const selected = targets.filter((t) => t.account_id === accountId).map((t) => t.model);
  const selectedSet = new Set(selected);

  const rows = React.useMemo<Row[]>(() => {
    const listed = new Map((data?.models ?? []).map((m) => [m.id, m]));
    // Only models that can do the route's job; those the provider says nothing about stay.
    const fits = [...listed.values()]
      .filter((m) => !m.capability || m.capability === capability)
      .map((m) => m.id);
    // Typed ids the provider doesn't list still need a row, so they can be unticked.
    const ids = [...new Set([...selected, ...fits])];
    const q = query.trim().toLowerCase();
    return ids
      .filter((id) => {
        if (onlySelected && !selectedSet.has(id)) return false;
        if (!q) return true;
        const m = listed.get(id);
        return id.toLowerCase().includes(q) || !!m?.name?.toLowerCase().includes(q);
      })
      .map((id) => ({ id, model: listed.get(id), tier: takenMap.get(id) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, query, onlySelected, targets, accountId, taken]);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 10,
    getItemKey: (i) => rows[i].id,
  });

  function toggle(id: string) {
    if (selectedSet.has(id)) {
      onChange(targets.filter((t) => !(t.account_id === accountId && t.model === id)));
      return;
    }
    if (room <= 0) {
      toast.error(`A route can have at most ${MAX_TARGETS} models`);
      return;
    }
    onChange([...targets, { account_id: accountId, model: id }]);
  }

  const custom = query.trim();
  const canUseCustom =
    !!accountId &&
    !!custom &&
    !/\s/.test(custom) &&
    !rows.some((r) => r.id === custom) &&
    !takenMap.has(custom);

  return (
    <div className="flex min-h-0 flex-col bg-muted/20 max-md:h-[420px] max-md:shrink-0 max-md:border-t max-md:border-border">
      <div className="space-y-2.5 border-b border-border/60 px-5 py-4 md:px-6">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[13px] font-medium">
            <StepDot n={3} /> Add models to
            <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-primary">Tier {tierNumber}</span>
          </h3>
          <button
            type="button"
            aria-pressed={onlySelected}
            onClick={() => setOnlySelected((v) => !v)}
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[11px] ring-1 transition-colors",
              onlySelected
                ? "bg-primary/10 text-primary ring-primary/40"
                : "text-muted-foreground ring-border hover:text-foreground",
            )}
          >
            Selected ({selected.length})
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Select
            value={accountId}
            onValueChange={(v) => {
              setAccountId(v);
              setQuery("");
            }}
          >
            <SelectTrigger aria-label="Provider" className="h-9 px-3 text-[13px]">
              <SelectValue placeholder="Choose a provider" />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.label}
                  {a.enabled && a.has_api_key ? "" : " (off)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              aria-label="Search models"
              placeholder="Search or type a model id"
              autoComplete="off"
              className="h-9 pl-8 text-[13px]"
              value={query}
              disabled={!accountId}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (canUseCustom) {
                    toggle(custom);
                    setQuery("");
                  }
                }
              }}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-[11px] text-destructive">
            {rtkErrorMessage(error)} You can still type a model id and press Enter.
          </p>
        )}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-multiselectable aria-label="Models">
        {!accountId ? (
          <Empty>Add a provider first to pick models.</Empty>
        ) : isFetching && rows.length === 0 ? (
          <Empty>
            <Loader2 className="mr-1.5 inline size-3.5 animate-spin" aria-hidden /> Loading models…
          </Empty>
        ) : rows.length === 0 && !canUseCustom ? (
          <Empty>{onlySelected ? "Nothing selected from this provider." : "No models match."}</Empty>
        ) : (
          <div style={{ height: virt.getTotalSize() }} className="relative w-full">
            {virt.getVirtualItems().map((v) => {
              const r = rows[v.index];
              const on = selectedSet.has(r.id);
              const blocked = r.tier !== undefined;
              const meta = r.model && [modelCost(r.model), modelLimits(r.model)].filter(Boolean).join(" · ");
              return (
                <button
                  key={v.key}
                  type="button"
                  role="option"
                  aria-selected={on}
                  disabled={blocked}
                  onClick={() => toggle(r.id)}
                  style={{ height: v.size, transform: `translateY(${v.start}px)` }}
                  className={cn(
                    "absolute inset-x-0 top-0 flex items-center gap-3 px-5 text-left transition-colors md:px-6",
                    "hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
                    on && "bg-primary/[0.05]",
                    blocked && "cursor-not-allowed opacity-45 hover:bg-transparent",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-4 shrink-0 items-center justify-center rounded ring-1",
                      on ? "bg-primary text-primary-foreground ring-primary" : "ring-border",
                    )}
                    aria-hidden
                  >
                    {on && <Check className="size-3" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[12px]" title={r.id}>
                      {r.id}
                    </span>
                    <span className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                      {blocked ? (
                        <>
                          <ShieldAlert className="size-3" aria-hidden /> Already in tier {r.tier}
                        </>
                      ) : r.model ? (
                        <>
                          {r.model.free && (
                            <span className="rounded bg-success/15 px-1 text-[10px] font-medium text-success">
                              FREE
                            </span>
                          )}
                          <span className="truncate">{meta}</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="size-3" aria-hidden /> Custom id
                        </>
                      )}
                    </span>
                  </span>
                  {r.model?.vision && <Eye className="size-3.5 shrink-0 text-muted-foreground/70" aria-label="vision" />}
                  {r.model?.tools && <Wrench className="size-3.5 shrink-0 text-muted-foreground/70" aria-label="tools" />}
                  {r.model?.context_length && r.model.context_length >= 128_000 && (
                    <Gauge className="size-3.5 shrink-0 text-muted-foreground/70" aria-label="long context" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {canUseCustom && (
        <div className="border-t border-border/60 px-5 py-2.5 md:px-6">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full justify-start font-mono text-[11px]"
            onClick={() => {
              toggle(custom);
              setQuery("");
            }}
          >
            <Plus className="size-3" /> Use “{custom}”
            <span className="ml-auto font-sans text-muted-foreground">Enter</span>
          </Button>
        </div>
      )}
    </div>
  );
}

function StepDot({ n }: { n: number }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
      {n}
    </span>
  );
}

function StrategyIcon({ strategy }: { strategy: LLMRouteTier["strategy"] }) {
  const Icon = STRATEGY_ICON[strategy];
  return <Icon className="ml-auto size-3.5 text-primary/80" aria-hidden />;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-6 py-10 text-center text-[12px] text-muted-foreground">{children}</p>;
}
