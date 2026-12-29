"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileSearch,
  Lock,
  PackageCheck,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";

type AttentionItem = {
  id: string;
  severity: "critical" | "warning" | "info";
  source: string;
  title: string;
  detail: string;
};

type OverviewResponse = {
  enabled: boolean;
  status: "protected" | "needs_attention" | "not_enabled";
  profile: string;
  role: string;
  updatedAt: string;
  helperConnected: boolean;
  crowdsec: {
    installed: boolean;
    bouncerActive: boolean;
    activeBans: number;
    lastSyncAt?: string;
  };
  aide: {
    installed: boolean;
    baselineAt?: string;
    lastCheckAt?: string;
    changes: number;
  };
  lynis: {
    installed: boolean;
    score: number;
    warnings: number;
    suggestions: number;
    lastScanAt?: string;
  };
  trivy: {
    installed: boolean;
    critical: number;
    high: number;
    medium: number;
    low: number;
    images: number;
    lastScanAt?: string;
  };
  firewall: {
    installed: boolean;
    enabled: boolean;
    unexpectedPorts: number;
  };
  updates: {
    installed: boolean;
    enabled: boolean;
    pending: number;
    rebootRequired: boolean;
    lastRunAt?: string;
    lastError?: string;
  };
  externalScanCount: number;
  attention: AttentionItem[];
};

type CrowdSecDecision = {
  id: string;
  ip: string;
  scenario: string;
  action: string;
  origin: string;
  duration: string;
};

type AIDEChange = {
  path: string;
  action: string;
  detail?: string;
};

type LynisFinding = {
  id: string;
  severity: string;
  category: string;
  description: string;
  remediation?: string;
};

type TrivyVuln = {
  id: string;
  pkgName: string;
  installedVersion: string;
  fixedVersion?: string;
  severity: string;
  title?: string;
};

type TrivyImageResult = {
  target: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  vulns: TrivyVuln[];
};

type PortEntry = {
  port: number;
  protocol: string;
  service: string;
  expected: boolean;
  bind?: string;
};

type ExternalScan = {
  id: string;
  tool: string;
  target: string;
  scannedAt: string;
  openPorts?: number[];
  findings?: Array<{ id: string; severity: string; title: string; target: string }>;
};

function fmtTime(v?: string) {
  if (!v) return "Never";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString();
}

