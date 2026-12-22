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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MultiSelect } from "@/components/ui/multi-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  rtkErrorMessage,
  useDeleteLLMRouteMutation,
  useGetLLMMetricsQuery,
  useGetProviderModelsQuery,
  useSaveLLMRouteMutation,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import type {
  GatewayAccessKeyView,
  LLMRoute,
  LLMRouteTarget,
  LLMRouteTier,
  OpenRouterAccountView,
} from "@/lib/types";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Waypoints, X } from "lucide-react";
import * as React from "react";

const MAX_TIERS = 5;
const MAX_TARGETS = 16;

const STRATEGY_LABEL: Record<LLMRouteTier["strategy"], string> = {
  round_robin: "Round robin",
  priority: "Priority order",
};

const emptyTier = (): LLMRouteTier => ({ strategy: "round_robin", targets: [] });

type DraftTier = LLMRouteTier & { id: number };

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

/** Routes block of the LLM Gateway card: list, create, edit and delete routes. */
export function GatewayRoutes({
  routes,
  accounts,
  accessKeys,
}: {
  routes: LLMRoute[];
  accounts: OpenRouterAccountView[];
  accessKeys: GatewayAccessKeyView[];
}) {
  const [editing, setEditing] = React.useState<LLMRoute | "new" | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [deleteRoute] = useDeleteLLMRouteMutation();
  const { data: metrics } = useGetLLMMetricsQuery(24, {
    skip: routes.length === 0,
    pollingInterval: 15_000,
  });

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const keysFor = (name: string) =>
    accessKeys.filter((k) => !k.expired && k.allowed_models?.includes(name));

  function targetState(t: LLMRouteTarget): string | null {
    const account = byId.get(t.account_id);
    if (!account) return "removed";
    if (!account.enabled || !account.has_api_key) return "off";
    const live = metrics?.providers.find((p) => p.id === t.account_id);
    const cooling =
      live?.status === "cooling" ||
      live?.cooling_models?.some((m) => m.model === t.model);
    return cooling ? "cooling" : null;
  }

  async function remove(name: string) {
    try {
      await deleteRoute(name).unwrap();
      toast.success(`Route “${name}” deleted`);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex min-h-6 items-center gap-1.5">
        <Waypoints className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="text-eyebrow text-muted-foreground">Routes</h3>
        <span className="text-[11px] text-muted-foreground">· {routes.length}</span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto h-6 px-2 text-[11px]"
          disabled={accounts.length === 0}
          onClick={() => setEditing("new")}
        >
          <Plus className="size-3" /> Add route
        </Button>
      </div>

      {routes.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Give clients one model name, such as <code className="font-mono">free-chat</code>, and
          choose which providers answer it and what to fall back to.
        </p>
      ) : (
        <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-lg bg-muted/30 ring-1 ring-border/60">
          {routes.map((r) => (
            <li key={r.name} className="space-y-1 px-2.5 py-2">
              <div className="flex items-center gap-1">
                <p className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">
                  {r.name}
                </p>
                <IconButton label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                  <Pencil className="size-3.5" />
                </IconButton>
                <IconButton label={`Delete ${r.name}`} onClick={() => setRemoving(r.name)}>
                  <Trash2 className="size-3.5" />
                </IconButton>
              </div>
              <ol className="space-y-0.5">
                {r.tiers.map((tier, i) => (
                  <li key={i} className="flex gap-2 text-[11px]">
                    <span className="w-3 shrink-0 tabular-nums text-muted-foreground">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      {tier.targets.length > 1 && (
                        <span className="text-muted-foreground">
                          {STRATEGY_LABEL[tier.strategy]}
                        </span>
                      )}
                      {tier.targets.map((t) => {
                        const state = targetState(t);
                        return (
                          <span
                            key={`${t.account_id}/${t.model}`}
                            className="flex items-center gap-1.5"
                          >
                            <span className="truncate font-mono" title={t.model}>
                              <span className="text-muted-foreground">
                                {byId.get(t.account_id)?.label ?? t.account_id} ·{" "}
                              </span>
                              {t.model}
                            </span>
                            {state && <Badge variant="warning">{state}</Badge>}
                          </span>
                        );
                      })}
                    </span>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-xl">
          {/* Unmounts on close, so the form resets each time. */}
          {editing !== null && (
            <RouteForm
              route={editing === "new" ? null : editing}
              accounts={accounts}
              takenNames={routes.map((r) => r.name)}
              onClose={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete route {removing}?</AlertDialogTitle>
            <AlertDialogDescription>
              Requests for “{removing}” will no longer follow these tiers; the name is sent to
              providers as a plain model id.
              {removing && keysFor(removing).length > 0 &&
                ` These keys keep it in their allowlist: ${keysFor(removing)
                  .map((k) => k.name)
                  .join(", ")}.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void remove(removing)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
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

function RouteForm({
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
  // Tiers carry a client-side id so each tier's picker state follows it when moved or removed.
  const nextId = React.useRef(route?.tiers.length ?? 1);
  const [name, setName] = React.useState(route?.name ?? "");
  const [tiers, setTiers] = React.useState<DraftTier[]>(() =>
    (route?.tiers ?? [emptyTier()]).map((t, id) => ({ ...t, id })),
  );
  const [confirmMessage, setConfirmMessage] = React.useState<string | null>(null);
  const [saveRoute, { isLoading: saving }] = useSaveLLMRouteMutation();

  const clash = route ? undefined : takenNames.find((n) => nameKey(n) === nameKey(name));
  const nameError = !name
    ? null
    : !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(name)
      ? "Use letters, digits, . _ : or - (no spaces or /)."
      : clash
        ? `Route “${clash}” already exists. Case and . _ : - don't make a name different.`
        : null;
  const total = tiers.reduce((n, t) => n + t.targets.length, 0);
  const complete = name && !nameError && tiers.every((t) => t.targets.length > 0);

  const patchTier = (i: number, patch: Partial<LLMRouteTier>) =>
    setTiers((list) => list.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  async function save(confirm: boolean) {
    try {
      await saveRoute({
        route: { name, tiers: tiers.map(({ strategy, targets }) => ({ strategy, targets })) },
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

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete) void save(false);
      }}
    >
      <DialogHeader>
        <DialogTitle>{route ? "Edit route" : "Add route"}</DialogTitle>
        <DialogDescription>
          Tiers are tried top to bottom. A rate-limited or failing target is skipped until it
          recovers. Pick targets that support the same features (tools, images, context size).
          Paid models are only used if you add them here.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div>
          <Field
            id="route-name"
            label="Model name clients will use"
            placeholder="free-chat"
            autoComplete="off"
            autoFocus={!route}
            disabled={!!route}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {nameError && (
            <p role="alert" className="mt-1 text-[11px] text-destructive">
              {nameError}
            </p>
          )}
        </div>

        {tiers.map((tier, i) => (
          <div
            key={tier.id}
            role="group"
            aria-label={`Tier ${i + 1}`}
            className="space-y-2 rounded-lg p-2.5 ring-1 ring-border/70"
          >
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium">
                {i === 0 ? "Tier 1" : `Tier ${i + 1} (fallback)`}
              </span>
              <Select
                value={tier.strategy}
                onValueChange={(v) => patchTier(i, { strategy: v as LLMRouteTier["strategy"] })}
              >
                <SelectTrigger
                  aria-label={`Tier ${i + 1} selection`}
                  className="ml-auto h-7 w-40 px-2 text-[11px]"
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

            {tier.targets.length > 0 && (
              <ul className="space-y-0.5">
                {tier.targets.map((t, k) => (
                  <li
                    key={`${t.account_id}/${t.model}`}
                    className="flex items-center gap-1 rounded-md bg-muted/50 py-0.5 pl-2 pr-1"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={t.model}>
                      <span className="text-muted-foreground">
                        {accounts.find((a) => a.id === t.account_id)?.label ?? "removed provider"}{" "}
                        ·{" "}
                      </span>
                      {t.model}
                    </span>
                    <IconButton
                      label={`Move ${t.model} up`}
                      disabled={k === 0}
                      onClick={() => patchTier(i, { targets: move(tier.targets, k, k - 1) })}
                    >
                      <ArrowUp className="size-3" />
                    </IconButton>
                    <IconButton
                      label={`Move ${t.model} down`}
                      disabled={k === tier.targets.length - 1}
                      onClick={() => patchTier(i, { targets: move(tier.targets, k, k + 1) })}
                    >
                      <ArrowDown className="size-3" />
                    </IconButton>
                    <IconButton
                      label={`Remove ${t.model}`}
                      onClick={() =>
                        patchTier(i, { targets: tier.targets.filter((_, j) => j !== k) })
                      }
                    >
                      <X className="size-3" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}

            <AddTarget
              accounts={accounts}
              targets={tier.targets}
              room={MAX_TARGETS - total}
              taken={tiers.flatMap((t, j) => (j === i ? [] : t.targets))}
              onChange={(targets) => patchTier(i, { targets })}
            />
          </div>
        ))}

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={tiers.length >= MAX_TIERS}
          onClick={() => setTiers((l) => [...l, { ...emptyTier(), id: nextId.current++ }])}
        >
          <Plus className="size-3" /> Add fallback tier
        </Button>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!complete || saving}>
          {saving ? "Saving…" : "Save route"}
        </Button>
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

/** Picks a provider, then toggles its models into the tier (or takes a typed id). */
function AddTarget({
  accounts,
  targets,
  taken,
  room,
  onChange,
}: {
  accounts: OpenRouterAccountView[];
  targets: LLMRouteTarget[];
  /** Targets already used by other tiers. */
  taken: LLMRouteTarget[];
  room: number;
  onChange: (next: LLMRouteTarget[]) => void;
}) {
  const [accountId, setAccountId] = React.useState("");
  const [custom, setCustom] = React.useState("");
  const { data, isFetching, error } = useGetProviderModelsQuery(accountId, {
    skip: !accountId,
  });
  const used = new Set(taken.filter((t) => t.account_id === accountId).map((t) => t.model));
  const selected = targets.filter((t) => t.account_id === accountId).map((t) => t.model);
  // Typed ids the provider doesn't list still need a row, so they can be unticked.
  const listed = new Map((data?.models ?? []).map((m) => [m.id, m]));
  const options = [...new Set([...listed.keys(), ...selected])]
    .filter((id) => !used.has(id))
    .map((id) => {
      const m = listed.get(id);
      return {
        value: id,
        label: id,
        description: m && [modelCost(m), modelLimits(m)].filter(Boolean).join(" · "),
      };
    });

  function setModels(models: string[]) {
    const added = models.filter((m) => !selected.includes(m) && !used.has(m));
    if (added.length > room) {
      toast.error(`A route can have at most ${MAX_TARGETS} targets`);
      return;
    }
    onChange([
      ...targets.filter((t) => t.account_id !== accountId || models.includes(t.model)),
      ...added.map((model) => ({ account_id: accountId, model })),
    ]);
  }

  function addCustom() {
    const model = custom.trim();
    if (!model) return;
    if (/\s/.test(model)) {
      toast.error("Model ids can't contain spaces");
      return;
    }
    if (used.has(model) || selected.includes(model)) {
      toast.error(`${model} is already in this route`);
      return;
    }
    setModels([...selected, model]);
    setCustom("");
  }

  return (
    <div className="space-y-1.5">
      <div className="grid gap-1.5 sm:grid-cols-2">
        <Select value={accountId} onValueChange={setAccountId}>
          <SelectTrigger aria-label="Provider" className="h-8 px-3 text-[13px]">
            <SelectValue placeholder="Add from provider…" />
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
        <MultiSelect
          options={options}
          value={accountId ? selected : []}
          onValueChange={setModels}
          placeholder={isFetching ? "Loading models…" : "Choose models"}
          noun="models"
          searchThreshold={0}
          capitalize={false}
          disabled={!accountId || isFetching}
          aria-label="Models"
        />
      </div>
      {accountId && (
        <div className="flex gap-1.5">
          <Input
            aria-label="Custom model id"
            placeholder="Or type a model id"
            autoComplete="off"
            className="h-8 text-[13px]"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustom();
              }
            }}
          />
          <Button type="button" size="sm" variant="outline" disabled={!custom.trim()} onClick={addCustom}>
            Add
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          {rtkErrorMessage(error)} You can still type a model id.
        </p>
      )}
    </div>
  );
}
