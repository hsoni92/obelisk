"use client";

import { useState } from "react";
import { CopyButton } from "@/components/services/copy-button";
import { Activity, BookOpen, LayoutGrid, Loader2, Pencil, RefreshCw, Undo2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusDot } from "@/components/ui/status-dot";
import { federatedPeerLabel } from "@/lib/federated-peer-label";
import { ApiDocsViewer } from "./api-docs-viewer";
import { DeploymentMetricsPanel } from "./deployment-metrics";
import { EditDeploymentDialog } from "./edit-deployment-dialog";
import {
  POLICY_LABEL,
  STATUS_LABEL,
  statusTone,
  timeAgo,
  type Deployment,
  type RolloutEvent,
} from "./types";

export function DeploymentSheet({
  deployment,
  rollouts,
  logs,
  onClose,
  onAction,
  onRefresh,
  actionBusy,
}: {
  deployment: Deployment | null;
  rollouts: RolloutEvent[];
  logs: string;
  onClose: () => void;
  onAction: (target: Deployment, a: "check" | "update" | "rollback" | "hibernate" | "wake") => Promise<void>;
  onRefresh: () => Promise<void>;
  actionBusy: boolean;
}) {
  const d = deployment;
  const [tab, setTab] = useState<"overview" | "docs">("overview");
  const [editOpen, setEditOpen] = useState(false);
  const rolloutBusy = d?.status === "updating" || actionBusy;
  return (
    <Sheet open={!!d} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="max-w-3xl">
        {d && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-2">
                <StatusDot tone={statusTone(d.status)} />
                <SheetTitle>{d.name}</SheetTitle>
                {d.remote && (
                  <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-400">
                    Remote · {federatedPeerLabel(d)}
                  </span>
                )}
              </div>
              <SheetDescription className="font-mono">
                {d.image}:{d.tag}
              </SheetDescription>
              <div className="mt-3 flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                <button
                  type="button"
                  onClick={() => setTab("overview")}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === "overview"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <LayoutGrid className="size-3.5" /> Overview
                </button>
                <button
                  type="button"
                  onClick={() => setTab("docs")}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === "docs"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <BookOpen className="size-3.5" /> API Docs
                </button>
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {tab === "docs" ? (
                <ApiDocsViewer deployment={d} />
              ) : (
                <>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rolloutBusy}
                  onClick={() => void onAction(d, "check")}
                >
                  <RefreshCw className="size-3.5" /> Check
                </Button>
                <Button size="sm" disabled={rolloutBusy} onClick={() => void onAction(d, "update")}>
                  {rolloutBusy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Zap className="size-3.5" />
                  )}
                  {rolloutBusy ? "Updating…" : "Update now"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rolloutBusy}
                  onClick={() => void onAction(d, "rollback")}
                >
                  <Undo2 className="size-3.5" /> Roll back
                </Button>
                {d.status === "hibernated" ? (
                  <Button size="sm" variant="outline" onClick={() => void onAction(d, "wake")}>
                    <Zap className="size-3.5" /> Wake
                  </Button>
                ) : d.status === "running" ? (
                  <Button size="sm" variant="outline" onClick={() => void onAction(d, "hibernate")}>
                    Hibernate
                  </Button>
                ) : null}
              </div>

              {d.last_error && (
                <div className="space-y-1.5 rounded-xl bg-destructive/10 p-3.5 ring-1 ring-destructive/30">
                  <p className="text-sm font-medium text-destructive">Last rollout failed</p>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-destructive">
                    {d.last_error}
                  </pre>
                </div>
              )}

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                {[
                  ["Status", STATUS_LABEL[d.status] ?? d.status],
                  ["Kind", d.kind?.trim() || "default"],
                  ["Updates", POLICY_LABEL[d.update_policy]],
                  ["Last checked", timeAgo(d.last_checked_at)],
                  ["Last updated", timeAgo(d.last_updated_at)],
                  ["Exposure", "Always enabled"],
                  ["Ports", d.ports?.map((p) => `${p.host_port}→${p.container_port}`).join(", ") || "—"],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{k}</dt>
                    <dd className="mt-0.5 truncate">{v}</dd>
                  </div>
                ))}
                <div className="col-span-2">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">External URL</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-xs">
                    {d.public_url ? (
                      <>
                        <span className="truncate">{d.public_url}</span>
                        <CopyButton value={d.public_url} label="Copy external URL" />
                      </>
                    ) : (
                      <span className="text-muted-foreground">Pending port mapping</span>
                    )}
                  </dd>
                </div>
                {!d.remote && (
                <div className="col-span-2">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Internal URL</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-xs">
                    {d.ports?.[0]?.host_port ? (
                      <>
                        <span className="truncate">{`http://127.0.0.1:${d.ports[0].host_port}`}</span>
                        <CopyButton
                          value={`http://127.0.0.1:${d.ports[0].host_port}`}
                          label="Copy internal URL"
                        />
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </dd>
                </div>
                )}
                <div className="col-span-2">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Digest</dt>
                  <dd className="mt-0.5 break-all font-mono text-xs">{d.current_digest ?? "—"}</dd>
                </div>
              </dl>

              <DeploymentMetricsPanel deployment={d} />

              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                  <Activity className="size-3.5 text-muted-foreground" /> Rollout history
                </h3>
                {rollouts.length === 0 ? (
                  <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">No rollouts yet.</p>
                ) : (
                  <ol className="space-y-2 border-l border-border pl-4">
                    {rollouts.map((r) => (
                      <li key={r.id} className="relative text-xs">
                        <span
                          className={`absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-card ${
                            r.status === "failed" ? "bg-destructive" : "bg-success"
                          }`}
                        />
                        <div className="flex justify-between gap-2">
                          <span>
                            <span className="font-medium">{r.trigger}</span>{" "}
                            <span className="font-mono text-muted-foreground">{r.to_digest.slice(7, 19)}</span>
                          </span>
                          <span className="text-muted-foreground">{timeAgo(r.timestamp)}</span>
                        </div>
                        {r.error && (
                          <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-destructive/5 p-2 font-mono text-[11px] text-destructive">
                            {r.error}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              {logs && (
                <section>
                  <h3 className="mb-2 text-sm font-medium">Container logs</h3>
                  <pre className="max-h-56 overflow-auto rounded-xl border border-border bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                    {logs}
                  </pre>
                </section>
              )}
                </>
              )}
            </div>
          </>
        )}
      </SheetContent>
      {d && (
        <EditDeploymentDialog
          deployment={d}
          open={editOpen}
          onOpenChange={setEditOpen}
          onSaved={() => void onRefresh()}
        />
      )}
    </Sheet>
  );
}
