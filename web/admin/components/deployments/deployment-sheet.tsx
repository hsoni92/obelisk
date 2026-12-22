"use client";

import { useCallback, useEffect, useState } from "react";
import { CopyButton } from "@/components/services/copy-button";
import { Activity, BookOpen, KeyRound, LayoutGrid, Pencil, Plus, RefreshCw, Trash2, Undo2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusDot } from "@/components/ui/status-dot";
import { ApiDocsViewer } from "./api-docs-viewer";
import { EditDeploymentDialog } from "./edit-deployment-dialog";
import {
  POLICY_LABEL,
  STATUS_LABEL,
  statusTone,
  timeAgo,
  type Deployment,
  type DeploymentAPIKey,
  type RolloutEvent,
} from "./types";

export function DeploymentSheet({
  deployment,
  rollouts,
  logs,
  onClose,
  onAction,
}: {
  deployment: Deployment | null;
  rollouts: RolloutEvent[];
  logs: string;
  onClose: () => void;
  onAction: (id: string, a: "check" | "update" | "rollback") => void;
}) {
  const d = deployment;
  const [tab, setTab] = useState<"overview" | "docs">("overview");
  const [editOpen, setEditOpen] = useState(false);
  const [apiKeys, setApiKeys] = useState<DeploymentAPIKey[]>([]);
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState(false);

  const loadAPIKeys = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/v1/deployments/${id}/api-keys`);
      if (!res.ok) return;
      const data = await res.json();
      setApiKeys(Array.isArray(data.api_keys) ? data.api_keys : []);
    } catch {
      // ignore fetch errors for remote/older servers
    }
  }, []);

  useEffect(() => {
    setCreatedToken(null);
    if (d?.id && !d.remote) {
      void loadAPIKeys(d.id);
    } else {
      setApiKeys([]);
    }
  }, [d?.id, d?.remote, loadAPIKeys]);

  const handleCreateKey = async () => {
    if (!d) return;
    setCreatingKey(true);
    try {
      const res = await fetch(`/api/v1/deployments/${d.id}/api-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newKeyLabel.trim() || "Default" }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.token) setCreatedToken(data.token);
      setNewKeyLabel("");
      await loadAPIKeys(d.id);
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!d) return;
    const res = await fetch(`/api/v1/deployments/${d.id}/api-keys/${keyId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadAPIKeys(d.id);
    }
  };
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
                    Remote · {d.peer_name ?? d.peer_id}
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
                {!d.remote && (
                  <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                    <Pencil className="size-3.5" /> Edit
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => onAction(d.id, "check")}>
                  <RefreshCw className="size-3.5" /> Check
                </Button>
                <Button size="sm" onClick={() => onAction(d.id, "update")}>
                  <Zap className="size-3.5" /> Update now
                </Button>
                <Button size="sm" variant="outline" onClick={() => onAction(d.id, "rollback")}>
                  <Undo2 className="size-3.5" /> Roll back
                </Button>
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
                <div className="col-span-2">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Digest</dt>
                  <dd className="mt-0.5 break-all font-mono text-xs">{d.current_digest ?? "—"}</dd>
                </div>
              </dl>

              {!d.remote && (
                <section>
                  <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                    <KeyRound className="size-3.5 text-muted-foreground" /> API keys
                  </h3>
                  <p className="mb-2 text-xs text-muted-foreground">
                    When at least one key exists, requests to <span className="font-mono">/apps/{d.name}</span> require{" "}
                    <span className="font-mono">Authorization: Bearer &lt;token&gt;</span>.
                  </p>
                  <div className="mb-2 flex gap-2">
                    <Input
                      value={newKeyLabel}
                      onChange={(e) => setNewKeyLabel(e.target.value)}
                      placeholder="Key label (e.g. staging-client)"
                      className="h-8 text-xs"
                    />
                    <Button size="sm" className="h-8 shrink-0" onClick={handleCreateKey} disabled={creatingKey}>
                      <Plus className="size-3.5" /> Create key
                    </Button>
                  </div>
                  {createdToken && (
                    <div className="mb-2 rounded-xl border border-border bg-muted/40 p-2.5">
                      <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                        Copy this token now — it won&apos;t be shown again
                      </p>
                      <div className="flex items-center gap-1.5 font-mono text-xs">
                        <span className="truncate">{createdToken}</span>
                        <CopyButton value={createdToken} label="Copy bearer token" />
                      </div>
                    </div>
                  )}
                  {apiKeys.length === 0 ? (
                    <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
                      No API keys configured (publicly accessible when exposed).
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {apiKeys.map((k) => (
                        <li
                          key={k.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium">{k.label}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {k.prefix}… · {k.request_count} req · last used {timeAgo(k.last_used_at)}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-destructive hover:text-destructive"
                            onClick={() => handleRevokeKey(k.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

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
      {d && !d.remote && (
        <EditDeploymentDialog
          deployment={d}
          open={editOpen}
          onOpenChange={setEditOpen}
          onSaved={(redeploy) => {
            if (redeploy) onAction(d.id, "update");
          }}
        />
      )}
    </Sheet>
  );
}
