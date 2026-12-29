"use client";

import { Badge } from "@/components/ui/badge";
import { CardHeading } from "@/components/ui/card";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  parseReplicationFactor,
  ReplicationFactorSelect,
} from "@/components/backup/replication-factor-select";
import {
  normalizeRetentionPreset,
  RetentionPresetPicker,
  type RetentionPresetId,
} from "@/components/backup/retention-preset-picker";
import { Field } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BACKUP_SCHEDULE_PRESETS } from "@/lib/backup-schedule-presets";
import type { BackupConfigResponse } from "@/lib/types";
import { useState } from "react";

const SCHEDULE_PRESETS = [
  ...BACKUP_SCHEDULE_PRESETS,
  { value: "custom", label: "Custom cron…" },
];

type Props = {
  config: BackupConfigResponse;
  busy: boolean;
  onSave: (patch: {
    schedule?: string;
    replication_factor?: number;
    retention_preset?: RetentionPresetId;
    data_retention_days?: number;
    config_keep_count?: number;
    include_config?: boolean;
  }) => Promise<void>;
};

export function BackupPolicyCard({ config, busy, onSave }: Props) {
  const p = config.policy;
  const [schedule, setSchedule] = useState(p.schedule);
  const [rf, setRf] = useState(String(p.replication_factor));
  const [retentionPreset, setRetentionPreset] = useState<RetentionPresetId>(
    normalizeRetentionPreset(p.retention_preset),
  );
  const [configKeep, setConfigKeep] = useState(String(p.config_keep_count));
  const [includeConfig, setIncludeConfig] = useState(p.include_config);
  const [customCron, setCustomCron] = useState(
    SCHEDULE_PRESETS.some((s) => s.value === p.schedule && s.value !== "custom")
      ? ""
      : p.schedule,
  );
  const scheduleIsCustom =
    schedule === "custom" ||
    !SCHEDULE_PRESETS.some((s) => s.value === schedule && s.value !== "custom");

  async function save() {
    const resolvedSchedule = scheduleIsCustom
      ? (customCron.trim() || p.schedule)
      : schedule.trim() || p.schedule;
    await onSave({
      schedule: resolvedSchedule,
      replication_factor: parseReplicationFactor(
        rf,
        config.enabled_destination_count,
      ),
      retention_preset: retentionPreset,
      config_keep_count: Math.max(1, parseInt(configKeep, 10) || 30),
      include_config: includeConfig,
    });
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card p-4 shadow-rb-2 space-y-4">
      <CardHeading
        icon={ShieldCheck}
        tone={config.replication_ready ? "green" : "amber"}
        title="Global backup policy"
        className="-mx-4 -mt-4"
        badge={
          config.replication_ready ? (
            <Badge variant="success">RF {p.replication_factor} met</Badge>
          ) : (
            <Badge variant="warning">
              RF {p.replication_factor}: {config.ready_destination_count}/
              {config.enabled_destination_count} ready
            </Badge>
          )
        }
      />
      {config.implementation_status === "scheduled" ? (
        <p className="text-metadata text-muted-foreground">
          Global schedule <span className="font-mono">{p.schedule}</span> runs
          automatically (UTC). Per-service overrides use their own cron.
        </p>
      ) : config.implementation_status === "unconfigured" ? (
        <p className="text-metadata text-amber-600 dark:text-amber-500">
          Schedule is saved but backups will not run until DR destinations and
          credentials are ready.
        </p>
      ) : config.implementation_status === "invalid_schedule" ? (
        <p className="text-metadata text-destructive">
          Cron expression is invalid — fix the schedule below.
        </p>
      ) : null}
      <p className="text-metadata text-muted-foreground">
        Machine bucket <span className="font-mono">{config.machine_id}</span> —
        data backups for{" "}
        <span className="font-mono">
          {(config.scope?.data_service_types ?? [
            "postgres",
            "mysql",
            "mongodb",
            "rustfs",
            "qdrant",
          ]).join(", ")}
        </span>{" "}
        only (not Redis). Defaults for every instance — override per service
        under Services → Configure.
      </p>
      <div className="space-y-2">
        <Label>Checkpoint retention (GFS)</Label>
        <RetentionPresetPicker
          value={retentionPreset}
          onChange={setRetentionPreset}
          disabled={busy}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <Label htmlFor="dr-schedule">Schedule</Label>
          <SelectField
            id="dr-schedule"
            className="mt-2"
            value={schedule}
            onValueChange={setSchedule}
            options={[
              ...SCHEDULE_PRESETS,
              ...(scheduleIsCustom && schedule !== "custom"
                ? [{ value: schedule, label: `Current: ${schedule}` }]
                : []),
            ]}
          />
          {(schedule === "custom" || scheduleIsCustom) && (
            <Field
              className="mt-2"
              label="Cron expression"
              value={customCron || schedule}
              onChange={(e) => setCustomCron(e.target.value)}
              placeholder="0 3 * * *"
            />
          )}
        </div>
        <ReplicationFactorSelect
          id="dr-replication-factor"
          value={rf}
          onChange={setRf}
          maxCopies={config.enabled_destination_count}
        />
        <Field
          label="Config snapshots to keep"
          value={configKeep}
          onChange={(e) => setConfigKeep(e.target.value)}
          inputMode="numeric"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={includeConfig}
            onCheckedChange={setIncludeConfig}
            aria-label="Include control plane in backups"
          />
          Include control-plane config
        </label>
        <Button disabled={busy} onClick={() => void save()}>
          Save policy
        </Button>
      </div>
    </div>
  );
}