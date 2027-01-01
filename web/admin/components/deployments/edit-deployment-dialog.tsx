"use client";

import { useEffect, useState } from "react";
import { Save, Zap } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/lib/toast";
import {
  EnvConfigurator,
  envEntriesToVars,
  envVarsToEntries,
  type EnvEntry,
} from "./env-configurator";
import { apiError, peerQuery, type Deployment, type UpdatePolicy } from "./types";

export function EditDeploymentDialog({
  deployment,
  open,
  onOpenChange,
  onSaved,
}: {
  deployment: Deployment;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState(deployment.kind?.trim() || "default");
  const [tag, setTag] = useState(deployment.tag ?? "latest");
  const [policy, setPolicy] = useState<UpdatePolicy>(deployment.update_policy ?? "auto_digest");
  const [healthPath, setHealthPath] = useState(deployment.health_check_path ?? "/health");
  const [openAPIPath, setOpenAPIPath] = useState(deployment.openapi_path ?? "");
  const [hibernateEnabled, setHibernateEnabled] = useState(Boolean(deployment.hibernate_enabled));
  const [hibernateIdleSeconds, setHibernateIdleSeconds] = useState(
    String(deployment.hibernate_idle_seconds && deployment.hibernate_idle_seconds > 0 ? deployment.hibernate_idle_seconds : 300)
  );
  const [memoryLimitMB, setMemoryLimitMB] = useState(
    deployment.memory_limit_mb && deployment.memory_limit_mb > 0 ? String(deployment.memory_limit_mb) : ""
  );
  const [cpuLimit, setCpuLimit] = useState(
    deployment.cpu_limit && deployment.cpu_limit > 0 ? String(deployment.cpu_limit) : ""
  );
  const [envEntries, setEnvEntries] = useState<EnvEntry[]>(() =>
    envVarsToEntries(deployment.env_vars ?? [])
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(deployment.kind?.trim() || "default");
    setTag(deployment.tag ?? "latest");
    setPolicy(deployment.update_policy ?? "auto_digest");
    setHealthPath(deployment.health_check_path ?? "/health");
    setOpenAPIPath(deployment.openapi_path ?? "");
    setHibernateEnabled(Boolean(deployment.hibernate_enabled));
    setHibernateIdleSeconds(
      String(deployment.hibernate_idle_seconds && deployment.hibernate_idle_seconds > 0 ? deployment.hibernate_idle_seconds : 300)
    );
    setMemoryLimitMB(
      deployment.memory_limit_mb && deployment.memory_limit_mb > 0 ? String(deployment.memory_limit_mb) : ""
    );
    setCpuLimit(
      deployment.cpu_limit && deployment.cpu_limit > 0 ? String(deployment.cpu_limit) : ""
    );
    setEnvEntries(envVarsToEntries(deployment.env_vars ?? []));
  }, [open, deployment]);

  const handleSave = async (redeploy: boolean) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}${peerQuery(deployment)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: kind.trim() || "default",
          tag: tag.trim() || "latest",
          update_policy: policy,
          health_check_path: healthPath.trim(),
          openapi_path: openAPIPath.trim(),
          hibernate_enabled: hibernateEnabled,
          hibernate_idle_seconds: Math.max(10, Number.parseInt(hibernateIdleSeconds, 10) || 300),
          memory_limit_mb: memoryLimitMB.trim() ? Math.max(0, Number.parseInt(memoryLimitMB, 10) || 0) : 0,
          cpu_limit: cpuLimit.trim() ? Math.max(0, Number.parseFloat(cpuLimit) || 0) : 0,
          env_vars: envEntriesToVars(envEntries),
          redeploy,
        }),
      });
      if (!res.ok) {
        toast.error("Failed to update deployment", await apiError(res, "Could not save changes"));
        return;
      }
      toast.success(redeploy ? "Saved — redeploy started" : "Deployment settings saved");
      onSaved();
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit {deployment.name}</DialogTitle>
          <DialogDescription className="font-mono text-xs">{deployment.image}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Kind</span>
            <span className="block text-[11px] text-muted-foreground">
              Included in project discovery JSON; multiple deployments may share the same kind.
            </span>
            <Input
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="h-8 font-mono text-xs"
              placeholder="default"
              spellCheck={false}
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Image tag</span>
              <Input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="h-8 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Update policy</span>
              <Select value={policy} onValueChange={(v) => setPolicy(v as UpdatePolicy)}>
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto_digest">Auto-update (digest)</SelectItem>
                  <SelectItem value="semver">Semver</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Health check path</span>
              <Input
                value={healthPath}
                onChange={(e) => setHealthPath(e.target.value)}
                placeholder="/health"
                className="h-8 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">OpenAPI path</span>
              <Input
                value={openAPIPath}
                onChange={(e) => setOpenAPIPath(e.target.value)}
                placeholder="/openapi.json"
                className="h-8 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Memory limit (MB)</span>
              <Input
                type="number"
                min={0}
                step={64}
                value={memoryLimitMB}
                onChange={(e) => setMemoryLimitMB(e.target.value)}
                placeholder="Unlimited"
                className="h-8 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">CPU limit (cores)</span>
              <Input
                type="number"
                min={0}
                step={0.25}
                value={cpuLimit}
                onChange={(e) => setCpuLimit(e.target.value)}
                placeholder="Unlimited"
                className="h-8 font-mono text-xs"
              />
            </label>
          </div>

          <div className="rounded-md border border-border/70 p-3 space-y-2">
            <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
              <span className="font-medium">Auto-Hibernate (freeze on idle)</span>
              <input
                type="checkbox"
                checked={hibernateEnabled}
                onChange={(e) => setHibernateEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
            </label>
            <p className="text-[11px] text-muted-foreground">
              Freezes the container (0% CPU, best-effort memory reclaim) after inactivity and wakes in milliseconds on the next request.
            </p>
            {hibernateEnabled && (
              <label className="flex items-center gap-2 text-xs pt-1">
                <span className="text-muted-foreground">Idle timeout (seconds)</span>
                <Input
                  type="number"
                  min={10}
                  value={hibernateIdleSeconds}
                  onChange={(e) => setHibernateIdleSeconds(e.target.value)}
                  className="h-7 w-24 font-mono text-xs"
                />
              </label>
            )}
          </div>

          <EnvConfigurator entries={envEntries} onChange={setEnvEntries} />
        </DialogBody>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => handleSave(false)}>
            <Save className="size-3.5" /> Save
          </Button>
          <Button size="sm" disabled={saving} onClick={() => handleSave(true)}>
            <Zap className="size-3.5" /> Save &amp; redeploy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
