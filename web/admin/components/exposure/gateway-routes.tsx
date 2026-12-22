"use client";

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
import { RouteForm } from "@/components/exposure/gateway-route-form";
import { Badge } from "@/components/ui/badge";
import { capabilityLabel } from "@/lib/capabilities";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import {
  rtkErrorMessage,
  useDeleteLLMRouteMutation,
  useGetLLMMetricsQuery,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import type {
  GatewayAccessKeyView,
  LLMRoute,
  LLMRouteTarget,
  LLMRouteTier,
  OpenRouterAccountView,
} from "@/lib/types";
import { Pencil, Plus, Trash2, Waypoints } from "lucide-react";
import * as React from "react";

const STRATEGY_LABEL: Record<LLMRouteTier["strategy"], string> = {
  round_robin: "Round robin",
  priority: "Priority order",
};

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
  const { data: metrics } = useGetLLMMetricsQuery(
    { window: 24, capability: "" },
    { skip: routes.length === 0, pollingInterval: 15_000 },
  );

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
                <Badge variant="default">{capabilityLabel(r.capability)}</Badge>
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
        <DialogContent className="h-[min(92dvh,760px)] max-w-5xl">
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
