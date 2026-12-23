"use client";

import { CodeBlock } from "@/components/ui/code-block";
import { CopyButton } from "@/components/services/copy-button";
import { AddSecretSheet, ImportSecretsSheet } from "@/components/vault/vault-secret-sheets";
import { VaultIntegrationDocs } from "@/components/vault/vault-integration-docs";
import { SyncBadge } from "@/components/blueprint/sync-badge";
import { Badge } from "@/components/ui/badge";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  rtkErrorMessage,
  useCreateVaultEnvironmentMutation,
  useCreateVaultProjectMutation,
  useRegenerateVaultTokenMutation,
  useDeleteVaultEnvironmentMutation,
  useDeleteVaultProjectMutation,
  useDeleteVaultSecretMutation,
  useGetBlueprintStatusQuery,
  useGetVaultEnvironmentsQuery,
  useGetVaultMatrixQuery,
  useGetVaultProjectsQuery,
  useGetVaultStatusQuery,
  usePutVaultSecretMutation,
} from "@/lib/api";
import { obeliskApiBaseUrl } from "@/lib/store/api-base";
import { toast } from "@/lib/toast";
import type { VaultSecret } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  ChevronRight,
  Download,
  EllipsisVertical,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

const LS_PROJECT = "obelisk.vault.project";
const ALL = "__all__";
const DEFAULT_ENVS = ["development", "staging", "production"];
const envRank = (name: string) => {
  const i = DEFAULT_ENVS.indexOf(name.toLowerCase());
  return i === -1 ? DEFAULT_ENVS.length : i;
};
const envTone = (name: string) => {
  const n = name.toLowerCase();
  if (n.startsWith("prod")) return "bg-rose-500";
  if (n.startsWith("stag") || n.startsWith("qa")) return "bg-amber-500";
  if (n.startsWith("dev")) return "bg-emerald-500";
  return "bg-sky-500";
};
const fmtDate = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : "—";

type Row = {
  key: string;
  description: string;
  cells: Record<string, VaultSecret | undefined>;
};

