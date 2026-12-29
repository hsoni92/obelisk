"use client";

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
import {
  parseReplicationFactor,
  ReplicationFactorSelect,
} from "@/components/backup/replication-factor-select";
import {
  normalizeRetentionPreset,
  type RetentionPresetId,
} from "@/components/backup/retention-preset-picker";
import { Field } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BACKUP_SCHEDULE_PRESETS } from "@/lib/backup-schedule-presets";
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
import { Input } from "@/components/ui/input";
import { useGetBackupConfigQuery } from "@/lib/api";
import { inUseProjects, isProjectLocked } from "@/lib/instance-lock";
import type { ServiceInstance } from "@/lib/types";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

export type ConfigureInstanceSave = {
  display_name?: string;
  locked?: boolean;
  unlock_confirm?: string;
  admin_ui?: { edge_enabled?: boolean };
  credentials?: ServiceInstance["credentials"];
  victorialogs?: {
    retention_period?: string;
    max_disk_space_usage_bytes?: string;
  };
  backup?: {
    enabled?: boolean;
    policy_override?: {
      schedule?: string;
      replication_factor?: number;
      retention_preset?: RetentionPresetId;
      data_retention_days?: number;
    };
    clear_policy_override?: boolean;
  };
};

export function ConfigureInstanceDialog({
  instance,
  open,
  onOpenChange,
  onSave,
}: {
  instance: ServiceInstance;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: ConfigureInstanceSave) => Promise<void>;
}) {
  const { data: globalBackup } = useGetBackupConfigQuery(undefined, {
    skip: !open,
  });
  const backupMeta = instance.deployment?.backup;
  const backupSupported = backupMeta?.supported ?? false;
  const effective = backupMeta?.policy;
  const adminMeta = instance.admin_ui;
  const adminCapable = adminMeta?.available ?? false;

  const [adminEdgeOn, setAdminEdgeOn] = useState(
    adminMeta?.edge_enabled ?? false,
  );
  const [backupOn, setBackupOn] = useState(
    backupMeta?.enabled ?? instance.backup?.enabled ?? true,
  );
  const [customPolicy, setCustomPolicy] = useState(
    effective?.overridden ?? false,
  );
  const [schedule, setSchedule] = useState(
    effective?.schedule ?? globalBackup?.policy.schedule ?? "0 3 * * *",
  );
  const [customCron, setCustomCron] = useState("");
  const [rf, setRf] = useState(
    String(
      effective?.replication_factor ??
        globalBackup?.policy.replication_factor ??
        1,
    ),
  );
  const [retentionPreset, setRetentionPreset] = useState<RetentionPresetId>(
    normalizeRetentionPreset(
      effective?.retention_preset ?? globalBackup?.policy.retention_preset,
    ),
  );
  const [retention, setRetention] = useState(
    String(
      effective?.data_retention_days ??
        globalBackup?.policy.data_retention_days ??
        14,
    ),
  );
  const [displayName, setDisplayName] = useState(
    instance.display_name?.trim() || "",
  );
  const [vlRetention, setVlRetention] = useState(
    instance.victorialogs?.retention_period ?? "7d",
  );
  const [vlDiskCap, setVlDiskCap] = useState(
    instance.victorialogs?.max_disk_space_usage_bytes ?? "2GiB",
  );
  const [lockOn, setLockOn] = useState(Boolean(instance.locked));
  const [unlockDialog, setUnlockDialog] = useState(false);
  const [unlockPhrase, setUnlockPhrase] = useState("");
  const projectLocked = isProjectLocked(instance);
  const projects = inUseProjects(instance);

  const scheduleIsPreset = useMemo(
    () => BACKUP_SCHEDULE_PRESETS.some((p) => p.value === schedule),
    [schedule],
  );

  useEffect(() => {
    if (!open) return;
    setDisplayName(instance.display_name?.trim() || "");
    setVlRetention(instance.victorialogs?.retention_period ?? "7d");
    setVlDiskCap(instance.victorialogs?.max_disk_space_usage_bytes ?? "2GiB");
    setLockOn(Boolean(instance.locked));
    setUnlockPhrase("");
    setUnlockDialog(false);
    setAdminEdgeOn(adminMeta?.edge_enabled ?? false);
    setBackupOn(backupMeta?.enabled ?? instance.backup?.enabled ?? true);
    const pol = backupMeta?.policy;
    const g = globalBackup?.policy;
    const scheduleOverride =
      !!g && !!pol && pol.schedule !== g.schedule;
    const retentionOverride =
      !!g &&
      !!pol &&
      normalizeRetentionPreset(pol.retention_preset) !==
        normalizeRetentionPreset(g.retention_preset);
    setCustomPolicy(scheduleOverride || retentionOverride);
    setSchedule(pol?.schedule ?? g?.schedule ?? "0 3 * * *");
    setRf(String(pol?.replication_factor ?? g?.replication_factor ?? 1));
    setRetentionPreset(
      normalizeRetentionPreset(pol?.retention_preset ?? g?.retention_preset),
    );
    setRetention(
      String(pol?.data_retention_days ?? g?.data_retention_days ?? 14),
    );
    if (
      pol?.schedule &&
      !BACKUP_SCHEDULE_PRESETS.some((p) => p.value === pol.schedule)
    ) {
      setCustomCron(pol.schedule);
      setSchedule("custom");
    } else {
      setCustomCron("");
    }
  }, [
    open,
    backupMeta,
    instance.backup?.enabled,
    instance.display_name,
    instance.victorialogs?.retention_period,
    instance.victorialogs?.max_disk_space_usage_bytes,
    adminMeta?.edge_enabled,
    globalBackup?.policy,
  ]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const patch: ConfigureInstanceSave = {};

    const trimmedName = displayName.trim();
    const priorName = instance.display_name?.trim() || "";
    if (trimmedName !== priorName) {
      patch.display_name = trimmedName;
    }

    if (
      adminCapable &&
      adminEdgeOn !== (adminMeta?.edge_enabled ?? false)
    ) {
      patch.admin_ui = { edge_enabled: adminEdgeOn };
    }

    if (backupSupported) {
      patch.backup = { enabled: backupOn };
      const g = globalBackup?.policy;
      const globalRf = g?.replication_factor ?? 1;
      const globalSchedule = g?.schedule ?? "0 3 * * *";
      const globalRetentionPreset = normalizeRetentionPreset(
        g?.retention_preset,
      );
      const globalRetention = g?.data_retention_days ?? 14;
      const destCount = globalBackup?.enabled_destination_count ?? 0;
      const instanceRf = parseReplicationFactor(rf, destCount);
      const resolvedSchedule =
        schedule === "custom" ? customCron.trim() : schedule.trim();
      const instanceRetention = Math.max(1, parseInt(retention, 10) || 14);

      const policyOverride: NonNullable<
        ConfigureInstanceSave["backup"]
      >["policy_override"] = {};
      if (backupOn && instanceRf !== globalRf) {
        policyOverride.replication_factor = instanceRf;
      }
      if (customPolicy) {
        const sched = resolvedSchedule || globalSchedule;
        if (sched !== globalSchedule) {
          policyOverride.schedule = sched;
        }
        if (retentionPreset !== globalRetentionPreset) {
          policyOverride.retention_preset = retentionPreset;
        }
        if (instanceRetention !== globalRetention) {
          policyOverride.data_retention_days = instanceRetention;
        }
      }
      if (Object.keys(policyOverride).length > 0) {
        patch.backup.policy_override = policyOverride;
      } else if (effective?.overridden) {
        patch.backup.clear_policy_override = true;
      }
    }

    const data = new FormData(e.currentTarget);
    const body: ServiceInstance["credentials"] = {};
    if (
      instance.type === "postgres" ||
      instance.type === "mysql" ||
      instance.type === "mongodb"
    ) {
      const username = String(data.get("username") || "").trim();
      const password = String(data.get("password") || "");
      if (username) body.username = username;
      if (password) body.password = password;
    } else if (instance.type === "redis") {
      const password = String(data.get("password") || "");
      if (password) body.password = password;
    } else if (instance.type === "rustfs") {
      const access_key = String(data.get("access_key") || "").trim();
      const secret_key = String(data.get("secret_key") || "");
      if (access_key) body.access_key = access_key;
      if (secret_key) body.secret_key = secret_key;
    } else if (instance.type === "qdrant") {
      const access_key = String(data.get("access_key") || "");
      if (access_key) body.access_key = access_key;
    } else if (instance.type === "browserless" || instance.type === "lightpanda") {
      const access_key = String(data.get("access_key") || "");
      if (access_key) body.access_key = access_key;
    } else if (instance.type === "searxng") {
      const secret_key = String(data.get("secret_key") || "");
      if (secret_key) body.secret_key = secret_key;
    } else if (instance.type === "redpanda") {
      const username = String(data.get("username") || "").trim();
      const password = String(data.get("password") || "");
      if (username) body.username = username;
      if (password) body.password = password;
    } else if (instance.type === "forgejo") {
      const username = String(data.get("username") || "").trim();
      const password = String(data.get("password") || "");
      const secret_key = String(data.get("secret_key") || "");
      if (username) body.username = username;
      if (password) body.password = password;
      if (secret_key) body.secret_key = secret_key;
    } else if (instance.type === "silverbullet") {
      const username = String(data.get("username") || "").trim();
      const password = String(data.get("password") || "");
      if (username) body.username = username;
      if (password) body.password = password;
    }
    if (Object.keys(body).length > 0) {
      patch.credentials = body;
    }

    if (instance.type === "victorialogs") {
      patch.victorialogs = {
        retention_period: vlRetention.trim() || "7d",
        max_disk_space_usage_bytes: vlDiskCap.trim() || "2GiB",
      };
    }

    const wasLocked = Boolean(instance.locked);
    if (lockOn !== wasLocked) {
      patch.locked = lockOn;
      if (!lockOn && wasLocked) {
        patch.unlock_confirm = "confirm";
      }
    }

    await onSave(patch);
    onOpenChange(false);
  }

  const globalRf = globalBackup?.policy.replication_factor ?? 1;
  const parsedRf = parseInt(rf, 10) || globalRf;
  const rfOverridesGlobal = parsedRf !== globalRf;
  const globalLine = globalBackup?.policy
    ? `Global default: RF ×${globalBackup.policy.replication_factor}, ${globalBackup.policy.schedule}, ${globalBackup.policy.data_retention_days}d retention`
    : "Global defaults load from DR policy.";

  return (
    <>
    <AlertDialog open={unlockDialog} onOpenChange={setUnlockDialog}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Unlock service?</AlertDialogTitle>
          <AlertDialogDescription>
            Termination will be allowed again after you save. Type{" "}
            <span className="font-mono">confirm</span> to unlock.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="px-6 pb-4">
          <Input
            value={unlockPhrase}
            onChange={(e) => setUnlockPhrase(e.target.value)}
            placeholder="confirm"
            autoComplete="off"
            aria-label="Unlock confirmation"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={() => {
              setUnlockPhrase("");
            }}
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={unlockPhrase.trim() !== "confirm"}
            onClick={(e) => {
              e.preventDefault();
              setLockOn(false);
              setUnlockPhrase("");
              setUnlockDialog(false);
            }}
          >
            Unlock
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={(e) => void submit(e)} className="contents">
          <DialogHeader>
            <DialogTitle>
              Configure — {instance.display_name || instance.id}
            </DialogTitle>
            <DialogDescription>
              Rename the display label anytime; the endpoint slug{" "}
              <span className="font-mono text-xs">{instance.id}</span> stays
              fixed so client URLs keep working. Credential changes apply on
              next reconcile. Backup policy overrides the DR page defaults for
              this instance only.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-3">
              <Field
                label="Display name"
                name="display_name"
                value={displayName}
                onChange={(e) => setDisplayName(e.currentTarget.value)}
                placeholder={instance.type}
                autoComplete="off"
              />
              <Label className="text-eyebrow">Credentials</Label>
              {(instance.type === "postgres" ||
                instance.type === "mysql" ||
                instance.type === "mongodb") && (
                <>
                  <Field
                    label="Username"
                    name="username"
                    defaultValue={instance.credentials.username}
                  />
                  <Field
                    label="Password"
                    name="password"
                    type="password"
                    placeholder="Leave blank to keep current"
                  />
                  <Field
                    label="Bootstrap database"
                    name="database"
                    defaultValue={
                      instance.credentials.database || "default"
                    }
                    placeholder="default (fixed at launch)"
                  />
                  <p className="text-metadata text-muted-foreground">
                    Additional databases are managed in the service details
                    view.
                  </p>
                </>
              )}
              {instance.type === "redis" && (
                <Field
                  label="Password"
                  name="password"
                  type="password"
                  placeholder="Leave blank to keep current"
                />
              )}
              {instance.type === "rustfs" && (
                <>
                  <Field
                    label="Access key"
                    name="access_key"
                    placeholder="Leave blank to keep current (copy from connection)"
                  />
                  <Field
                    label="Secret key"
                    name="secret_key"
                    type="password"
                    placeholder="Leave blank to keep current"
                  />
                </>
              )}
              {instance.type === "qdrant" && (
                <Field
                  label="API key"
                  name="access_key"
                  type="password"
                  placeholder="Leave blank to keep current"
                />
              )}
              {instance.type === "browserless" && (
                <Field
                  label="Access token"
                  name="access_key"
                  type="password"
                  placeholder="Leave blank to keep current"
                />
              )}
              {instance.type === "lightpanda" && (
                <Field
                  label="API key (LP_TOKEN)"
                  name="access_key"
                  type="password"
                  placeholder="Leave blank to keep current"
                />
              )}
              {instance.type === "searxng" && (
                <Field
                  label="Secret key"
                  name="secret_key"
                  type="password"
                  placeholder="Leave blank to keep current"
                />
              )}
              {instance.type === "redpanda" && (
                <>
                  <Field
                    label="SASL username"
                    name="username"
                    defaultValue={instance.credentials.username}
                  />
                  <Field
                    label="SASL password"
                    name="password"
                    type="password"
                    placeholder="Leave blank to keep current"
                  />
                </>
              )}
              {instance.type === "forgejo" && (
                <>
                  <Field
                    label="Admin username"
                    name="username"
                    defaultValue={instance.credentials.username || "obelisk"}
                  />
                  <Field
                    label="Admin password"
                    name="password"
                    type="password"
                    placeholder="Leave blank to keep current"
                  />
                  <Field
                    label="Secret key"
                    name="secret_key"
                    type="password"
                    placeholder="Leave blank to keep current (instance crypto)"
                  />
                </>
              )}
              {instance.type === "silverbullet" && (
                <>
                  <Field
                    label="Admin username"
                    name="username"
                    defaultValue={instance.credentials.username || "obelisk"}
                  />
                  <Field
                    label="Admin password"
                    name="password"
                    type="password"
                    placeholder="Leave blank to keep current"
                  />
                  <p className="text-metadata text-muted-foreground">
                    Bootstrap credentials are applied on first start. After that,
                    change the login in the SilverBullet Dashboard or recreate
                    the data volume.
                  </p>
                </>
              )}
            </div>

            {instance.type === "victorialogs" ? (
              <div className="space-y-3 border-t border-border pt-3">
                <Label className="text-eyebrow">Log retention</Label>
                <p className="text-metadata text-muted-foreground">
                  Maps to VictoriaLogs <code className="text-xs">-retentionPeriod</code> and{" "}
                  <code className="text-xs">-retention.maxDiskSpaceUsageBytes</code>.
                  Applied on next reconcile.
                </p>
                <Field
                  label="Time retention"
                  name="vl_retention"
                  value={vlRetention}
                  onChange={(e) => setVlRetention(e.currentTarget.value)}
                  placeholder="7d"
                />
                <Field
                  label="Max disk usage"
                  name="vl_disk"
                  value={vlDiskCap}
                  onChange={(e) => setVlDiskCap(e.currentTarget.value)}
                  placeholder="2GiB"
                />
                <p className="text-metadata text-muted-foreground">
                  Org/project tenants are managed in the service details view.
                </p>
              </div>
            ) : null}

            {adminCapable ? (
              <div className="space-y-3 border-t border-border pt-3">
                <Label className="text-eyebrow">Admin web UI</Label>
                <p className="text-metadata text-muted-foreground">
                  When enabled, Kong exposes this service&apos;s dashboard on the
                  HTTP edge (per-instance hostname). Keep off when you only
                  need in-cluster or Git-over-SSH access.
                </p>
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>Expose admin UI on HTTP edge</span>
                  <Switch
                    checked={adminEdgeOn}
                    onCheckedChange={setAdminEdgeOn}
                    aria-label="Expose service admin UI on HTTP edge"
                  />
                </label>
                {adminMeta?.public_url ? (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {adminMeta.public_url}
                  </p>
                ) : adminMeta?.in_cluster_url ? (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    In-cluster: {adminMeta.in_cluster_url}
                  </p>
                ) : null}
              </div>
            ) : null}

            {instance.origin !== "federated" ? (
            <div className="space-y-3 border-t border-border pt-3">
              <Label className="text-eyebrow">Termination protection</Label>
              {projectLocked ? (
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
                  <p className="text-muted-foreground">
                    This instance is a member of{" "}
                    {projects.length === 1 ? "a project" : `${projects.length} projects`}
                    {" "}and cannot be terminated until you remove it from:
                  </p>
                  <ul className="mt-2 list-disc pl-5 text-metadata">
                    {projects.map((p) => (
                      <li key={p.id}>{p.name}</li>
                    ))}
                  </ul>
                  <p className="mt-2 text-metadata text-muted-foreground">
                    Edit membership on{" "}
                    <Link href="/projects" className="underline">
                      Projects
                    </Link>
                    .
                  </p>
                </div>
              ) : null}
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Lock against termination</span>
                <Switch
                  checked={lockOn || projectLocked}
                  disabled={projectLocked}
                  onCheckedChange={(on) => {
                    if (on) {
                      setLockOn(true);
                      return;
                    }
                    if (lockOn) {
                      setUnlockDialog(true);
                    }
                  }}
                  aria-label="Lock instance against termination"
                />
              </label>
              <p className="text-metadata text-muted-foreground">
                {projectLocked
                  ? "Project membership already prevents termination."
                  : lockOn
                    ? "Terminate is blocked until you unlock and type confirm."
                    : "When locked, terminate requires unlock with confirm."}
              </p>
            </div>
            ) : null}

            <div className="space-y-3 border-t border-border pt-3">
              <Label className="text-eyebrow">Disaster recovery</Label>
              {backupSupported ? (
                <>
                  <p className="text-metadata text-muted-foreground">
                    Method{" "}
                    <span className="font-mono">
                      {backupMeta?.method ?? "—"}
                    </span>
                    {backupMeta?.object_prefix ? (
                      <>
                        {" "}
                        ·{" "}
                        <span className="font-mono text-[11px]">
                          {backupMeta.object_prefix}
                        </span>
                      </>
                    ) : null}
                  </p>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>Include in data backups</span>
                    <Switch
                      checked={backupOn}
                      onCheckedChange={setBackupOn}
                      aria-label="Include instance in DR data backups"
                    />
                  </label>

                  <p className="text-metadata text-muted-foreground">
                    {globalLine}
                  </p>

                  {backupOn ? (
                    <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
                      <ReplicationFactorSelect
                        id="instance-replication-factor"
                        value={rf}
                        onChange={setRf}
                        maxCopies={
                          globalBackup?.enabled_destination_count ?? 0
                        }
                      />
                      <p className="text-metadata text-muted-foreground">
                        {rfOverridesGlobal
                          ? `This service uses ×${parsedRf} redundancy; global policy is ×${globalRf}.`
                          : `Matches global redundancy (×${globalRf}). Raise copies here for this service only.`}
                      </p>
                    </div>
                  ) : null}

                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>Custom schedule &amp; retention</span>
                    <Switch
                      checked={customPolicy}
                      onCheckedChange={setCustomPolicy}
                      aria-label="Override global backup schedule and retention"
                    />
                  </label>

                  {customPolicy && (
                    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
                      <div>
                        <Label htmlFor="inst-schedule">Frequency</Label>
                        <SelectField
                          id="inst-schedule"
                          className="mt-2"
                          value={scheduleIsPreset ? schedule : "custom"}
                          onValueChange={(v) => {
                            if (v === "custom") {
                              setSchedule("custom");
                            } else {
                              setSchedule(v);
                              setCustomCron("");
                            }
                          }}
                          options={[
                            ...BACKUP_SCHEDULE_PRESETS,
                            { value: "custom", label: "Custom cron…" },
                          ]}
                        />
                        {(schedule === "custom" || !scheduleIsPreset) && (
                          <Field
                            className="mt-2"
                            label="Cron expression"
                            value={
                              customCron || (scheduleIsPreset ? "" : schedule)
                            }
                            onChange={(e) => setCustomCron(e.target.value)}
                            placeholder="0 3 * * *"
                          />
                        )}
                      </div>
                      <div>
                        <Label htmlFor={`inst-retention-${instance.id}`}>
                          Retention preset (GFS)
                        </Label>
                        <SelectField
                          id={`inst-retention-${instance.id}`}
                          className="mt-1.5"
                          value={retentionPreset}
                          onValueChange={(v) =>
                            setRetentionPreset(normalizeRetentionPreset(v))
                          }
                          options={[
                            { value: "light", label: "Light (~7 checkpoints)" },
                            {
                              value: "standard",
                              label: "Standard (~15 checkpoints)",
                            },
                            {
                              value: "extended",
                              label: "Extended (~32 checkpoints)",
                            },
                          ]}
                        />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-metadata text-muted-foreground">
                  This service type is not in DR data backups.
                </p>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  );
}
