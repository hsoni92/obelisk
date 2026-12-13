"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StateStatus } from "@/components/ui/status-dot";

type Guardrails = {
  max_concurrent: number;
  default_ttl_minutes: number;
  max_ttl_minutes: number;
  pool_cpu_limit: string;
  pool_memory_limit: string;
  per_sandbox_cpu_limit: string;
  per_sandbox_memory_limit: string;
};

type SandboxItem = {
  id: string;
  image: string;
  status: string;
  created_at: string;
  ttl_minutes: number;
  ttl_left_seconds: number;
  cpu: string;
  memory: string;
};

type SandboxesResponse = {
  enabled: boolean;
  endpoint: string;
  api_key: string;
  guardrails: Guardrails;
  pool: {
    active_count: number;
    max_concurrent: number;
  };
  sandboxes: SandboxItem[];
};

const PRESET_IMAGES = [
  { label: "Python 3.12", value: "python:3.12-slim" },
  { label: "Node 22", value: "node:22-slim" },
  { label: "Ubuntu 24.04", value: "ubuntu:24.04" },
];

export default function SandboxesPage() {
  const [data, setData] = useState<SandboxesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [enabling, setEnabling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sdkTab, setSdkTab] = useState<"cli" | "python" | "ts">("cli");
  const [showLaunch, setShowLaunch] = useState(false);
  const [launchImage, setLaunchImage] = useState("python:3.12-slim");
  const [launchTTL, setLaunchTTL] = useState(10);
  const [launching, setLaunching] = useState(false);
  const [logsFor, setLogsFor] = useState<{ id: string; text: string } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [guardrailsDraft, setGuardrailsDraft] = useState<Guardrails | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/sandboxes", { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const json: SandboxesResponse = await res.json();
      setData(json);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load sandboxes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load]);

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    setLaunching(true);
    try {
      const res = await fetch("/api/v1/sandboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: launchImage, ttl_minutes: launchTTL }),
      });
      if (!res.ok) throw new Error(await res.text());
      setShowLaunch(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Launch failed");
    } finally {
      setLaunching(false);
    }
  }

  async function handleKill(id: string) {
    try {
      const res = await fetch(`/api/v1/sandboxes/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await res.text());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kill failed");
    }
  }

  async function handleViewLogs(id: string) {
    try {
      const res = await fetch(`/api/v1/sandboxes/${encodeURIComponent(id)}/logs`);
      if (!res.ok) throw new Error(await res.text());
      const json = await res.json();
      setLogsFor({ id, text: json.logs || "(no output yet)" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch logs");
    }
  }

  async function handleSaveGuardrails(e: React.FormEvent) {
    e.preventDefault();
    if (!guardrailsDraft) return;
    try {
      const res = await fetch("/api/v1/sandboxes/guardrails", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(guardrailsDraft),
      });
      if (!res.ok) throw new Error(await res.text());
      setShowSettings(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save guardrails");
    }
  }

  async function enableOpenSandbox() {
    setEnabling(true);
    try {
      const res = await fetch("/api/v1/sandboxes/enable", { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to enable OpenSandbox");
    } finally {
      setEnabling(false);
    }
  }

  if (loading && !data) {
    return <div className="p-6 text-sm text-muted-foreground">Loading sandboxes...</div>;
  }

  if (data && !data.enabled) {
    return (
      <div className="p-6 max-w-2xl space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
            {error}
          </div>
        )}
        <div className="rounded-lg border p-6 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold">OpenSandbox is disabled</h2>
            <p className="text-sm text-muted-foreground">
              Enable OpenSandbox to deploy <code className="font-mono">opensandbox-server</code> on k3s and run ephemeral container workloads and agent CLIs.
            </p>
          </div>
          <Button onClick={enableOpenSandbox} disabled={enabling}>
            {enabling ? "Enabling OpenSandbox..." : "Enable OpenSandbox"}
          </Button>
        </div>
      </div>
    );
  }

  const endpoint = data?.endpoint || "http://localhost:8080";
  const apiKey = data?.api_key || "<api-key>";

  return (
    <div className="p-6 space-y-6">
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Pool Vitals Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-6 text-sm">
          <div>
            <span className="text-muted-foreground">Active Pool: </span>
            <span className="font-semibold">
              {data?.pool.active_count ?? 0} / {data?.pool.max_concurrent ?? 5}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground">Pool Cap: </span>
            <span className="font-mono">
              {data?.guardrails.pool_cpu_limit} vCPU · {data?.guardrails.pool_memory_limit}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground">Default TTL: </span>
            <span className="font-mono">{data?.guardrails.default_ttl_minutes}m</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (data) setGuardrailsDraft(data.guardrails);
              setShowSettings(true);
            }}
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
          >
            Guardrails
          </button>
          <button
            type="button"
            onClick={() => setShowLaunch(true)}
            className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground hover:opacity-90"
          >
            + Launch Sandbox
          </button>
        </div>
      </div>

      {/* Active Sandboxes Table */}
      <div className="rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="text-sm font-medium">Sandboxes</span>
          <span className="text-xs text-muted-foreground">
            {data?.sandboxes?.length ?? 0} active
          </span>
        </div>
        {!data?.sandboxes?.length ? (
          <div className="p-6 text-sm text-muted-foreground">
            No active sandboxes. Launch one above or connect via <code className="font-mono">osb</code> CLI / SDK.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">Instance</th>
                  <th className="px-4 py-2.5">Image</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">TTL Left</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.sandboxes.map((sb) => (
                  <tr key={sb.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs font-medium">{sb.id}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant="outline" className="font-mono text-xs">
                        {sb.image}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      <StateStatus
                        state={sb.status.toLowerCase() === "running" ? "running" : "pending"}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {Math.floor(sb.ttl_left_seconds / 60)}m {sb.ttl_left_seconds % 60}s
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleViewLogs(sb.id)}
                      >
                        Logs
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => handleKill(sb.id)}
                      >
                        Kill
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Connection & SDK Card */}
      <div className="rounded-lg border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">Connection &amp; SDK</div>
          <div className="flex gap-1 text-xs">
            {(["cli", "python", "ts"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setSdkTab(tab)}
                className={`rounded px-2.5 py-1 border ${
                  sdkTab === tab ? "bg-muted font-medium" : "text-muted-foreground"
                }`}
              >
                {tab === "cli" ? "osb CLI" : tab === "python" ? "Python SDK" : "TypeScript SDK"}
              </button>
            ))}
          </div>
        </div>
        <pre className="overflow-x-auto rounded bg-muted/50 p-3 text-xs font-mono">
          {sdkTab === "cli" &&
            `osb config set connection.domain ${endpoint}\nosb config set connection.api_key ${apiKey}\nosb sandbox create --image python:3.12-slim --timeout 10m`}
          {sdkTab === "python" &&
            `from opensandbox import Sandbox\nfrom opensandbox.config import ConnectionConfig\n\nsandbox = await Sandbox.create(\n    "python:3.12-slim",\n    connection_config=ConnectionConfig(domain="${endpoint}", api_key="${apiKey}"),\n)`}
          {sdkTab === "ts" &&
            `import { Sandbox } from "@opensandbox/sdk";\n\nconst sandbox = await Sandbox.create("python:3.12-slim", {\n  domain: "${endpoint}",\n  apiKey: "${apiKey}",\n});`}
        </pre>
      </div>

      {/* Launch Modal */}
      {showLaunch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleLaunch} className="w-full max-w-md rounded-lg border bg-background p-6 space-y-4">
            <h3 className="text-base font-semibold">Launch Ephemeral Sandbox</h3>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Image</label>
              <input
                value={launchImage}
                onChange={(e) => setLaunchImage(e.target.value)}
                className="w-full rounded border bg-background px-3 py-1.5 text-sm font-mono"
                required
              />
              <div className="flex flex-wrap gap-1 pt-1">
                {PRESET_IMAGES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setLaunchImage(p.value)}
                    className="rounded border px-2 py-0.5 text-xs hover:bg-muted"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">TTL (minutes)</label>
              <input
                type="number"
                min={1}
                max={data?.guardrails.max_ttl_minutes ?? 60}
                value={launchTTL}
                onChange={(e) => setLaunchTTL(Number(e.target.value))}
                className="w-full rounded border bg-background px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLaunch(false)}
                className="rounded border px-3 py-1.5 text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={launching}
                className="rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground"
              >
                {launching ? "Launching..." : "Launch"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Logs Drawer */}
      {logsFor && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
          <div className="w-full max-w-xl bg-background border-l p-6 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-sm font-semibold">Logs: {logsFor.id}</h3>
              <button
                type="button"
                onClick={() => setLogsFor(null)}
                className="rounded border px-2 py-1 text-xs"
              >
                Close
              </button>
            </div>
            <pre className="flex-1 overflow-auto rounded bg-muted/50 p-3 text-xs font-mono whitespace-pre-wrap">
              {logsFor.text}
            </pre>
          </div>
        </div>
      )}

      {/* Guardrails Settings Modal */}
      {showSettings && guardrailsDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleSaveGuardrails} className="w-full max-w-md rounded-lg border bg-background p-6 space-y-4">
            <h3 className="text-base font-semibold">Sandbox Guardrails</h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Max Concurrent</span>
                <input
                  type="number"
                  min={1}
                  value={guardrailsDraft.max_concurrent}
                  onChange={(e) =>
                    setGuardrailsDraft({ ...guardrailsDraft, max_concurrent: Number(e.target.value) })
                  }
                  className="w-full rounded border bg-background px-2 py-1"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Default TTL (min)</span>
                <input
                  type="number"
                  min={1}
                  value={guardrailsDraft.default_ttl_minutes}
                  onChange={(e) =>
                    setGuardrailsDraft({ ...guardrailsDraft, default_ttl_minutes: Number(e.target.value) })
                  }
                  className="w-full rounded border bg-background px-2 py-1"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Max TTL (min)</span>
                <input
                  type="number"
                  min={1}
                  value={guardrailsDraft.max_ttl_minutes}
                  onChange={(e) =>
                    setGuardrailsDraft({ ...guardrailsDraft, max_ttl_minutes: Number(e.target.value) })
                  }
                  className="w-full rounded border bg-background px-2 py-1"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Pool Memory Cap</span>
                <input
                  value={guardrailsDraft.pool_memory_limit}
                  onChange={(e) =>
                    setGuardrailsDraft({ ...guardrailsDraft, pool_memory_limit: e.target.value })
                  }
                  className="w-full rounded border bg-background px-2 py-1 font-mono"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded border px-3 py-1.5 text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