export function VaultPanel() {
  const { data: status, isLoading: statusLoading } = useGetVaultStatusQuery(undefined, {
    pollingInterval: 5000,
  });
  const { data: blueprint } = useGetBlueprintStatusQuery(undefined, { pollingInterval: 5000 });
  const { data: projects, isLoading: projectsLoading } = useGetVaultProjectsQuery();

  const [projectId, setProjectIdState] = useState<string>(() =>
    typeof window === "undefined" ? "" : (window.sessionStorage.getItem(LS_PROJECT) ?? ""),
  );
  const [envChoice, setEnvChoice] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const [revealAll, setRevealAll] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set());
  const [wantValues, setWantValues] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // inline cell editor
  const [editing, setEditing] = useState<{ key: string; env: string } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftDesc, setDraftDesc] = useState("");

  const setProjectId = (id: string) => {
    setProjectIdState(id);
    setEnvChoice(ALL);
    setExpanded(null);
    setEditing(null);
    setRevealedKeys(new Set());
    setRevealAll(false);
    setQuery("");
    if (typeof window !== "undefined") {
      if (id) window.sessionStorage.setItem(LS_PROJECT, id);
      else window.sessionStorage.removeItem(LS_PROJECT);
    }
  };

  const project = projects?.find((p) => p.id === projectId);

  const { data: environments, isLoading: envsLoading } = useGetVaultEnvironmentsQuery(
    { project: projectId },
    { skip: !project },
  );
  const sortedEnvs = useMemo(
    () =>
      [...(environments ?? [])].sort(
        (a, b) => envRank(a.name) - envRank(b.name) || a.name.localeCompare(b.name),
      ),
    [environments],
  );
  const selectedEnv = sortedEnvs.find((e) => e.name === envChoice)?.name ?? "";
  const visibleEnvs = useMemo(
    () => (selectedEnv ? sortedEnvs.filter((e) => e.name === selectedEnv) : sortedEnvs),
    [sortedEnvs, selectedEnv],
  );
  const envNames = useMemo(() => sortedEnvs.map((e) => e.name), [sortedEnvs]);

  const locked = !status?.unlocked;
  const { data: matrix, isLoading: matrixLoading } = useGetVaultMatrixQuery(
    { project: projectId, envs: envNames, values: wantValues && !locked },
    { skip: !project || envNames.length === 0 },
  );

  const [createProject] = useCreateVaultProjectMutation();
  const [createEnvironment] = useCreateVaultEnvironmentMutation();
  const [putSecret] = usePutVaultSecretMutation();
  const [deleteSecret] = useDeleteVaultSecretMutation();
  const [regenerateToken] = useRegenerateVaultTokenMutation();
  const [deleteProject] = useDeleteVaultProjectMutation();
  const [deleteEnvironment] = useDeleteVaultEnvironmentMutation();
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: "project" | "env"; id: string; name: string } | null
  >(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [envDeleteOpen, setEnvDeleteOpen] = useState(false);
  const [envsToDelete, setEnvsToDelete] = useState<Set<string>>(new Set());
  const [envDeleteConfirm, setEnvDeleteConfirm] = useState("");

  // Backfill the default environments for projects created before they were seeded.
  const backfilled = useRef(new Set<string>());
  useEffect(() => {
    if (!project || envsLoading || !environments || environments.length > 0) return;
    if (backfilled.current.has(project.id)) return;
    backfilled.current.add(project.id);
    (async () => {
      for (const name of DEFAULT_ENVS) {
        try {
          await createEnvironment({ project: project.id, name }).unwrap();
        } catch {
          /* already exists or vault unavailable */
        }
      }
    })();
  }, [project, envsLoading, environments, createEnvironment]);

  const [projectDialog, setProjectDialog] = useState(false);
  const [envDialog, setEnvDialog] = useState(false);
  const [tokenDialog, setTokenDialog] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newEnvName, setNewEnvName] = useState("");
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [apiEnv, setApiEnv] = useState("");
  const [busy, setBusy] = useState(false);

  const effectiveApiEnv = envNames.includes(apiEnv) ? apiEnv : (selectedEnv || envNames[0] || "");

  const apiBase = useMemo(
    () => (typeof window === "undefined" ? "" : `${window.location.protocol}//${window.location.hostname}:8084`),
    [],
  );
  const envEndpoint = `${apiBase}/v1/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(effectiveApiEnv)}`;
  const tokenForSnippet = revealedToken ?? "obk_vault_…";
  const envDownloadUrl = (env: string) =>
    `${obeliskApiBaseUrl}/vault/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(env)}/env`;

  // unique keys across all environments, one row each
  const rows = useMemo<Row[]>(() => {
    const byKey = new Map<string, Row>();
    for (const [env, list] of Object.entries(matrix ?? {})) {
      for (const sec of list) {
        let r = byKey.get(sec.name);
        if (!r) {
          r = { key: sec.name, description: "", cells: {} };
          byKey.set(sec.name, r);
        }
        r.cells[env] = sec;
        if (!r.description && sec.description) r.description = sec.description;
      }
    }
    const q = query.trim().toLowerCase();
    return [...byKey.values()]
      .filter((r) => !q || r.key.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [matrix, query]);

  const totalKeys = useMemo(() => {
    const set = new Set<string>();
    for (const list of Object.values(matrix ?? {})) for (const s of list) set.add(s.name);
    return set.size;
  }, [matrix]);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    return (projects ?? []).filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [projects, projectQuery]);

  if (statusLoading || projectsLoading) {
    return <Skeleton className="h-48 w-full" />;
  }

  const gridCols = `minmax(11rem,1.1fr) repeat(${Math.max(visibleEnvs.length, 1)}, minmax(9rem,1fr)) 5.5rem`;
  const tableMinWidth = `${11 + visibleEnvs.length * 9 + 5.5}rem`;

  async function save(env: string, name: string, value: string, description?: string) {
    try {
      await putSecret({ project: projectId, env, name, value, description }).unwrap();
      return true;
    } catch (e) {
      toast.error(rtkErrorMessage(e));
      return false;
    }
  }

  async function commitCell(row: Row, env: string) {
    const original = row.cells[env]?.value ?? "";
    const next = draft ?? original;
    if (next === "" || next === original) {
      setEditing(null);
      setDraft(null);
      return;
    }
    setBusy(true);
    const ok = await save(env, row.key, next, row.cells[env]?.description ?? row.description);
    setBusy(false);
    if (ok) {
      toast.success(`${row.key} · ${env} saved`);
      setEditing(null);
      setDraft(null);
    }
  }

  async function saveDescription(row: Row) {
    setBusy(true);
    let ok = true;
    for (const [env, sec] of Object.entries(row.cells)) {
      if (!sec || sec.value === undefined) continue;
      ok = (await save(env, row.key, sec.value, draftDesc)) && ok;
    }
    setBusy(false);
    if (ok) {
      toast.success("Description saved");
      setExpanded(null);
    }
  }

  async function removeKey(row: Row) {
    setBusy(true);
    try {
      for (const env of Object.keys(row.cells)) {
        if (row.cells[env]) await deleteSecret({ project: projectId, env, name: row.key }).unwrap();
      }
      toast.success(`${row.key} deleted`);
      setConfirmDel(null);
      setExpanded(null);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      if (deleteTarget.kind === "project") {
        await deleteProject({ project: deleteTarget.id }).unwrap();
        setProjectId("");
      } else {
        await deleteEnvironment({ project: projectId, env: deleteTarget.id }).unwrap();
        setEnvChoice(ALL);
        setExpanded(null);
      }
      toast.success(`${deleteTarget.name} deleted`);
      setDeleteTarget(null);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /** Fetch and save as .env.<project>.<environment> (e.g. .env.artemis.staging). */
  async function downloadEnv(env: string) {
    try {
      const res = await fetch(envDownloadUrl(env), { credentials: "same-origin" });
      if (!res.ok) {
        throw new Error(res.status === 503 ? "Vault is locked — unlock it on Platform first" : `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const safe = (v: string) => v.replace(/[^\w.-]+/g, "-");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `.env.${safe(projectId)}.${safe(env)}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download failed");
    }
  }

  async function confirmDeleteEnvs() {
    const names = [...envsToDelete];
    if (names.length === 0) return;
    setBusy(true);
    let failed = 0;
    for (const env of names) {
      try {
        await deleteEnvironment({ project: projectId, env }).unwrap();
      } catch (e) {
        failed++;
        toast.error(`${env}: ${rtkErrorMessage(e)}`);
      }
    }
    setBusy(false);
    if (names.includes(envChoice)) setEnvChoice(ALL);
    setExpanded(null);
    setEditing(null);
    if (failed === 0) {
      toast.success(`Deleted ${names.length} environment${names.length === 1 ? "" : "s"}`);
      setEnvDeleteOpen(false);
    }
  }

  function toggleReveal(key: string) {
    setWantValues(true);
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function openRow(row: Row) {
    if (expanded === row.key) {
      setExpanded(null);
      return;
    }
    setWantValues(true);
    setExpanded(row.key);
    setConfirmDel(null);
    setDraftDesc(row.description);
  }

  function startEdit(row: Row, env: string) {
    if (locked) return;
    setWantValues(true);
    setEditing({ key: row.key, env });
    setDraft(null);
  }

  const statusBadges = (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={locked ? "warning" : "success"}>
        {locked ? (
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            Locked
          </span>
        ) : (
          "Unlocked"
        )}
      </Badge>
      {status && <Badge variant="outline">rev {status.revision}</Badge>}
      <SyncBadge />
    </div>
  );

  const lockedBanner = locked ? (
    <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      <Lock className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
      <p className="text-muted-foreground">
        Secrets are encrypted at rest. Unlock blueprint crypto on{" "}
        <Link href="/platform" className="text-primary underline">
          Platform
        </Link>{" "}
        to view or edit values.
      </p>
    </div>
  ) : null;

  const gridStyle = { gridTemplateColumns: gridCols } as const;

  return (
    <div className="flex flex-col gap-5">
      {statusBadges}
      {lockedBanner}

      {!project ? (
        /* ───────── Level 1: projects ───────── */
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={projectQuery}
                onChange={(e) => setProjectQuery(e.target.value)}
                placeholder="Search projects…"
                className="!pl-10"
                aria-label="Search vault projects"
              />
            </div>
            <Button type="button" onClick={() => setProjectDialog(true)}>
              <Plus className="size-4" aria-hidden />
              New project
            </Button>
          </div>
          {filteredProjects.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 px-6 py-14 text-center">
              <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
                <KeyRound className="size-5" aria-hidden />
              </span>
              <p className="font-medium">{projects?.length ? "No matching projects" : "Create your first vault project"}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                A project is an app or repo. Each project has environments (development, staging, production) that hold its secrets.
              </p>
            </div>
          ) : (
            <ul className="overflow-hidden rounded-2xl border border-border/70 bg-card">
              {filteredProjects.map((p) => (
                <li key={p.id} className="flex items-center border-b border-border/60 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setProjectId(p.id)}
                    className="group flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <KeyRound className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate font-mono text-[11px] text-muted-foreground">{p.id}</span>
                    </span>
                    <span className="hidden text-xs text-muted-foreground sm:block">Created {fmtDate(p.created_at)}</span>
                    <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </button>
                  <Button
              type="button"
              variant="outline"
              size="sm"
              className="!h-9 gap-1.5 text-xs"
              disabled={envNames.length === 0}
              onClick={() => setDocsOpen(true)}
            >
              <BookOpen className="size-3.5" aria-hidden />
              Docs &amp; URLs
            </Button>

            <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="icon" size="icon" className="mr-3 size-7 shrink-0 shadow-none" aria-label={`Actions for ${p.name}`}>
                        <EllipsisVertical className="size-4" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onSelect={() => setProjectId(p.id)}>Open</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => {
                          setDeleteConfirm("");
                          setDeleteTarget({ kind: "project", id: p.id, name: p.name });
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        Delete project
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        /* ───────── Level 2: project → secrets matrix ───────── */
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              <button type="button" onClick={() => setProjectId("")} className="rounded-sm hover:text-foreground hover:underline">
                Projects
              </button>
              <ChevronRight className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate font-medium text-foreground">{project.name}</span>
            </nav>
            <p className="shrink-0 text-xs text-muted-foreground max-sm:hidden">
              {matrix ? `${totalKeys} key${totalKeys === 1 ? "" : "s"} · ` : ""}
              {envNames.length} environment{envNames.length === 1 ? "" : "s"}
            </p>
          </div>

          {/* toolbar: filter on the left, actions on the right, one control height (36px) */}
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={selectedEnv || ALL}
              onValueChange={(v) => {
                setEnvChoice(v);
                setEditing(null);
                setExpanded(null);
              }}
            >
              <SelectTrigger className="!h-9 w-48 !text-[13px]" aria-label="Environment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All environments</SelectItem>
                {sortedEnvs.map((e) => (
                  <SelectItem key={e.id} value={e.name}>
                    <span className="inline-flex items-center gap-2">
                      <span className={cn("size-2 rounded-full", envTone(e.name))} aria-hidden />
                      {e.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="relative min-w-44 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search secrets…"
                className="!h-9 !pl-9 !text-[13px]"
                aria-label="Search secrets"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              size="icon"
              className={cn("!size-9", revealAll && "bg-muted")}
              disabled={locked}
              aria-pressed={revealAll}
              aria-label={revealAll ? "Hide all values" : "Reveal all values"}
              title={revealAll ? "Hide all values" : "Reveal all values"}
              onClick={() => {
                setWantValues(true);
                setRevealAll((v) => !v);
              }}
            >
              {revealAll ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="!h-9 gap-1.5 text-xs"
              disabled={envNames.length === 0}
              onClick={() => setDocsOpen(true)}
            >
              <BookOpen className="size-3.5" aria-hidden />
              Docs &amp; URLs
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" className="!size-9" aria-label="More actions" title="More actions">
                  <EllipsisVertical className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>Secrets</DropdownMenuLabel>
                <DropdownMenuItem disabled={locked || envNames.length === 0} onSelect={() => setImportOpen(true)}>
                  <Upload className="size-4" aria-hidden />
                  Import secrets
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={envNames.length === 0}
                  onSelect={() => {
                    setRevealedToken(null);
                    setApiEnv(selectedEnv || envNames[0] || "");
                    setTokenDialog(true);
                  }}
                >
                  <KeyRound className="size-4" aria-hidden />
                  API access
                </DropdownMenuItem>
                {selectedEnv ? (
                  <DropdownMenuItem onSelect={() => void downloadEnv(selectedEnv)}>
                    <Download className="size-4" aria-hidden />
                    Download .env
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={sortedEnvs.length === 0}>
                      <Download className="size-4" aria-hidden />
                      Download .env
                    </DropdownMenuSubTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuSubContent className="w-44">
                        {sortedEnvs.map((e) => (
                          <DropdownMenuItem key={e.id} onSelect={() => void downloadEnv(e.name)}>
                            <span className={cn("size-2 rounded-full", envTone(e.name))} aria-hidden />
                            {e.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuPortal>
                  </DropdownMenuSub>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Project</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => setEnvDialog(true)}>
                  <Plus className="size-4" aria-hidden />
                  Add environment
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={sortedEnvs.length === 0}
                  className="text-destructive focus:text-destructive"
                  onSelect={() => {
                    setEnvsToDelete(new Set());
                    setEnvDeleteConfirm("");
                    setEnvDeleteOpen(true);
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                  Delete environments
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => {
                    setDeleteConfirm("");
                    setDeleteTarget({ kind: "project", id: project.id, name: project.name });
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                  Delete project
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              className="!h-9 !px-4 !text-[13px]"
              disabled={locked || envNames.length === 0}
              onClick={() => setAddOpen(true)}
            >
              <Plus className="size-4" aria-hidden />
              Add secret
            </Button>
          </div>

          {envsLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : envNames.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 px-6 py-12 text-center">
              <p className="font-medium">No environments yet</p>
              <Button type="button" onClick={() => setEnvDialog(true)}>
                <Plus className="size-4" aria-hidden />
                Add environment
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card">
              <div style={{ minWidth: tableMinWidth }}>
                {/* header */}
                <div
                  className="grid-sticky-first grid items-center gap-3 border-b border-border/70 bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                  style={gridStyle}
                >
                  <span>
                    Key{" "}
                    <span className="font-normal normal-case tracking-normal">
                      {matrix ? `· ${rows.length}${query ? `/${totalKeys}` : ""}` : ""}
                    </span>
                  </span>
                  {visibleEnvs.map((e) => (
                    <span key={e.id} className="inline-flex items-center gap-1.5 truncate">
                      <span className={cn("size-2 shrink-0 rounded-full", envTone(e.name))} aria-hidden />
                      {e.name}
                    </span>
                  ))}
                  <span />
                </div>

                {matrixLoading ? (
                  <div className="space-y-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : rows.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                    {totalKeys ? "No secrets match your search." : "No secrets yet — use “Add secret” or “Import” to get started."}
                  </p>
                ) : (
                  <ul>
                    {rows.map((row) => {
                      const open = expanded === row.key;
                      const rowRevealed = revealAll || revealedKeys.has(row.key);
                      const missing = visibleEnvs.filter((e) => !row.cells[e.name]).length;
                      return (
                        <li key={row.key} className="border-b border-border/60 last:border-b-0">
                          <div
                            className={cn(
                              "group grid items-center gap-3 px-4 py-1.5 text-sm transition-colors hover:bg-muted/30",
                              open && "bg-muted/30",
                            )}
                            style={gridStyle}
                          >
                            <button
                              type="button"
                              onClick={() => !locked && openRow(row)}
                              className="flex min-w-0 items-center gap-2 rounded-sm py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              title="Details"
                            >
                              <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="min-w-0">
                                <span className="block truncate font-mono text-[13px]">{row.key}</span>
                                {row.description ? (
                                  <span className="block truncate text-[11px] text-muted-foreground">{row.description}</span>
                                ) : null}
                              </span>
                            </button>

                            {visibleEnvs.map((e) => {
                              const sec = row.cells[e.name];
                              const isEditing = editing?.key === row.key && editing.env === e.name;
                              if (isEditing) {
                                return (
                                  <Input
                                    key={e.id}
                                    autoFocus
                                    value={draft ?? sec?.value ?? ""}
                                    disabled={sec !== undefined && sec.value === undefined}
                                    onChange={(ev) => setDraft(ev.target.value)}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") void commitCell(row, e.name);
                                      if (ev.key === "Escape") {
                                        setEditing(null);
                                        setDraft(null);
                                      }
                                    }}
                                    onBlur={() => void commitCell(row, e.name)}
                                    className="!h-8 !rounded-lg font-mono text-xs"
                                    aria-label={`${row.key} value for ${e.name}`}
                                    autoComplete="off"
                                  />
                                );
                              }
                              return (
                                <div key={e.id} className="group/cell flex min-w-0 items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={locked}
                                    onClick={() => startEdit(row, e.name)}
                                    title={sec ? "Click to edit" : `Not set in ${e.name} — click to add`}
                                    className={cn(
                                      "min-w-0 flex-1 truncate rounded-md px-2 py-1 text-left font-mono text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                                      sec
                                        ? "text-foreground/85 hover:bg-muted"
                                        : "border border-dashed border-border/70 text-muted-foreground/80 hover:border-primary/50 hover:text-primary",
                                    )}
                                  >
                                    {sec
                                      ? rowRevealed && sec.value !== undefined
                                        ? sec.value || "(empty)"
                                        : "••••••••••••"
                                      : "empty"}
                                  </button>
                                  {sec?.value !== undefined && rowRevealed ? (
                                    <span className="opacity-0 transition-opacity group-hover/cell:opacity-100 focus-within:opacity-100">
                                      <CopyButton value={sec.value} label={`Copy ${row.key} (${e.name})`} />
                                    </span>
                                  ) : null}
                                </div>
                              );
                            })}

                            <div className="flex items-center justify-end gap-1">
                              {visibleEnvs.length > 1 && missing > 0 ? (
                                <span
                                  className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
                                  title={`Missing in ${missing} environment${missing === 1 ? "" : "s"}`}
                                >
                                  {missing} missing
                                </span>
                              ) : null}
                              <Button
                                type="button"
                                variant="icon"
                                size="icon"
                                className="size-7 shrink-0 shadow-none"
                                disabled={locked}
                                aria-label={rowRevealed ? `Hide ${row.key}` : `Reveal ${row.key}`}
                                onClick={() => toggleReveal(row.key)}
                              >
                                {rowRevealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                              </Button>
                            </div>
                          </div>

                          {open ? (
                            <form
                              className="space-y-3 border-t border-border/60 bg-muted/20 px-4 py-3"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void saveDescription(row);
                              }}
                            >
                              <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                                <div className="space-y-1.5">
                                  <Label htmlFor="sd">Description</Label>
                                  <Input id="sd" value={draftDesc} onChange={(e) => setDraftDesc(e.target.value)} placeholder="What is this secret for?" autoFocus />
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  Updated {fmtDate(Object.values(row.cells).find(Boolean)?.updated_at)} · set in{" "}
                                  {Object.values(row.cells).filter(Boolean).length}/{envNames.length} environments
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                {confirmDel === row.key ? (
                                  <div className="flex items-center gap-2 text-sm">
                                    <span className="text-destructive">Delete {row.key} from all environments?</span>
                                    <Button type="button" size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => removeKey(row)}>
                                      Yes, delete
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDel(null)}>
                                      Keep
                                    </Button>
                                  </div>
                                ) : (
                                  <Button type="button" size="sm" variant="outline" className="text-destructive" onClick={() => setConfirmDel(row.key)}>
                                    <Trash2 className="size-3.5" aria-hidden />
                                    Delete key
                                  </Button>
                                )}
                                <div className="flex gap-2">
                                  <Button type="button" size="sm" variant="outline" onClick={() => setExpanded(null)}>
                                    <X className="size-3.5" aria-hidden />
                                    Close
                                  </Button>
                                  <Button type="submit" size="sm" disabled={busy || draftDesc === row.description}>
                                    Save description
                                  </Button>
                                </div>
                              </div>
                            </form>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {blueprint?.repository && (
        <p className="text-xs text-muted-foreground">
          Off-appliance copy: encrypted <code>vault.snap.enc</code> in blueprint {blueprint.repository} when sync is active.
        </p>
      )}

      <Dialog open={projectDialog} onOpenChange={setProjectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New vault project</DialogTitle>
            <DialogDescription>
              Logical app or repo (e.g. my-saas).
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Label htmlFor="vault-project-name">Name</Label>
            <Input
              id="vault-project-name"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              autoFocus
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={busy || !newProjectName.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  const p = await createProject({
                    name: newProjectName.trim(),
                  }).unwrap();
                  setProjectId(p.id);
                  setProjectDialog(false);
                  setNewProjectName("");
                  toast.success("Project created");
                } catch (e) {
                  toast.error(rtkErrorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={envDialog} onOpenChange={setEnvDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New environment</DialogTitle>
            <DialogDescription>
              e.g. development, staging, production
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Label htmlFor="vault-env-name">Name</Label>
            <Input
              id="vault-env-name"
              value={newEnvName}
              onChange={(e) => setNewEnvName(e.target.value)}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={busy || !newEnvName.trim() || !projectId}
              onClick={async () => {
                setBusy(true);
                try {
                  const e = await createEnvironment({
                    project: projectId,
                    name: newEnvName.trim(),
                  }).unwrap();
                  setEnvChoice(e.name);
                  setEnvDialog(false);
                  setNewEnvName("");
                  toast.success("Environment created");
                } catch (err) {
                  toast.error(rtkErrorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={tokenDialog} onOpenChange={setTokenDialog}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>API access — {project?.name}</DialogTitle>
            <DialogDescription>
              One read-only token per project (all environments). Regenerating invalidates the previous token.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-5">
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Environment</h3>
              <Select value={effectiveApiEnv} onValueChange={(v) => { setApiEnv(v); setRevealedToken(null); }}>
                <SelectTrigger className="w-60">
                  <SelectValue placeholder="Select environment" />
                </SelectTrigger>
                <SelectContent>
                  {sortedEnvs.map((e) => (
                    <SelectItem key={e.id} value={e.name}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">1. Project token</h3>
              {revealedToken ? (
                <CodeBlock inline language="text" code={revealedToken} copyLabel="Copy token" />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Regenerate to get a new token. Any existing token for this project stops working immediately.
                </p>
              )}
              <Button
                type="button"
                variant="default"
                disabled={busy || !projectId || locked}
                onClick={async () => {
                  const hadToken = !!revealedToken;
                  setBusy(true);
                  try {
                    const res = await regenerateToken({ project: projectId }).unwrap();
                    setRevealedToken(res.token);
                    toast.success(hadToken ? "Token regenerated" : "Token ready");
                  } catch (e) {
                    toast.error(rtkErrorMessage(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Regenerate token
              </Button>
              <p className="text-xs text-muted-foreground">
                Read-only for project <code>{projectId}</code> (every environment). Shown once after each regenerate — store it in your CI secret store.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">2. Call the vault API</h3>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Base URL</dt>
                <dd className="font-mono">{apiBase} <span className="font-sans text-muted-foreground">(vault listener, port 8084 — use your appliance host or tailnet name)</span></dd>
                <dt className="text-muted-foreground">Auth header</dt>
                <dd className="font-mono">Authorization: Bearer obk_vault_…</dd>
                <dt className="text-muted-foreground">Path params</dt>
                <dd className="font-mono">project = {projectId}, env = {effectiveApiEnv}</dd>
              </dl>
              <div className="overflow-hidden rounded-lg border border-border/70 text-xs">
                {[
                  ["GET", "/env", ".env file (text/plain) — all secrets, KEY=value lines"],
                  ["GET", "/secrets", "JSON list of names + metadata (values redacted)"],
                  ["GET", "/secrets?values=true", "JSON list including values"],
                  ["GET", "/secrets/{name}", "One secret as JSON ({name, value, description})"],
                ].map(([m, path, desc]) => (
                  <div key={path} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 border-b border-border/60 px-3 py-1.5 last:border-b-0">
                    <span className="font-mono font-semibold text-emerald-500">{m}</span>
                    <span>
                      <code className="break-all">/v1/projects/{"{project}"}/environments/{"{env}"}{path}</code>
                      <span className="block text-muted-foreground">{desc}</span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Errors: <code>401</code> bad/missing token or wrong project/env, <code>404</code> unknown secret, <code>503</code> vault locked (unlock blueprint on Platform).
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">3. Copy a snippet</h3>
              {[
                ["Download .env", `curl -fsS -H "Authorization: Bearer ${tokenForSnippet}" \\\n  "${envEndpoint}/env" -o .env`],
                ["Load into your shell", `set -a; source <(curl -fsS -H "Authorization: Bearer ${tokenForSnippet}" \\\n  "${envEndpoint}/env"); set +a`],
                ["List as JSON", `curl -fsS -H "Authorization: Bearer ${tokenForSnippet}" \\\n  "${envEndpoint}/secrets?values=true"`],
                ["Single secret", `curl -fsS -H "Authorization: Bearer ${tokenForSnippet}" \\\n  "${envEndpoint}/secrets/API_KEY"`],
              ].map(([title, cmd]) => (
                <CodeBlock
                  key={title}
                  language="bash"
                  title={title}
                  code={cmd}
                  copyValue={cmd.replace(/\\\n\s*/g, " ")}
                  copyLabel={`Copy ${title}`}
                />
              ))}
            </section>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setTokenDialog(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={envDeleteOpen} onOpenChange={setEnvDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete environments</DialogTitle>
            <DialogDescription>
              Select the environments to delete from “{project?.name}”. Their secrets are permanently removed.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="overflow-hidden rounded-lg border border-border/70">
              <label className="flex cursor-pointer items-center gap-3 border-b border-border/60 bg-muted/40 px-3 py-2 text-sm font-medium">
                <Checkbox
                  checked={sortedEnvs.length > 0 && envsToDelete.size === sortedEnvs.length}
                  onCheckedChange={(v) =>
                    setEnvsToDelete(v === true ? new Set(sortedEnvs.map((e) => e.name)) : new Set())
                  }
                  aria-label="Select all environments"
                />
                Select all
              </label>
              <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto">
                {sortedEnvs.map((e) => {
                  const n = matrix?.[e.name]?.length;
                  return (
                    <li key={e.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                        <Checkbox
                          checked={envsToDelete.has(e.name)}
                          onCheckedChange={(v) =>
                            setEnvsToDelete((prev) => {
                              const next = new Set(prev);
                              if (v === true) next.add(e.name);
                              else next.delete(e.name);
                              return next;
                            })
                          }
                          aria-label={`Delete ${e.name}`}
                        />
                        <span className={cn("size-2 rounded-full", envTone(e.name))} aria-hidden />
                        <span className="flex-1">{e.name}</span>
                        {n !== undefined ? (
                          <span className="text-xs text-muted-foreground">
                            {n} secret{n === 1 ? "" : "s"}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="env-delete-confirm">
                Type <span className="font-mono font-semibold">confirm</span> to delete {envsToDelete.size || "the selected"} environment{envsToDelete.size === 1 ? "" : "s"}
              </Label>
              <Input
                id="env-delete-confirm"
                value={envDeleteConfirm}
                onChange={(e) => setEnvDeleteConfirm(e.target.value)}
                autoComplete="off"
                disabled={envsToDelete.size === 0}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEnvDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || envsToDelete.size === 0 || envDeleteConfirm.trim().toLowerCase() !== "confirm"}
              onClick={() => void confirmDeleteEnvs()}
            >
              Delete {envsToDelete.size || ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Delete {deleteTarget?.kind === "project" ? "project" : "environment"} “{deleteTarget?.name}”?
            </DialogTitle>
            <DialogDescription>
              {deleteTarget?.kind === "project"
                ? "This permanently deletes the project, all its environments and secrets, and revokes every API token for it."
                : "This permanently deletes the environment and all its secrets."}{" "}
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            <Label htmlFor="delete-confirm">
              Type <span className="font-mono font-semibold">{deleteTarget?.name}</span> to confirm
            </Label>
            <Input id="delete-confirm" value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} autoFocus autoComplete="off" />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy || deleteConfirm !== deleteTarget?.name} onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AddSecretSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        envs={envNames}
        defaultEnvs={selectedEnv ? [selectedEnv] : envNames}
        save={(env, name, value, description) => save(env, name, value, description)}
        onImport={() => setImportOpen(true)}
      />
      <ImportSecretsSheet
        open={importOpen}
        onOpenChange={setImportOpen}
        envs={envNames}
        defaultEnvs={selectedEnv ? [selectedEnv] : envNames}
        save={(env, name, value) => save(env, name, value)}
      />
      <VaultIntegrationDocs
        open={docsOpen}
        onOpenChange={setDocsOpen}
        projectId={projectId}
        environments={envNames}
        defaultEnv={selectedEnv || envNames[0] || "production"}
        token={revealedToken}
      />
    </div>
  );
}
