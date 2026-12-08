"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface RegistryCredential {
  id: string;
  name: string;
  provider: "dockerhub" | "ghcr";
  username: string;
  created_at: string;
}

interface PortMapping {
  host_port: number;
  container_port: number;
  protocol?: string;
}

interface EnvVar {
  key: string;
  value?: string;
  secret_ref?: string;
}

interface Deployment {
  id: string;
  name: string;
  project_id?: string;
  registry_credential_id?: string;
  image: string;
  tag: string;
  current_digest?: string;
  update_policy: "auto_digest" | "semver" | "manual";
  health_check_path?: string;
  ports?: PortMapping[];
  env_vars?: EnvVar[];
  auto_expose: boolean;
  status: string;
  last_error?: string;
  last_checked_at?: string;
  last_updated_at?: string;
}

interface RolloutEvent {
  id: string;
  from_digest?: string;
  to_digest: string;
  trigger: string;
  status: string;
  error?: string;
  timestamp: string;
}

const STATUS_VARIANT: Record<string, "default" | "success" | "warning" | "info" | "outline"> = {
  running: "success",
  updating: "info",
  update_available: "warning",
  rolled_back: "outline",
  failed: "warning",
  stopped: "outline",
};

export default function DeploymentsPage() {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [registries, setRegistries] = useState<RegistryCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [showCreate, setShowCreate] = useState(false);
  const [showRegistries, setShowRegistries] = useState(false);
  const [selected, setSelected] = useState<Deployment | null>(null);
  const [rollouts, setRollouts] = useState<RolloutEvent[]>([]);
  const [logs, setLogs] = useState<string>("");

  // Registry form
  const [regName, setRegName] = useState("");
  const [regProvider, setRegProvider] = useState<"ghcr" | "dockerhub">("ghcr");
  const [regUser, setRegUser] = useState("");
  const [regToken, setRegToken] = useState("");

  // Deployment form
  const [depName, setDepName] = useState("");
  const [depRegId, setDepRegId] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [depImage, setDepImage] = useState("");
  const [depTag, setDepTag] = useState("latest");
  const [depPolicy, setDepPolicy] = useState<"auto_digest" | "semver" | "manual">("auto_digest");
  const [depHealthPath, setDepHealthPath] = useState("/healthz");
  const [depHostPort, setDepHostPort] = useState("18080");
  const [depContainerPort, setDepContainerPort] = useState("8080");
  const [depEnvText, setDepEnvText] = useState("");
  const [depAutoExpose, setDepAutoExpose] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dRes, rRes] = await Promise.all([
        fetch("/api/v1/deployments"),
        fetch("/api/v1/deployments/registries"),
      ]);
      if (dRes.ok) {
        const dJson = await dRes.json();
        setDeployments(dJson.deployments ?? []);
      }
      if (rRes.ok) {
        const rJson = await rRes.json();
        setRegistries(rJson.registries ?? []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load deployments");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const needsPoll =
      deployments.some((d) => d.status === "updating") || selected?.status === "updating";
    if (!needsPoll) return;
    const id = setInterval(() => {
      void loadAll();
      if (selected) {
        void openDetails(selected);
      }
    }, 4000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh while rollout in flight
  }, [deployments.map((d) => d.status).join(","), selected?.id, selected?.status]);

  const handleResolveRegistry = async () => {
    if (!regToken) return;
    const res = await fetch("/api/v1/deployments/registries/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: regProvider,
        username: regUser,
        token: regToken,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.username && !regUser) setRegUser(data.username);
      if (!regName && (data.username || regUser)) {
        setRegName(`${regProvider} (${data.username || regUser})`);
      }
    }
  };

  const handleCreateRegistry = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/v1/deployments/registries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: regName,
        provider: regProvider,
        username: regUser,
        token: regToken,
      }),
    });
    if (res.ok) {
      setRegName("");
      setRegUser("");
      setRegToken("");
      await loadAll();
    }
  };

  const handleDeleteRegistry = async (id: string) => {
    await fetch(`/api/v1/deployments/registries/${id}`, { method: "DELETE" });
    await loadAll();
  };

  const onSelectRegistry = async (regId: string) => {
    setDepRegId(regId);
    setImages([]);
    setTags([]);
    if (!regId) return;
    const res = await fetch(`/api/v1/deployments/registries/${regId}/images`);
    if (res.ok) {
      const data = await res.json();
      setImages(data.images ?? []);
    }
  };

  const onSelectImage = async (img: string) => {
    setDepImage(img);
    setTags([]);
    if (!depRegId || !img) return;
    const res = await fetch(
      `/api/v1/deployments/registries/${depRegId}/tags?image=${encodeURIComponent(img)}`
    );
    if (res.ok) {
      const data = await res.json();
      setTags(data.tags ?? []);
    }
  };

  const onInspectImage = async () => {
    if (!depRegId || !depImage) return;
    const res = await fetch(
      `/api/v1/deployments/registries/${depRegId}/inspect?image=${encodeURIComponent(depImage)}&tag=${encodeURIComponent(depTag)}`
    );
    if (res.ok) {
      const data = await res.json();
      if (data.exposed_ports?.length) {
        setDepContainerPort(String(data.exposed_ports[0]));
        setDepHostPort(String(data.exposed_ports[0]));
      }
      if (data.env_keys?.length && !depEnvText.trim()) {
        setDepEnvText(data.env_keys.map((k: string) => `${k}=`).join("\n"));
      }
    }
  };

  const handleCreateDeployment = async (e: React.FormEvent) => {
    e.preventDefault();
    const env_vars: EnvVar[] = depEnvText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => {
        const idx = l.indexOf("=");
        const key = l.slice(0, idx).trim();
        const val = l.slice(idx + 1).trim();
        if (val.startsWith("secret:")) {
          return { key, secret_ref: val.slice("secret:".length) };
        }
        return { key, value: val };
      });

    const res = await fetch("/api/v1/deployments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: depName,
        registry_credential_id: depRegId || undefined,
        image: depImage,
        tag: depTag || "latest",
        update_policy: depPolicy,
        health_check_path: depHealthPath,
        auto_expose: depAutoExpose,
        ports:
          depHostPort && depContainerPort
            ? [{ host_port: Number(depHostPort), container_port: Number(depContainerPort) }]
            : [],
        env_vars,
      }),
    });
    if (res.ok) {
      setShowCreate(false);
      setDepName("");
      setDepImage("");
      setDepEnvText("");
      await loadAll();
    } else {
      const body = await res.json().catch(() => ({}));
      setError(typeof body.error === "string" ? body.error : "Failed to create deployment");
    }
  };

  const openDetails = async (dep: Deployment) => {
    setSelected(dep);
    setLogs("");
    const [dRes, lRes] = await Promise.all([
      fetch(`/api/v1/deployments/${dep.id}`),
      fetch(`/api/v1/deployments/${dep.id}/logs`),
    ]);
    if (dRes.ok) {
      const data = await dRes.json();
      setSelected(data.deployment);
      setRollouts(data.rollouts ?? []);
    }
    if (lRes.ok) {
      const lData = await lRes.json();
      setLogs(lData.logs ?? "");
    }
  };

  const triggerAction = async (id: string, action: "check" | "update" | "rollback") => {
    const res = await fetch(`/api/v1/deployments/${id}/${action}`, { method: "POST" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(typeof body.error === "string" ? body.error : `Deployment ${action} failed`);
    }
    await loadAll();
    if (selected?.id === id) {
      const refreshed = deployments.find((d) => d.id === id);
      await openDetails(refreshed ?? selected);
    }
  };

  const handleDeleteDeployment = async (id: string) => {
    await fetch(`/api/v1/deployments/${id}`, { method: "DELETE" });
    if (selected?.id === id) setSelected(null);
    await loadAll();
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Deployments</h1>
          <p className="text-sm text-muted-foreground">
            Auto-updating Docker containers with 5m registry polling, health-check &amp; swap, and 1-click rollback.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setShowRegistries(true)}>
            Registry Credentials ({registries.length})
          </Button>
          <Button onClick={() => setShowCreate(true)}>New Deployment</Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="rounded-lg border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Image &amp; Tag</th>
                <th className="px-4 py-3">Digest</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last issue</th>
                <th className="px-4 py-3">Policy</th>
                <th className="px-4 py-3">Auto-Expose</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Loading deployments...
                  </td>
                </tr>
              ) : deployments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    No deployments yet. Add a registry credential or create your first deployment.
                  </td>
                </tr>
              ) : (
                deployments.map((d) => (
                  <tr
                    key={d.id}
                    className="border-b last:border-0 hover:bg-muted/30 cursor-pointer"
                    onClick={() => void openDetails(d)}
                  >
                    <td className="px-4 py-3 font-medium">{d.name}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {d.image}:{d.tag}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                      {d.current_digest ? d.current_digest.slice(0, 19) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={STATUS_VARIANT[d.status] ?? "outline"}>{d.status}</Badge>
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      {d.last_error ? (
                        <p className="text-xs text-destructive line-clamp-2 whitespace-pre-wrap font-mono">
                          {d.last_error.split("\n")[0]}
                        </p>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">{d.update_policy}</td>
                    <td className="px-4 py-3 text-xs">{d.auto_expose ? "Enabled" : "Internal"}</td>
                    <td className="px-4 py-3 text-right space-x-2" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="outline" onClick={() => void triggerAction(d.id, "check")}>
                        Check
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void triggerAction(d.id, "rollback")}>
                        Rollback
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => void handleDeleteDeployment(d.id)}>
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showRegistries && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-lg border bg-background p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Registry Credentials</h2>
              <Button variant="outline" size="sm" onClick={() => setShowRegistries(false)}>
                Close
              </Button>
            </div>
            <form onSubmit={handleCreateRegistry} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder="Label (optional, auto-filled)"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                />
                <Select
                  value={regProvider}
                  onValueChange={(v) => setRegProvider(v as "ghcr" | "dockerhub")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ghcr">GHCR (ghcr.io)</SelectItem>
                    <SelectItem value="dockerhub">Docker Hub</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder={regProvider === "ghcr" ? "Username (auto-fetched from PAT)" : "Username"}
                  value={regUser}
                  onChange={(e) => setRegUser(e.target.value)}
                  required={regProvider === "dockerhub"}
                />
                <input
                  type="password"
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder="PAT / Access Token"
                  value={regToken}
                  onChange={(e) => setRegToken(e.target.value)}
                  onBlur={() => void handleResolveRegistry()}
                  required
                />
              </div>
              <Button type="submit" size="sm">
                Save Registry Credential
              </Button>
            </form>
            <div className="divide-y rounded border">
              {registries.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">No saved registries.</p>
              ) : (
                registries.map((r) => (
                  <div key={r.id} className="flex items-center justify-between p-3 text-sm">
                    <div>
                      <span className="font-medium">{r.name}</span>{" "}
                      <span className="text-xs text-muted-foreground">
                        ({r.provider} · {r.username})
                      </span>
                    </div>
                    <Button size="sm" variant="destructive" onClick={() => void handleDeleteRegistry(r.id)}>
                      Remove
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-lg border bg-background p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">New Deployment</h2>
              <Button variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                Close
              </Button>
            </div>
            <form onSubmit={handleCreateDeployment} className="space-y-3">
              <input
                className="w-full rounded border px-3 py-2 text-sm bg-background"
                placeholder="Deployment Name (e.g. my-api)"
                value={depName}
                onChange={(e) => setDepName(e.target.value)}
                required
              />
              <Select
                value={depRegId || "__public__"}
                onValueChange={(v) => void onSelectRegistry(v === "__public__" ? "" : v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Public / No Registry Credential" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__public__">Public / No Registry Credential</SelectItem>
                  {registries.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name} ({r.provider})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {images.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <Select
                      value={depImage}
                      onValueChange={(v) => void onSelectImage(v)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select image..." />
                      </SelectTrigger>
                      <SelectContent>
                        {images.map((img) => (
                          <SelectItem key={img} value={img}>
                            {img}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Select value={depTag} onValueChange={setDepTag}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Tag" />
                    </SelectTrigger>
                    <SelectContent>
                      {tags.length > 0 ? (
                        tags.map((t) => (
                          <SelectItem key={t} value={t}>
                            {t}
                          </SelectItem>
                        ))
                      ) : (
                        <SelectItem value="latest">latest</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <input
                    className="col-span-2 rounded border px-3 py-2 text-sm bg-background"
                    placeholder="Image (e.g. ghcr.io/org/app)"
                    value={depImage}
                    onChange={(e) => setDepImage(e.target.value)}
                    required
                  />
                  <input
                    className="rounded border px-3 py-2 text-sm bg-background"
                    placeholder="Tag (latest)"
                    value={depTag}
                    onChange={(e) => setDepTag(e.target.value)}
                  />
                </div>
              )}

              {depRegId && depImage && (
                <Button type="button" size="sm" variant="outline" onClick={() => void onInspectImage()}>
                  Auto-Detect Ports &amp; Env Keys
                </Button>
              )}

              <div className="grid grid-cols-3 gap-2">
                <input
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder="Host Port"
                  value={depHostPort}
                  onChange={(e) => setDepHostPort(e.target.value)}
                />
                <input
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder="Container Port"
                  value={depContainerPort}
                  onChange={(e) => setDepContainerPort(e.target.value)}
                />
                <input
                  className="rounded border px-3 py-2 text-sm bg-background"
                  placeholder="Health Path (/healthz)"
                  value={depHealthPath}
                  onChange={(e) => setDepHealthPath(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 items-center">
                <Select
                  value={depPolicy}
                  onValueChange={(v) => setDepPolicy(v as "auto_digest" | "semver" | "manual")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto_digest">Auto-Update (Digest)</SelectItem>
                    <SelectItem value="semver">Semver</SelectItem>
                    <SelectItem value="manual">Manual / Notify Only</SelectItem>
                  </SelectContent>
                </Select>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={depAutoExpose}
                    onChange={(e) => setDepAutoExpose(e.target.checked)}
                  />
                  Auto-Expose via Project
                </label>
              </div>

              <textarea
                className="w-full rounded border px-3 py-2 text-xs font-mono bg-background"
                rows={4}
                placeholder={"ENV vars (.env format, or KEY=secret:my_secret_name)"}
                value={depEnvText}
                onChange={(e) => setDepEnvText(e.target.value)}
              />

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit">Deploy</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-lg border bg-background p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">{selected.name}</h2>
                <p className="text-xs font-mono text-muted-foreground">
                  {selected.image}:{selected.tag}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
            {selected.last_error && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-2">
                <p className="text-sm font-medium text-destructive">Rollout failed</p>
                <pre className="text-xs text-destructive whitespace-pre-wrap font-mono max-h-48 overflow-y-auto">
                  {selected.last_error ?? "See rollout history below for details."}
                </pre>
              </div>
            )}
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void triggerAction(selected.id, "check")}>
                Check Now
              </Button>
              <Button size="sm" variant="outline" onClick={() => void triggerAction(selected.id, "update")}>
                Update Now
              </Button>
              <Button size="sm" variant="outline" onClick={() => void triggerAction(selected.id, "rollback")}>
                Rollback to Previous
              </Button>
            </div>
            <div>
              <h3 className="text-sm font-medium mb-2">Rollout History</h3>
              <div className="divide-y rounded border text-xs">
                {rollouts.length === 0 ? (
                  <p className="p-3 text-muted-foreground">No rollout events recorded yet.</p>
                ) : (
                  rollouts.map((r) => (
                    <div key={r.id} className="p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium">{r.trigger}</span> ·{" "}
                          <span className="font-mono">{r.to_digest.slice(0, 16)}</span>
                          <span className="text-muted-foreground"> · {new Date(r.timestamp).toLocaleString()}</span>
                        </div>
                        <Badge variant={r.status === "failed" ? "warning" : "outline"}>{r.status}</Badge>
                      </div>
                      {r.error && (
                        <pre className="rounded border border-destructive/30 bg-destructive/5 p-2 text-destructive whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                          {r.error}
                        </pre>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
            {logs && (
              <div>
                <h3 className="text-sm font-medium mb-2">Container Logs</h3>
                <pre className="rounded border bg-muted/40 p-3 text-xs overflow-x-auto max-h-48">{logs}</pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
