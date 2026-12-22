"use client";

import { useCallback, useEffect, useState } from "react";
import { Cpu, HardDrive, MemoryStick, Clock } from "lucide-react";
import { peerQuery, type Deployment, type DeploymentMetrics, type MetricSample } from "./types";

function formatUptime(sec: number): string {
  if (!sec || sec < 0) return "—";
  if (sec < 60) return `${Math.floor(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h < 48) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function formatMB(mb: number): string {
  if (!mb || mb < 0) return "0 MB";
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

function Sparkline({
  values,
  color,
  maxOverride,
}: {
  values: number[];
  color: string;
  maxOverride?: number;
}) {
  if (values.length < 2) {
    return (
      <div className="flex h-10 items-center justify-center rounded-md bg-muted/40 text-[10px] text-muted-foreground">
        Collecting history…
      </div>
    );
  }
  const w = 220;
  const h = 40;
  const pad = 2;
  const max = maxOverride ?? Math.max(...values, 1);
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - (Math.min(Math.max(v, 0), max) / max) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `${pad},${h - pad} ${pts.join(" ")} ${w - pad},${h - pad}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-full overflow-visible" preserveAspectRatio="none">
      <polygon points={area} fill={color} fillOpacity="0.12" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DeploymentMetricsPanel({ deployment }: { deployment: Deployment }) {
  const [metrics, setMetrics] = useState<DeploymentMetrics | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}/metrics${peerQuery(deployment)}`);
      if (!res.ok) return;
      const data = (await res.json()) as DeploymentMetrics;
      setMetrics(data);
    } catch {
      // ignore transient errors
    }
  }, [deployment]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 30000);
    return () => clearInterval(id);
  }, [load]);

  const latest: MetricSample | undefined = metrics?.latest;
  const history: MetricSample[] = metrics?.history ?? [];
  const cpuValues = history.map((s) => s.cpu);
  const memValues = history.map((s) => s.mem_pct);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Container metrics</h3>
        <span className="text-[11px] text-muted-foreground">24h rolling window</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Clock className="size-3" /> Uptime
          </div>
          <p className="mt-1 font-mono text-sm font-semibold">{formatUptime(metrics?.uptime_s ?? 0)}</p>
        </div>

        <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Cpu className="size-3" /> CPU
          </div>
          <p className="mt-1 font-mono text-sm font-semibold">
            {latest ? `${latest.cpu.toFixed(1)}%` : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <MemoryStick className="size-3" /> Memory
          </div>
          <p className="mt-1 font-mono text-sm font-semibold">
            {latest ? formatMB(latest.mem_mb) : "—"}
          </p>
          {latest && latest.mem_limit_mb > 0 && (
            <p className="text-[10px] text-muted-foreground">
              {latest.mem_pct.toFixed(1)}% of {formatMB(latest.mem_limit_mb)}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <HardDrive className="size-3" /> Disk
          </div>
          <p className="mt-1 font-mono text-sm font-semibold">
            {latest ? formatMB(latest.disk_mb) : "—"}
          </p>
          <p className="text-[10px] text-muted-foreground">Writable layer</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>CPU usage history</span>
            <span className="font-mono">{history.length} pts</span>
          </div>
          <Sparkline values={cpuValues} color="#38bdf8" />
        </div>
        <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Memory usage history</span>
            <span className="font-mono">{history.length} pts</span>
          </div>
          <Sparkline values={memValues} color="#a78bfa" maxOverride={100} />
        </div>
      </div>
    </section>
  );
}
