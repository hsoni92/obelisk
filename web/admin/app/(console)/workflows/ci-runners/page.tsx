"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { AddCIRunnerDialog } from "@/components/workflows/ci-runners/add-runner-dialog";
import { CIRunnerSnippets } from "@/components/workflows/ci-runners/snippets";
import type { CIRunner, CIRunnersFeature } from "@/components/workflows/ci-runners/types";
import { peerQuery, providerLabel } from "@/components/workflows/ci-runners/types";
import { federatedPeerLabel } from "@/lib/federated-peer-label";
import { formatPeerLabel } from "@/lib/peer-label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/lib/toast";

export default function CIRunnersPage() {
  const [feature, setFeature] = useState<CIRunnersFeature | null>(null);
  const [featureLoading, setFeatureLoading] = useState(true);
  const [featureError, setFeatureError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [runners, setRunners] = useState<CIRunner[]>([]);
  const [peers, setPeers] = useState<{ id: string; name?: string; admitted?: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<CIRunner | null>(null);

  const load = useCallback(async () => {
    const featureTask = (async () => {
      try {
        const fRes = await fetch("/api/v1/workflows/ci-runners");
        if (fRes.ok) {
          setFeature(await fRes.json());
          setFeatureError(null);
        } else {
          const msg = `HTTP ${fRes.status}`;
          setFeatureError(msg);
          toast.error("Failed to load CI runner status", msg);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Network error";
        setFeatureError(msg);
        toast.error("Failed to load CI runner status", msg);
      } finally {
        setFeatureLoading(false);
      }
    })();

    const detailsTask = (async () => {
      try {
        const [rRes, pRes] = await Promise.all([
          fetch("/api/v1/ci-runners"),
          fetch("/api/v1/peers"),
        ]);
        if (rRes.ok) {
          const data = await rRes.json();
          setRunners(data.runners ?? []);
        }
        if (pRes.ok) {
          const data = await pRes.json().catch(() => ({}));
          const list = Array.isArray(data.peers) ? data.peers : [];
          const mapped = list
            .filter((p: { id?: string; admitted?: boolean }) => p.id && p.admitted !== false)
            .map(
              (p: {
                id: string;
                machine_id?: string;
                identity?: { machine_name?: string; hostname?: string };
                admitted?: boolean;
              }) => ({
                id: p.id,
                name: formatPeerLabel({
                  id: p.id,
                  machine_id: p.machine_id,
                  machine_name: p.identity?.machine_name,
                }),
                admitted: p.admitted,
              }),
            )
            .sort((a: { id: string; name: string }, b: { id: string; name: string }) => {
              const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
              return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
            });
          setPeers(mapped);
        }
      } catch (e) {
        toast.error("Failed to load CI runners", e instanceof Error ? e.message : undefined);
      } finally {
        setLoading(false);
      }
    })();

    await Promise.all([featureTask, detailsTask]);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const toggleFeature = async (enabled: boolean) => {
    setToggling(true);
    try {
      const res = await fetch("/api/v1/workflows/ci-runners", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) {
        toast.error("Could not update CI runners");
        return;
      }
      setFeature(await res.json());
      setFeatureError(null);
      await load();
    } finally {
      setToggling(false);
    }
  };

  const deleteRunner = async (r: CIRunner) => {
    if (!confirm(`Remove runner ${r.id}?`)) return;
    const res = await fetch(`/api/v1/ci-runners/${r.id}${peerQuery(r.peer_id)}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Delete failed");
      return;
    }
    setSelected(null);
    await load();
  };

  return (
  <>
      <PageHeader section="ci-runners" />
      <div className="space-y-6 p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/60 bg-card p-4">
          <div className="space-y-1">
            <Label htmlFor="ci-feature" className="text-sm font-medium">
              Enable CI Runners
            </Label>
            <p className="text-[11px] text-muted-foreground max-w-xl">
              When off, no agent containers or background reconciler run. Credentials stay in your encrypted blueprint.
            </p>
          </div>
          <Switch
            id="ci-feature"
            checked={feature?.enabled ?? false}
            onCheckedChange={toggleFeature}
            disabled={featureLoading || feature === null || toggling}
          />
        </div>

        {feature === null && featureError ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            <span>Unable to load CI Runners status ({featureError}).</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : featureLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : !feature?.enabled ? (
          <p className="text-sm text-muted-foreground">Turn on CI Runners to add GitHub, GitLab, or Buildkite agents.</p>
        ) : loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : (
          <>
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="size-4 mr-1" />
                Add runner
              </Button>
            </div>
            {runners.length === 0 ? (
              <p className="text-sm text-muted-foreground">No runners yet.</p>
            ) : (
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2 font-medium">Runner</th>
                    <th className="pb-2 font-medium">Provider</th>
                    <th className="pb-2 font-medium">Host</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 w-10" />
                  </tr>
                </thead>
                <tbody>
                  {runners.map((r) => (
                    <tr
                      key={r.peer_id ? `${r.peer_id}:${r.id}` : r.id}
                      className="border-b border-border/40 cursor-pointer hover:bg-muted/40"
                      onClick={() => setSelected(r)}
                    >
                      <td className="py-3 font-medium">{r.id}</td>
                      <td className="py-3">{providerLabel(r.provider)}</td>
                      <td className="py-3">
                        {r.remote ? (
                          <span className="text-muted-foreground">Remote · {federatedPeerLabel(r)}</span>
                        ) : (
                          "This machine"
                        )}
                      </td>
                      <td className="py-3">
                        <Badge variant={r.status.state === "waiting_for_jobs" ? "success" : "outline"}>
                          {r.status.state}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-8"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteRunner(r);
                          }}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      <AddCIRunnerDialog open={addOpen} onOpenChange={setAddOpen} peers={peers} onCreated={load} />

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          {selected ? (
            <>
              <SheetHeader>
                <SheetTitle>{selected.id}</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-4 text-[13px]">
                <p className="text-muted-foreground">{providerLabel(selected.provider)}</p>
                {selected.status.message ? (
                  <p className="text-[11px] text-muted-foreground">{selected.status.message}</p>
                ) : null}
                <CIRunnerSnippets runner={selected} />
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
  </>
  );
}