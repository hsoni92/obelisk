"use client";

import { PageHeader } from "@/components/layout/page-header";
import { ConnectCard } from "@/components/sandboxes/connect-card";
import { SandboxEnableHero } from "@/components/sandboxes/enable-hero";
import { GuardrailsDialog } from "@/components/sandboxes/guardrails-dialog";
import { LaunchDialog } from "@/components/sandboxes/launch-dialog";
import { LogsSheet } from "@/components/sandboxes/logs-sheet";
import {
  type Guardrails,
  type SandboxItem,
  type SandboxesResponse,
  apiError,
  formatTTL,
} from "@/components/sandboxes/types";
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
import { CardHeading, StatTile } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { StateStatus } from "@/components/ui/status-dot";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/lib/toast";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Loader2,
  MoreHorizontal,
  Plus,
  Power,
  ScrollText,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

export default function SandboxesPage() {
  const [data, setData] = useState<SandboxesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [enabling, setEnabling] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [guardrailsOpen, setGuardrailsOpen] = useState(false);
  const [savingGuardrails, setSavingGuardrails] = useState(false);
  const [logsFor, setLogsFor] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [killTarget, setKillTarget] = useState<SandboxItem | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const loadFailing = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/sandboxes", { cache: "no-store" });
      if (!res.ok) throw new Error(await apiError(res, "Request failed"));
      setData((await res.json()) as SandboxesResponse);
      loadFailing.current = false;
    } catch (e) {
      // Toast once per failure streak so the 5s poll doesn't spam.
      if (!loadFailing.current) {
        toast.error(
          "Could not load sandboxes",
          e instanceof Error ? e.message : undefined,
        );
      }
      loadFailing.current = true;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  async function post(
    url: string,
    method: string,
    body?: unknown,
    failure = "Request failed",
  ) {
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(await apiError(res, failure));
    return res;
  }

  async function enableOpenSandbox() {
    setEnabling(true);
    try {
      await post(
        "/api/v1/sandboxes/enable",
        "POST",
        undefined,
        "Failed to enable OpenSandbox",
      );
      toast.success("OpenSandbox enabled", "The server is starting on k3s.");
      await load();
    } catch (e) {
      toast.error(
        "Could not enable OpenSandbox",
        e instanceof Error ? e.message : undefined,
      );
    } finally {
      setEnabling(false);
    }
  }

  async function disableOpenSandbox() {
    setDisabling(true);
    try {
      await post(
        "/api/v1/sandboxes/disable",
        "POST",
        undefined,
        "Failed to disable OpenSandbox",
      );
      toast.success(
        "OpenSandbox disabled",
        "Running sandboxes were removed and the server scaled to zero.",
      );
      setDisableOpen(false);
      await load();
    } catch (e) {
      toast.error(
        "Could not disable OpenSandbox",
        e instanceof Error ? e.message : undefined,
      );
    } finally {
      setDisabling(false);
    }
  }

  async function launch(image: string, ttl: number) {
    setLaunching(true);
    try {
      await post(
        "/api/v1/sandboxes",
        "POST",
        { image, ttl_minutes: ttl },
        "Launch failed",
      );
      toast.success("Sandbox launching", `${image} · ${ttl}m TTL`);
      setLaunchOpen(false);
      await load();
    } catch (e) {
      toast.error("Launch failed", e instanceof Error ? e.message : undefined);
    } finally {
      setLaunching(false);
    }
  }

  async function kill(sb: SandboxItem) {
    try {
      await post(
        `/api/v1/sandboxes/${encodeURIComponent(sb.id)}`,
        "DELETE",
        undefined,
        "Kill failed",
      );
      toast.success("Sandbox killed", sb.id);
      setKillTarget(null);
      await load();
    } catch (e) {
      toast.error(
        "Could not kill sandbox",
        e instanceof Error ? e.message : undefined,
      );
    }
  }

  async function viewLogs(id: string) {
    try {
      const res = await fetch(
        `/api/v1/sandboxes/${encodeURIComponent(id)}/logs`,
      );
      if (!res.ok) throw new Error(await apiError(res, "Failed to fetch logs"));
      const json = (await res.json()) as { logs: string };
      setLogsFor({ id, text: json.logs });
    } catch (e) {
      toast.error(
        "Could not fetch logs",
        e instanceof Error ? e.message : undefined,
      );
    }
  }

  async function saveGuardrails(g: Guardrails) {
    setSavingGuardrails(true);
    try {
      await post(
        "/api/v1/sandboxes/guardrails",
        "PATCH",
        g,
        "Failed to save guardrails",
      );
      toast.success("Guardrails saved");
      setGuardrailsOpen(false);
      await load();
    } catch (e) {
      toast.error(
        "Could not save guardrails",
        e instanceof Error ? e.message : undefined,
      );
    } finally {
      setSavingGuardrails(false);
    }
  }

  if (loading && !data) {
    return (
      <>
        <PageHeader section="sandboxes" />
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </>
    );
  }

  if (data && !data.enabled) {
    return (
      <>
        <PageHeader section="sandboxes" />
        <SandboxEnableHero enabling={enabling} onEnable={enableOpenSandbox} />
      </>
    );
  }

  const g = data?.guardrails;
  const active = data?.pool.active_count ?? 0;
  const max = data?.pool.max_concurrent ?? 5;
  const poolFull = active >= max;
  const ready = data?.ready ?? false;
  const serviceState = data?.state ?? "starting";
  const sandboxes = data?.sandboxes ?? [];

  return (
    <TooltipProvider>
      <PageHeader
        section="sandboxes"
        action={
          <>
            <StateStatus state={serviceState} />
            <Button
              variant="outline"
              onClick={() => setGuardrailsOpen(true)}
              disabled={!ready}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              Guardrails
            </Button>
            <Button onClick={() => setLaunchOpen(true)} disabled={!ready || poolFull}>
              <Plus className="size-4" aria-hidden />
              Launch sandbox
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions">
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem
                  onSelect={() => setDisableOpen(true)}
                  className="text-destructive"
                >
                  <Power className="size-3.5" aria-hidden />
                  Disable OpenSandbox
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="space-y-4">
        {data?.enabled && !ready ? (
          <div className="rounded-2xl border border-border/70 bg-card/60 p-8 sm:p-10">
            <div className="mx-auto flex max-w-lg flex-col items-center text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-muted/50">
                {serviceState === "degraded" ? (
                  <AlertTriangle
                    className="size-5 text-destructive"
                    aria-hidden
                  />
                ) : (
                  <Loader2
                    className="size-5 animate-spin text-muted-foreground"
                    aria-hidden
                  />
                )}
              </div>
              <div className="mb-2 flex items-center gap-2">
                <StateStatus state={serviceState} />
              </div>
              <h2 className="text-lg font-semibold tracking-tight">
                {serviceState === "degraded"
                  ? "OpenSandbox is degraded"
                  : "Provisioning OpenSandbox on k3s"}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {serviceState === "degraded"
                  ? "The OpenSandbox server or controller failed to become healthy. Check controller logs or disable and re-enable."
                  : "Installing CRDs, starting the controller, and waiting for health checks. Connection details and sandbox launching will unlock automatically."}
              </p>

              <div className="mt-6 grid w-full gap-2 rounded-xl border border-border/60 bg-muted/30 p-4 text-left text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden />
                  <span>Blueprint &amp; service instance enabled</span>
                </div>
                <div className="flex items-center gap-2">
                  {serviceState === "degraded" ? (
                    <AlertTriangle className="size-3.5 text-destructive" aria-hidden />
                  ) : (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  )}
                  <span>Waiting for server &amp; controller pods to report ready</span>
                </div>
              </div>

              {serviceState === "degraded" && (
                <Button
                  variant="outline"
                  className="mt-5 text-destructive hover:text-destructive"
                  onClick={() => setDisableOpen(true)}
                >
                  <Power className="size-4" aria-hidden />
                  Disable OpenSandbox
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile>
            <div className="text-metadata text-muted-foreground">
              Active pool
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-semibold tabular-nums">
                {active} <span className="text-muted-foreground">/ {max}</span>
              </span>
              {poolFull ? <Badge variant="warning">Full</Badge> : null}
            </div>
            <Progress
              className="mt-2"
              value={max ? Math.min(100, (active / max) * 100) : 0}
            />
          </StatTile>
          <StatTile>
            <div className="text-metadata text-muted-foreground">Pool cap</div>
            <div className="mt-1 text-xl font-semibold">
              {g?.pool_cpu_limit}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                vCPU
              </span>
            </div>
            <div className="text-metadata text-muted-foreground">
              {g?.pool_memory_limit} memory
            </div>
          </StatTile>
          <StatTile>
            <div className="text-metadata text-muted-foreground">
              Per sandbox
            </div>
            <div className="mt-1 text-xl font-semibold">
              {g?.per_sandbox_cpu_limit}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                vCPU
              </span>
            </div>
            <div className="text-metadata text-muted-foreground">
              {g?.per_sandbox_memory_limit} memory
            </div>
          </StatTile>
          <StatTile>
            <div className="text-metadata text-muted-foreground">
              Default TTL
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {g?.default_ttl_minutes}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                min
              </span>
            </div>
            <div className="text-metadata text-muted-foreground">
              up to {g?.max_ttl_minutes} min
            </div>
          </StatTile>
        </div>

        <section className="overflow-clip rounded-2xl bg-card shadow-rb-2">
          <CardHeading
            icon={Boxes}
            tone="green"
            title="Sandboxes"
            description="Live ephemeral containers · refreshes every 5s"
            badge={
              <Badge variant={sandboxes.length ? "success" : "outline"}>
                {sandboxes.length} active
              </Badge>
            }
          />
          {sandboxes.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <Boxes className="size-6" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-medium">No sandboxes running</p>
                <p className="text-metadata text-muted-foreground">
                  Launch one here, or create them from the{" "}
                  <span className="font-mono">osb</span> CLI or an SDK below.
                </p>
              </div>
              <Button size="sm" onClick={() => setLaunchOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Launch sandbox
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-sticky-first w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5">Sandbox</th>
                    <th className="px-4 py-2.5">Image</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Time left</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {sandboxes.map((sb) => {
                    const total = Math.max(1, sb.ttl_minutes * 60);
                    const pct = Math.min(
                      100,
                      (sb.ttl_left_seconds / total) * 100,
                    );
                    return (
                      <tr
                        key={sb.id}
                        className="transition-colors hover:bg-muted/30"
                      >
                        <td className="px-4 py-3 font-mono text-[12px] font-medium">
                          {sb.id}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className="font-mono">
                            {sb.image}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <StateStatus
                            state={
                              sb.status.toLowerCase() === "running"
                                ? "running"
                                : "pending"
                            }
                          />
                        </td>
                        <td className="min-w-40 px-4 py-3">
                          <div className="font-mono text-[12px] tabular-nums text-muted-foreground">
                            {formatTTL(sb.ttl_left_seconds)}
                          </div>
                          <Progress className="mt-1.5 h-1" value={pct} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="icon"
                                  size="icon"
                                  className="size-8 bg-card shadow-none ring-1 ring-border hover:bg-muted"
                                  aria-label={`Logs for ${sb.id}`}
                                  onClick={() => void viewLogs(sb.id)}
                                >
                                  <ScrollText className="size-4" aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>View logs</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="icon"
                                  size="icon"
                                  className="size-8 bg-card text-destructive shadow-none ring-1 ring-border hover:bg-destructive/10"
                                  aria-label={`Kill ${sb.id}`}
                                  onClick={() => setKillTarget(sb)}
                                >
                                  <Trash2 className="size-4" aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Kill sandbox</TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <ConnectCard
          endpoint={data?.endpoint || "http://localhost:8080"}
          apiKey={data?.api_key ?? ""}
        />
          </>
        )}
      </div>

      {g ? (
        <>
          <LaunchDialog
            open={launchOpen}
            onOpenChange={setLaunchOpen}
            guardrails={g}
            busy={launching}
            onLaunch={(image, ttl) => void launch(image, ttl)}
          />
          <GuardrailsDialog
            open={guardrailsOpen}
            onOpenChange={setGuardrailsOpen}
            value={g}
            busy={savingGuardrails}
            onSave={(next) => void saveGuardrails(next)}
          />
        </>
      ) : null}

      <LogsSheet target={logsFor} onClose={() => setLogsFor(null)} />

      <AlertDialog
        open={killTarget !== null}
        onOpenChange={(o) => !o && setKillTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Kill sandbox?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-mono">{killTarget?.id}</span> is stopped
              immediately and anything inside it is lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => killTarget && void kill(killTarget)}
            >
              Kill sandbox
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={disableOpen}
        onOpenChange={(o) => !disabling && setDisableOpen(o)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable OpenSandbox?</AlertDialogTitle>
            <AlertDialogDescription>
              All running sandboxes are killed and the server is scaled to zero.
              Your API key and guardrails are kept, so you can enable it again
              any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disabling}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={disabling}
              onClick={(e) => {
                e.preventDefault();
                void disableOpenSandbox();
              }}
            >
              {disabling ? "Disabling…" : "Disable"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}
