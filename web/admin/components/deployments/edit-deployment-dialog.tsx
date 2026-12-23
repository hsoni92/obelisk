"use client";

import { useEffect, useState } from "react";
import { Plus, Save, Trash2, Zap } from "lucide-react";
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
import { toast } from "@/lib/toast";
import { apiError, peerQuery, type Deployment, type EnvVar, type UpdatePolicy } from "./types";

export function EditDeploymentDialog({
  deployment,
  open,
  onOpenChange,
  onSaved,
}: {
  deployment: Deployment;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (redeploy: boolean) => void;
}) {
  const [tag, setTag] = useState(deployment.tag ?? "latest");
  const [policy, setPolicy] = useState<UpdatePolicy>(deployment.update_policy ?? "auto_digest");
  const [healthPath, setHealthPath] = useState(deployment.health_check_path ?? "/health");
  const [openAPIPath, setOpenAPIPath] = useState(deployment.openapi_path ?? "");
  const [hibernateEnabled, setHibernateEnabled] = useState(Boolean(deployment.hibernate_enabled));
  const [hibernateIdleSeconds, setHibernateIdleSeconds] = useState(
    String(deployment.hibernate_idle_seconds && deployment.hibernate_idle_seconds > 0 ? deployment.hibernate_idle_seconds : 300)
  );
  const [envVars, setEnvVars] = useState<EnvVar[]>(
    deployment.env_vars ? deployment.env_vars.map((e) => ({ ...e })) : []
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTag(deployment.tag ?? "latest");
    setPolicy(deployment.update_policy ?? "auto_digest");
    setHealthPath(deployment.health_check_path ?? "/health");
    setOpenAPIPath(deployment.openapi_path ?? "");
    setHibernateEnabled(Boolean(deployment.hibernate_enabled));
    setHibernateIdleSeconds(
      String(deployment.hibernate_idle_seconds && deployment.hibernate_idle_seconds > 0 ? deployment.hibernate_idle_seconds : 300)
    );
    setEnvVars(deployment.env_vars ? deployment.env_vars.map((e) => ({ ...e })) : []);
  }, [open, deployment]);

  const handleSave = async (redeploy: boolean) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}${peerQuery(deployment)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tag: tag.trim() || "latest",
          update_policy: policy,
          health_check_path: healthPath.trim(),
          openapi_path: openAPIPath.trim(),
          hibernate_enabled: hibernateEnabled,
          hibernate_idle_seconds: Math.max(10, Number.parseInt(hibernateIdleSeconds, 10) || 300),
          env_vars: envVars.filter((e) => e.key.trim() !== ""),
        }),
      });
      if (!res.ok) {
        toast.error("Failed to update deployment", await apiError(res, "Could not save changes"));
        return;
      }
      toast.success(redeploy ? "Saved — redeploy triggered" : "Deployment settings saved");
      onSaved(redeploy);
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
              <select
                value={policy}
                onChange={(e) => setPolicy(e.target.value as UpdatePolicy)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="auto_digest">Auto-update (digest)</option>
                <option value="semver">Semver</option>
                <option value="manual">Manual</option>
              </select>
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

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Environment variables</span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => setEnvVars((prev) => [...prev, { key: "", value: "" }])}
              >
                <Plus className="size-3.5" /> Add var
              </Button>
            </div>
            {envVars.length === 0 ? (
              <p className="rounded-lg bg-muted/50 p-2.5 text-xs text-muted-foreground">
                No environment overrides. Image defaults will be used.
              </p>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {envVars.map((ev, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <Input
                      value={ev.key}
                      onChange={(e) =>
                        setEnvVars((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                        )
                      }
                      placeholder="KEY"
                      className="h-8 font-mono text-xs"
                    />
                    <Input
                      value={ev.value ?? ""}
                      onChange={(e) =>
                        setEnvVars((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                        )
                      }
                      placeholder="value"
                      className="h-8 font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-2 text-destructive hover:text-destructive"
                      onClick={() => setEnvVars((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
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