export function SecurityView() {
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [overview, setOverview] = React.useState<OverviewResponse | null>(null);
  const [decisions, setDecisions] = React.useState<CrowdSecDecision[]>([]);
  const [aideChanges, setAideChanges] = React.useState<AIDEChange[]>([]);
  const [lynisFindings, setLynisFindings] = React.useState<LynisFinding[]>([]);
  const [trivyImages, setTrivyImages] = React.useState<TrivyImageResult[]>([]);
  const [fwOpenPorts, setFwOpenPorts] = React.useState<PortEntry[]>([]);
  const [fwExpectedPorts, setFwExpectedPorts] = React.useState<PortEntry[]>([]);
  const [fwBackend, setFwBackend] = React.useState("nftables");
  const [pendingPkgs, setPendingPkgs] = React.useState<string[]>([]);
  const [externalScans, setExternalScans] = React.useState<ExternalScan[]>([]);
  const [trivySeverity, setTrivySeverity] = React.useState("all");
  const [crowdsecFilter, setCrowdsecFilter] = React.useState("all");
  const [selectedImage, setSelectedImage] = React.useState<TrivyImageResult | null>(null);
  const [unbanTarget, setUnbanTarget] = React.useState<string | null>(null);
  const [baselineConfirmOpen, setBaselineConfirmOpen] = React.useState(false);
  const [actionMessage, setActionMessage] = React.useState<string | null>(null);

  const loadAll = React.useCallback(async () => {
    try {
      const [ov, cs, aide, lynis, trivy, fw, upd, ext] = await Promise.all([
        fetch("/api/v1/security/overview").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/crowdsec/decisions").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/aide").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/lynis").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/trivy").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/firewall").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/updates").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/security/external-scans").then((r) => (r.ok ? r.json() : null)),
      ]);
      setOverview(ov);
      setDecisions(cs?.decisions ?? []);
      setAideChanges(aide?.changes ?? []);
      setLynisFindings(lynis?.findings ?? []);
      setTrivyImages(trivy?.images ?? []);
      setFwOpenPorts(fw?.openPorts ?? []);
      setFwExpectedPorts(fw?.expectedPorts ?? []);
      setFwBackend(fw?.backend || "nftables");
      setPendingPkgs(upd?.pendingPackages ?? []);
      setExternalScans(ext?.scans ?? []);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRefresh = () => {
    setRefreshing(true);
    void loadAll();
  };

  const triggerScan = async (tool: "aide" | "lynis" | "trivy") => {
    setActionMessage(null);
    const res = await fetch("/api/v1/security/scans/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool }),
    });
    const data = await res.json().catch(() => ({}));
    setActionMessage(
      res.ok ? `Started ${tool} scan.` : data.error || `Could not start ${tool} scan.`,
    );
  };

  const confirmUnban = async () => {
    if (!unbanTarget) return;
    const res = await fetch("/api/v1/security/crowdsec/decisions/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip: unbanTarget }),
    });
    const data = await res.json().catch(() => ({}));
    setUnbanTarget(null);
    setActionMessage(res.ok ? `Unbanned ${unbanTarget}.` : data.error || "Unban failed.");
    void loadAll();
  };

  const confirmBaseline = async () => {
    const res = await fetch("/api/v1/security/aide/baseline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    const data = await res.json().catch(() => ({}));
    setBaselineConfirmOpen(false);
    setActionMessage(
      res.ok ? "AIDE baseline updated." : data.error || "Baseline update failed.",
    );
    void loadAll();
  };

  const filteredDecisions = decisions.filter((d) =>
    crowdsecFilter === "all" ? true : d.origin.toLowerCase() === crowdsecFilter,
  );

  const filteredImages = trivyImages.filter((img) => {
    if (trivySeverity === "critical") return img.critical > 0;
    if (trivySeverity === "high") return img.critical > 0 || img.high > 0;
    return true;
  });

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border bg-muted/40" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border bg-muted/30" />
      </div>
    );
  }

  const statusBadge =
    overview?.status === "protected" ? (
      <Badge className="gap-1.5 border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <ShieldCheck className="h-3.5 w-3.5" /> Protected
      </Badge>
    ) : overview?.status === "needs_attention" ? (
      <Badge className="gap-1.5 border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300">
        <ShieldAlert className="h-3.5 w-3.5" /> Needs Attention
      </Badge>
    ) : (
      <Badge variant="outline" className="gap-1.5">
        <Shield className="h-3.5 w-3.5" /> Not Enabled
      </Badge>
    );

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {statusBadge}
          {overview && (
            <Badge variant="outline" className="uppercase tracking-wide text-[10px]">
              {overview.profile} · {overview.role}
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">
            {overview?.helperConnected ? "Host helper connected" : "Read-only mode"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/dr">
              Backups <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>

      {actionMessage && (
        <div className="rounded-lg border border-border/80 bg-muted/50 px-3.5 py-2 text-xs text-foreground">
          {actionMessage}
        </div>
      )}

      {/* Top Posture Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">CrowdSec</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.crowdsec.installed ? overview.crowdsec.activeBans : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.crowdsec.installed
              ? overview.crowdsec.bouncerActive
                ? "Active bans · bouncer on"
                : "Bouncer inactive"
              : "Not installed"}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">Lynis Score</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.lynis.installed ? `${overview.lynis.score}` : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.lynis.installed ? `${overview.lynis.warnings} warnings` : "Not installed"}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">AIDE Drift</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.aide.installed ? overview.aide.changes : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.aide.installed
              ? overview.aide.changes === 0
                ? "Baseline clean"
                : "File changes detected"
              : "Not installed"}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">Trivy CVEs</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.trivy.installed
                ? `${overview.trivy.critical}C / ${overview.trivy.high}H`
                : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.trivy.installed ? `${overview.trivy.images} images scanned` : "Not installed"}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">Firewall</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.firewall.installed ? overview.firewall.unexpectedPorts : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.firewall.installed ? "Unexpected open ports" : "Not configured"}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-1.5 pt-4">
            <CardDescription className="text-[11px] uppercase tracking-wider">Updates</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.updates.installed ? overview.updates.pending : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 text-[11px] text-muted-foreground">
            {overview?.updates.installed
              ? overview.updates.rebootRequired
                ? "Reboot required"
                : "Pending packages"
              : "Not configured"}
          </CardContent>
        </Card>
      </div>

      {/* Empty / Opt-in state when not yet enabled */}
      {overview && !overview.enabled && (
        <Card className="border-dashed border-border/90 bg-muted/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Terminal className="h-4 w-4 text-muted-foreground" />
              Enable lightweight host security
            </CardTitle>
            <CardDescription>
              No security reports have been detected on this host yet. The optional stack uses
              ~150–250 MB idle RAM (CrowdSec + nftables bouncer) with daily/weekly systemd timers
              for AIDE, Lynis, Trivy, and unattended security updates.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <pre className="overflow-x-auto rounded-lg border bg-background px-4 py-3 font-mono text-xs">
              sudo bash scripts/security-bootstrap.sh
            </pre>
            <p className="text-xs text-muted-foreground">
              Or run <code className="rounded bg-muted px-1 py-0.5">obelisk security enable</code>{" "}
              from the host CLI. Existing backup &amp; restore posture remains available under{" "}
              <Link href="/dr" className="underline underline-offset-2">
                Disaster Recovery
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      )}

      {/* Main tabbed surface */}
      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start gap-1 bg-muted/60 p-1">
          <TabsTrigger value="overview" className="text-xs">Overview</TabsTrigger>
          <TabsTrigger value="crowdsec" className="text-xs">Intrusions</TabsTrigger>
          <TabsTrigger value="aide" className="text-xs">Integrity</TabsTrigger>
          <TabsTrigger value="lynis" className="text-xs">Audits</TabsTrigger>
          <TabsTrigger value="trivy" className="text-xs">Images</TabsTrigger>
          <TabsTrigger value="firewall" className="text-xs">Firewall &amp; Ports</TabsTrigger>
          <TabsTrigger value="updates" className="text-xs">Updates &amp; External</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">Attention Needed</CardTitle>
              <CardDescription>Prioritized items requiring review across all layers.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {overview && overview.attention.length > 0 ? (
                overview.attention.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-3 rounded-lg border border-border/70 bg-muted/20 p-3"
                  >
                    <AlertTriangle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        item.severity === "critical" ? "text-red-500" : "text-amber-500"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">{item.title}</p>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {item.source}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p>
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  {overview?.enabled
                    ? "No active warnings or critical findings."
                    : "Enable the security stack to begin monitoring this host."}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="crowdsec" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-medium">Active Decisions (CrowdSec)</CardTitle>
                <CardDescription>
                  Blocked IPs enforced via host nftables bouncer.
                </CardDescription>
              </div>
              <Select value={crowdsecFilter} onValueChange={setCrowdsecFilter}>
                <SelectTrigger className="h-8 w-[140px] text-xs">
                  <SelectValue placeholder="Origin" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All origins</SelectItem>
                  <SelectItem value="crowdsec">Local engine</SelectItem>
                  <SelectItem value="capi">Community (CAPI)</SelectItem>
                  <SelectItem value="cscli">Manual (cscli)</SelectItem>
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              {filteredDecisions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No active bans matching this filter.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-4 font-medium">IP</th>
                        <th className="py-2 pr-4 font-medium">Scenario</th>
                        <th className="py-2 pr-4 font-medium">Origin</th>
                        <th className="py-2 pr-4 font-medium">Duration</th>
                        <th className="py-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredDecisions.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2.5 pr-4 font-mono">{d.ip}</td>
                          <td className="py-2.5 pr-4">{d.scenario}</td>
                          <td className="py-2.5 pr-4">
                            <Badge variant="outline" className="text-[10px]">{d.origin}</Badge>
                          </td>
                          <td className="py-2.5 pr-4 text-muted-foreground">{d.duration}</td>
                          <td className="py-2.5 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              disabled={!overview?.helperConnected}
                              title={!overview?.helperConnected ? "Host helper (obelisk-securityd) is not connected" : undefined}
                              onClick={() => setUnbanTarget(d.ip)}
                            >
                              <Trash2 className="mr-1 h-3 w-3" /> Unban
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="aide" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <FileSearch className="h-4 w-4" /> File Integrity (AIDE)
                </CardTitle>
                <CardDescription>
                  Baseline: {fmtTime(overview?.aide.baselineAt)} · Last check:{" "}
                  {fmtTime(overview?.aide.lastCheckAt)}
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!overview?.helperConnected}
                  title={!overview?.helperConnected ? "Host helper (obelisk-securityd) is not connected" : undefined}
                  onClick={() => void triggerScan("aide")}
                >
                  Run check
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!overview?.helperConnected}
                  title={!overview?.helperConnected ? "Host helper (obelisk-securityd) is not connected" : undefined}
                  onClick={() => setBaselineConfirmOpen(true)}
                >
                  Accept baseline
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {aideChanges.length === 0 ? (
                <p className="text-xs text-muted-foreground">No unexpected file changes recorded.</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {aideChanges.map((c, idx) => (
                    <div key={`${c.path}-${idx}`} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span className="font-mono">{c.path}</span>
                      <Badge variant="outline" className="text-[10px] uppercase">{c.action}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="lynis" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-medium">Linux Hardening Audit (Lynis)</CardTitle>
                <CardDescription>
                  Last scan: {fmtTime(overview?.lynis.lastScanAt)} · Score:{" "}
                  {overview?.lynis.installed ? `${overview.lynis.score}/100` : "—"}
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!overview?.helperConnected}
                title={!overview?.helperConnected ? "Host helper (obelisk-securityd) is not connected" : undefined}
                onClick={() => void triggerScan("lynis")}
              >
                Run audit
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {lynisFindings.length === 0 ? (
                <p className="text-xs text-muted-foreground">No findings reported yet.</p>
              ) : (
                lynisFindings.map((f) => (
                  <div key={f.id} className="rounded-lg border p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={f.severity === "warning" ? "warning" : "info"}
                        className="text-[10px] uppercase"
                      >
                        {f.severity}
                      </Badge>
                      <span className="font-medium">{f.description}</span>
                    </div>
                    {f.remediation && (
                      <p className="mt-1 text-muted-foreground">{f.remediation}</p>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="trivy" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-medium">Container &amp; IaC Scans (Trivy)</CardTitle>
                <CardDescription>
                  k3s / containerd images · Last scan: {fmtTime(overview?.trivy.lastScanAt)}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select value={trivySeverity} onValueChange={setTrivySeverity}>
                  <SelectTrigger className="h-8 w-[140px] text-xs">
                    <SelectValue placeholder="Severity" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All images</SelectItem>
                    <SelectItem value="high">High &amp; Critical</SelectItem>
                    <SelectItem value="critical">Critical only</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!overview?.helperConnected}
                  title={!overview?.helperConnected ? "Host helper (obelisk-securityd) is not connected" : undefined}
                  onClick={() => void triggerScan("trivy")}
                >
                  Scan now
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {filteredImages.length === 0 ? (
                <p className="text-xs text-muted-foreground">No scanned images match this filter.</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {filteredImages.map((img) => (
                    <button
                      key={img.target}
                      type="button"
                      onClick={() => setSelectedImage(img)}
                      className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs transition-colors hover:bg-muted/50"
                    >
                      <span className="font-mono font-medium">{img.target}</span>
                      <div className="flex items-center gap-1.5">
                        {img.critical > 0 && (
                          <Badge variant="warning" className="border-red-500/30 bg-red-500/15 text-red-700 text-[10px] dark:text-red-300">
                            {img.critical} C
                          </Badge>
                        )}
                        {img.high > 0 && (
                          <Badge className="bg-amber-500/15 text-amber-700 text-[10px] dark:text-amber-300">
                            {img.high} H
                          </Badge>
                        )}
                        <Badge variant="outline" className="text-[10px]">
                          {img.medium} M · {img.low} L
                        </Badge>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="firewall" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Lock className="h-4 w-4" /> Expected Ports ({overview?.profile ?? "vps"})
                </CardTitle>
                <CardDescription>Approved inbound surface for this node role.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {fwExpectedPorts.map((p) => (
                  <div
                    key={`${p.port}-${p.protocol}`}
                    className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                  >
                    <span className="font-mono">
                      {p.port}/{p.protocol}
                    </span>
                    <span className="text-muted-foreground">{p.service}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">Observed Open Ports ({fwBackend})</CardTitle>
                <CardDescription>Read-only snapshot; firewall edits are guarded against SSH lockout.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {fwOpenPorts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No firewall report available yet.</p>
                ) : (
                  fwOpenPorts.map((p) => (
                    <div
                      key={`${p.port}-${p.protocol}`}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                    >
                      <span className="font-mono">
                        {p.port}/{p.protocol} · {p.service}
                      </span>
                      <Badge
                        variant={p.expected ? "success" : "warning"}
                        className="text-[10px]"
                      >
                        {p.expected ? "Expected" : "Unexpected"}
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="updates" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <PackageCheck className="h-4 w-4" /> Unattended Security Updates
                </CardTitle>
                <CardDescription>
                  Last run: {fmtTime(overview?.updates.lastRunAt)}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {pendingPkgs.length === 0 ? (
                  <p className="text-muted-foreground">No pending security packages.</p>
                ) : (
                  pendingPkgs.map((pkg) => (
                    <div key={pkg} className="rounded border px-2.5 py-1.5 font-mono">
                      {pkg}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">External Scans (Nmap &amp; Nuclei)</CardTitle>
                <CardDescription>
                  Results imported from trusted external runners or CI.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {externalScans.length === 0 ? (
                  <p className="text-muted-foreground">
                    No external scans imported yet. Post JSON to{" "}
                    <code className="rounded bg-muted px-1">/api/v1/security/external-scans</code>.
                  </p>
                ) : (
                  externalScans.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded-lg border px-3 py-2">
                      <div>
                        <p className="font-medium uppercase">
                          {s.tool} · <span className="font-mono normal-case">{s.target}</span>
                        </p>
                        <p className="text-muted-foreground">{fmtTime(s.scannedAt)}</p>
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        {s.findings?.length ?? s.openPorts?.length ?? 0} items
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Image CVE detail dialog */}
      <Dialog open={!!selectedImage} onOpenChange={(o) => !o && setSelectedImage(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{selectedImage?.target}</DialogTitle>
            <DialogDescription>
              {selectedImage?.vulns.length ?? 0} recorded vulnerabilities
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {selectedImage?.vulns.length ? (
              selectedImage.vulns.map((v, i) => (
                <div key={`${v.id}-${i}`} className="rounded-lg border p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium">{v.id}</span>
                    <Badge variant="outline" className="text-[10px] uppercase">
                      {v.severity}
                    </Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {v.pkgName} {v.installedVersion}
                    {v.fixedVersion ? ` → ${v.fixedVersion}` : ""}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">No CVE details attached to this report.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Unban confirm dialog */}
      <Dialog open={!!unbanTarget} onOpenChange={(o) => !o && setUnbanTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unban IP address?</DialogTitle>
            <DialogDescription>
              Remove the active CrowdSec decision for{" "}
              <span className="font-mono font-medium">{unbanTarget}</span>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnbanTarget(null)}>Cancel</Button>
            <Button onClick={() => void confirmUnban()}>Confirm unban</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AIDE baseline confirm dialog */}
      <Dialog open={baselineConfirmOpen} onOpenChange={setBaselineConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accept new AIDE baseline?</DialogTitle>
            <DialogDescription>
              Only accept a new baseline after confirming recent file modifications came from
              intentional OS or package updates.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBaselineConfirmOpen(false)}>Cancel</Button>
            <Button onClick={() => void confirmBaseline()}>Accept baseline</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
