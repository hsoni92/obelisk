"use client";

import { CodeBlock } from "@/components/ui/code-block";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  rtkErrorMessage,
  statusPollOptions,
  useCreateProjectMutation,
  useDeleteProjectMutation,
  useGetMailConfigQuery,
  useGetOpenRouterConfigQuery,
  useGetProjectsQuery,
  useGetStatusQuery,
  usePatchProjectMutation,
  useRotateProjectDiscoveryTokenMutation,
} from "@/lib/api";
import {
  EXPOSURE_MAIL,
  EXPOSURE_OPENROUTER,
  exposureMemberLabel,
  isExposureMemberRef,
} from "@/lib/project-members";
import {
  isRelationalInstanceType,
  relationalDatabaseNamesFromStatus,
} from "@/lib/relational-databases";
import {
  isVictoriaLogsInstanceType,
  victoriaLogsTenantNamesFromStatus,
} from "@/lib/victoria-logs-tenants";
import type { ProjectView, ServiceInstance } from "@/lib/types";
import { toast } from "@/lib/toast";
import {
  MemberPicker,
  type PickerItem,
  type PickerScope,
} from "@/components/projects/member-picker";
import { Disclosure } from "@/components/ui/disclosure";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Boxes,
  EllipsisVertical,
  FolderKanban,
  Globe,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

function instanceRef(type: string, id: string) {
  return `${type}/${id}`;
}

function discoveryAbsolute(path: string) {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

function formatMemberRef(ref: string) {
  if (isExposureMemberRef(ref)) {
    return exposureMemberLabel(ref);
  }
  return ref;
}

type Props = {
  /** Increment from parent to open the new-project dialog. */
  createSignal?: number;
};

export function ProjectsPanel({ createSignal = 0 }: Props) {
  const { data: projects, isLoading } = useGetProjectsQuery();
  const { data: status } = useGetStatusQuery(undefined, statusPollOptions);
  const { data: openRouter } = useGetOpenRouterConfigQuery();
  const { data: mail } = useGetMailConfigQuery();
  const [createProject] = useCreateProjectMutation();
  const [patchProject] = usePatchProjectMutation();
  const [deleteProject] = useDeleteProjectMutation();
  const [rotateToken] = useRotateProjectDiscoveryTokenMutation();

  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<ProjectView | null>(null);
  const [name, setName] = useState("");
  const [members, setMembers] = useState<Set<string>>(() => new Set());
  const [instanceDatabases, setInstanceDatabases] = useState<
    Record<string, Set<string>>
  >({});
  const [instanceLogTenants, setInstanceLogTenants] = useState<
    Record<string, Set<string>>
  >({});
  const [discovery, setDiscovery] = useState(false);
  const [tokenReveal, setTokenReveal] = useState<{
    projectId: string;
    token: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [accessId, setAccessId] = useState<string | null>(null);

  const prevCreateSignal = useRef(0);
  useEffect(() => {
    if (createSignal > prevCreateSignal.current) {
      prevCreateSignal.current = createSignal;
      resetForm();
      setOpen(true);
    }
  }, [createSignal]);

  const statusInstances = status?.instances;

  const instances = useMemo(() => {
    const list = statusInstances ?? [];
    return list.map((i) => ({
      ref: instanceRef(i.type, i.id),
      type: i.type,
      label: i.display_name?.trim() || `${i.type}/${i.id}`,
      enabled: i.enabled,
    }));
  }, [statusInstances]);

  const exposureMembers = useMemo(
    () => [
      {
        ref: EXPOSURE_OPENROUTER,
        label: exposureMemberLabel(EXPOSURE_OPENROUTER),
        enabled: openRouter?.enabled ?? false,
        configured: openRouter?.gateway_token_configured ?? false,
      },
      {
        ref: EXPOSURE_MAIL,
        label: exposureMemberLabel(EXPOSURE_MAIL),
        enabled: mail?.enabled ?? false,
        configured: mail?.gateway_token_configured ?? false,
      },
    ],
    [mail, openRouter],
  );

  const pickerItems = useMemo<PickerItem[]>(
    () => [
      ...instances.map((i) => ({
        ref: i.ref,
        label: i.label,
        type: i.type,
        enabled: i.enabled,
      })),
      ...exposureMembers.map((ex) => ({
        ref: ex.ref,
        label: ex.label,
        type: "gateway",
        enabled: true,
        note: !ex.enabled
          ? { tone: "muted" as const, text: "Gateway disabled on Exposure" }
          : !ex.configured
            ? { tone: "warn" as const, text: "Enable gateway token on Exposure first" }
            : undefined,
      })),
    ],
    [instances, exposureMembers],
  );
  const typeByRef = useMemo(
    () => new Map(pickerItems.map((i) => [i.ref, i.type])),
    [pickerItems],
  );

  function databaseSelectionForProject(
    p: ProjectView,
    instList: ServiceInstance[] | undefined,
  ): Record<string, Set<string>> {
    const dbMap: Record<string, Set<string>> = {};
    for (const ref of p.instance_ids ?? []) {
      const names = relationalDatabaseNamesFromStatus(instList, ref);
      if (names.length === 0) continue;
      const scoped = p.instance_databases?.[ref];
      dbMap[ref] =
        scoped?.length && scoped.length > 0
          ? new Set(scoped.map((n) => n.toLowerCase()))
          : new Set(names);
    }
    return dbMap;
  }

  function logTenantSelectionForProject(
    p: ProjectView,
    instList: ServiceInstance[] | undefined,
  ): Record<string, Set<string>> {
    const tenantMap: Record<string, Set<string>> = {};
    for (const ref of p.instance_ids ?? []) {
      const names = victoriaLogsTenantNamesFromStatus(instList, ref);
      if (names.length === 0) continue;
      const scoped = p.instance_log_tenants?.[ref];
      tenantMap[ref] =
        scoped?.length && scoped.length > 0
          ? new Set(scoped.map((n) => n.toLowerCase()))
          : new Set(names);
    }
    return tenantMap;
  }

  function resetForm(p?: ProjectView) {
    setEdit(p ?? null);
    setName(p?.name ?? "");
    setMembers(new Set(p?.instance_ids ?? []));
    setInstanceDatabases(p ? databaseSelectionForProject(p, statusInstances) : {});
    setInstanceLogTenants(
      p ? logTenantSelectionForProject(p, statusInstances) : {},
    );
    setDiscovery(p?.discovery_enabled ?? false);
    if (!p) setTokenReveal(null);
  }

  /** Add or remove many members at once, seeding default database/tenant scope. */
  function setMembersBulk(refs: string[], on: boolean) {
    const next = new Set(members);
    const nextDb = { ...instanceDatabases };
    const nextTenants = { ...instanceLogTenants };
    for (const ref of refs) {
      const type = typeByRef.get(ref) ?? "";
      if (on) {
        if (next.has(ref)) continue;
        next.add(ref);
        if (isRelationalInstanceType(type)) {
          const names = relationalDatabaseNamesFromStatus(statusInstances, ref);
          nextDb[ref] = new Set(names.length > 0 ? [names[0]!] : ["default"]);
        }
        if (isVictoriaLogsInstanceType(type)) {
          const names = victoriaLogsTenantNamesFromStatus(statusInstances, ref);
          nextTenants[ref] = new Set(names.length > 0 ? [names[0]!] : ["default"]);
        }
      } else {
        next.delete(ref);
        delete nextDb[ref];
        delete nextTenants[ref];
      }
    }
    setMembers(next);
    setInstanceDatabases(nextDb);
    setInstanceLogTenants(nextTenants);
  }

  function scopeFor(ref: string): PickerScope | null {
    const type = typeByRef.get(ref) ?? "";
    if (isRelationalInstanceType(type)) {
      const options = relationalDatabaseNamesFromStatus(statusInstances, ref);
      if (options.length === 0) return null;
      return {
        noun: "databases",
        icon: "database",
        options,
        selected: instanceDatabases[ref] ?? new Set(),
      };
    }
    if (isVictoriaLogsInstanceType(type)) {
      const options = victoriaLogsTenantNamesFromStatus(statusInstances, ref);
      if (options.length === 0) return null;
      return {
        noun: "log tenants",
        icon: "logs",
        options,
        selected: instanceLogTenants[ref] ?? new Set(),
      };
    }
    return null;
  }

  function onScopeToggle(ref: string, value: string, on: boolean) {
    const type = typeByRef.get(ref) ?? "";
    if (isVictoriaLogsInstanceType(type)) toggleInstanceLogTenant(ref, value, on);
    else toggleInstanceDatabase(ref, value, on);
  }

  function onScopeAll(ref: string, on: boolean) {
    const scope = scopeFor(ref);
    if (!scope) return;
    const next = on ? new Set(scope.options) : new Set<string>();
    if (isVictoriaLogsInstanceType(typeByRef.get(ref) ?? "")) {
      setInstanceLogTenants({ ...instanceLogTenants, [ref]: next });
    } else {
      setInstanceDatabases({ ...instanceDatabases, [ref]: next });
    }
  }

  function toggleInstanceDatabase(ref: string, db: string, on: boolean) {
    const cur = new Set(instanceDatabases[ref] ?? []);
    if (on) cur.add(db.toLowerCase());
    else cur.delete(db.toLowerCase());
    setInstanceDatabases({ ...instanceDatabases, [ref]: cur });
  }

  function buildInstanceDatabasesPayload(): Record<string, string[]> | null {
    const out: Record<string, string[]> = {};
    for (const ref of members) {
      if (isExposureMemberRef(ref)) continue;
      const slash = ref.indexOf("/");
      if (slash < 0) continue;
      const type = ref.slice(0, slash);
      if (!isRelationalInstanceType(type)) continue;
      const selected = [...(instanceDatabases[ref] ?? [])].sort();
      if (selected.length === 0) {
        return null;
      }
      out[ref] = selected;
    }
    return out;
  }

  function buildInstanceLogTenantsPayload(): Record<string, string[]> | null {
    const out: Record<string, string[]> = {};
    for (const ref of members) {
      if (isExposureMemberRef(ref)) continue;
      const slash = ref.indexOf("/");
      if (slash < 0) continue;
      const type = ref.slice(0, slash);
      if (!isVictoriaLogsInstanceType(type)) continue;
      const selected = [...(instanceLogTenants[ref] ?? [])].sort();
      if (selected.length === 0) {
        return null;
      }
      out[ref] = selected;
    }
    return out;
  }

  function toggleInstanceLogTenant(ref: string, tenant: string, on: boolean) {
    const cur = new Set(instanceLogTenants[ref] ?? []);
    if (on) cur.add(tenant.toLowerCase());
    else cur.delete(tenant.toLowerCase());
    setInstanceLogTenants({ ...instanceLogTenants, [ref]: cur });
  }

  async function save() {
    const n = name.trim();
    if (!n) {
      toast.error("Name required");
      return;
    }
    const instance_databases = buildInstanceDatabasesPayload();
    if (instance_databases === null) {
      toast.error("Select at least one database for each relational instance");
      return;
    }
    const instance_log_tenants = buildInstanceLogTenantsPayload();
    if (instance_log_tenants === null) {
      toast.error("Select at least one log tenant for each VictoriaLogs instance");
      return;
    }
    setBusy(true);
    try {
      const instance_ids = [...members];
      if (edit) {
        await patchProject({
          id: edit.id,
          body: {
            name: n,
            instance_ids,
            instance_databases,
            instance_log_tenants,
            discovery_enabled: discovery,
          },
        }).unwrap();
        toast.success("Project updated");
      } else {
        await createProject({
          name: n,
          instance_ids,
          instance_databases,
          instance_log_tenants,
          discovery_enabled: discovery,
        }).unwrap();
        toast.success("Project created");
      }
      setOpen(false);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await deleteProject(id).unwrap();
      toast.success("Project deleted");
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function rotate(id: string) {
    setBusy(true);
    try {
      const res = await rotateToken(id).unwrap();
      setTokenReveal({ projectId: id, token: res.token });
      toast.success("Discovery token ready — copy it below");
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const accessProject =
    projects?.find((p) => p.id === accessId) ?? null;

  function openEdit(p: ProjectView) {
    resetForm(p);
    setOpen(true);
  }

  function confirmRemove(p: ProjectView) {
    if (window.confirm(`Delete project "${p.name}"? This cannot be undone.`)) {
      void remove(p.id);
    }
  }

  return (
    <div className="space-y-4">
      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : (projects?.length ?? 0) === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 px-6 py-12 text-center">
          <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
            <FolderKanban className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-sm font-medium">No projects yet</p>
            <p className="text-metadata text-muted-foreground">
              Group services and gateways, then share one discovery endpoint.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              resetForm();
              setOpen(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            New project
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects!.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              busy={busy}
              onEdit={() => openEdit(p)}
              onAccess={() => setAccessId(p.id)}
              onDelete={() => confirmRemove(p)}
            />
          ))}
        </div>
      )}

      <Dialog
        open={!!accessProject}
        onOpenChange={(o) => !o && setAccessId(null)}
      >
        <DialogContent className="max-w-lg">
          {accessProject && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <KeyRound className="size-4 text-primary" aria-hidden />
                  Client access · {accessProject.name}
                </DialogTitle>
                <DialogDescription>
                  Call the discovery endpoint with a Bearer token (header only).
                  The response contains connection URLs — treat it like a
                  password. For workloads on the same k3s cluster, append{" "}
                  <code className="text-xs">?audience=in_cluster</code> to the
                  discovery URL.
                </DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4 text-sm">
                {accessProject.discovery_url ? (
                  <>
                    <AccessStep n={1} title="Discovery endpoint (GET)">
                      <div className="space-y-4">
                        <AccessUrlRow
                          icon={Globe}
                          title="Remote / edge"
                          hint="Vercel, Railway, LAN"
                          label="Discovery URL (edge)"
                          value={discoveryAbsolute(accessProject.discovery_url)}
                        />
                        {accessProject.discovery_kong_in_cluster_url ? (
                          <AccessUrlRow
                            icon={Boxes}
                            title="In-cluster"
                            hint="Pod on this k3s · returns Service DNS"
                            label="Discovery URL (in-cluster)"
                            value={accessProject.discovery_kong_in_cluster_url}
                          />
                        ) : accessProject.discovery_url_in_cluster ? (
                          <AccessUrlRow
                            icon={Boxes}
                            title="In-cluster"
                            hint="Append to the Kong or admin base URL"
                            label="Discovery path (in-cluster)"
                            value={accessProject.discovery_url_in_cluster}
                          />
                        ) : null}
                      </div>
                    </AccessStep>
                    <AccessStep n={2} title="Bearer token">
                      {tokenReveal?.projectId === accessProject.id ? (
                        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                          <p className="text-xs font-medium">
                            Copy now — this token is not stored in the UI
                          </p>
                          <CodeBlock inline language="text" code={tokenReveal.token} copyLabel="Copy bearer token" />
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {accessProject.discovery_configured
                            ? "A token exists in the cluster (not shown again). Rotate to issue a new one."
                            : "Not set yet — generate a token and copy it once."}
                        </p>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        className="mt-2"
                        disabled={busy}
                        onClick={() => void rotate(accessProject.id)}
                      >
                        <RefreshCw className="size-3.5" aria-hidden />
                        {accessProject.discovery_configured
                          ? "Rotate token"
                          : "Generate token"}
                      </Button>
                    </AccessStep>
                    <Disclosure
                      title="Example curl"
                      icon={<Terminal className="size-3.5" aria-hidden />}
                      contentClassName="p-0"
                    >
                      <CodeBlock
                        flush
                        language="bash"
                        maxLines={12}
                        code={`# Remote / edge (default)
curl -sS \\
  -H "Authorization: Bearer YOUR_TOKEN" \\
  "${discoveryAbsolute(accessProject.discovery_url)}"

# Same cluster (pod in another namespace)
curl -sS \\
  -H "Authorization: Bearer YOUR_TOKEN" \\
  "${discoveryAbsolute(accessProject.discovery_url)}?audience=in_cluster"`}
                      />
                    </Disclosure>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Discovery is off for this project. Enable it from Edit.
                  </p>
                )}
              </DialogBody>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-[min(92dvh,760px)] max-w-5xl">
          <DialogHeader>
            <DialogTitle>{edit ? "Edit project" : "New project"}</DialogTitle>
            <DialogDescription>
              Choose which services and gateways this project can discover.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-5 space-y-0 overflow-y-auto lg:overflow-hidden">
            <div className="grid shrink-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <div className="space-y-1.5">
                <Label htmlFor="project-name">Name</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. vercel-webapp"
                />
              </div>
              <label
                htmlFor="project-discovery"
                className="flex cursor-pointer items-center justify-between gap-3 self-end rounded-xl border border-border bg-muted/30 px-3.5 py-2.5"
              >
                <span>
                  <span className="block text-sm font-medium">Discovery URL</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Let clients fetch connection details
                  </span>
                </span>
                <Switch
                  id="project-discovery"
                  checked={discovery}
                  onCheckedChange={setDiscovery}
                />
              </label>
            </div>

            <MemberPicker
              items={pickerItems}
              selected={members}
              onSetMany={setMembersBulk}
              scopeFor={scopeFor}
              onScopeToggle={onScopeToggle}
              onScopeAll={onScopeAll}
            />
            {tokenReveal && edit?.id === tokenReveal.projectId && (
              <div className="shrink-0 space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                <p className="text-xs font-medium">
                  Copy token now — it will not be shown again
                </p>
                <CodeBlock inline language="text" code={tokenReveal.token} copyLabel="Copy bearer token" />
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <span className="mr-auto text-xs text-muted-foreground">
              {members.size} {members.size === 1 ? "member" : "members"} selected
            </span>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const MAX_CHIPS = 4;

function memberKind(ref: string): { label: string; icon: LucideIcon } {
  if (isExposureMemberRef(ref)) return { label: "gateway", icon: Globe };
  const type = ref.split("/")[0] || "service";
  return { label: type, icon: Boxes };
}

function ProjectCard({
  project: p,
  busy,
  onEdit,
  onAccess,
  onDelete,
}: {
  project: ProjectView;
  busy: boolean;
  onEdit: () => void;
  onAccess: () => void;
  onDelete: () => void;
}) {
  const members = useMemo(() => p.instance_ids ?? [], [p.instance_ids]);
  const shown = members.slice(0, MAX_CHIPS);
  const extra = members.length - shown.length;
  const hasDiscovery = p.discovery_enabled && !!p.discovery_url;

  const kinds = useMemo(() => {
    const m = new Map<string, { icon: LucideIcon; n: number }>();
    for (const ref of members) {
      const { label, icon } = memberKind(ref);
      const cur = m.get(label);
      m.set(label, { icon, n: (cur?.n ?? 0) + 1 });
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [members]);

  const dbCount = Object.values(p.instance_databases ?? {}).reduce((a, d) => a + d.length, 0);

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-rb-2",
        hasDiscovery
          ? "border-secondary/30 hover:border-secondary/60"
          : "border-border/70 hover:border-border",
      )}
    >
      {/* Accent rail */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-x-0 top-0 h-1",
          hasDiscovery
            ? "bg-gradient-to-r from-secondary via-secondary/70 to-secondary/20"
            : "bg-gradient-to-r from-border to-transparent",
        )}
      />
      <div
        className={cn(
          "flex items-start gap-3.5 bg-gradient-to-b px-5 pb-4 pt-6 to-transparent",
          hasDiscovery ? "from-secondary/10" : "from-muted/60",
        )}
      >
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-xl shadow-sm ring-1 ring-inset",
            hasDiscovery
              ? "bg-gradient-to-br from-secondary to-secondary/80 text-secondary-foreground ring-white/20"
              : "bg-muted text-muted-foreground ring-border",
          )}
        >
          <FolderKanban className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onEdit}
            className="block max-w-full truncate rounded-sm text-left text-[15px] font-semibold leading-tight tracking-tight outline-none hover:text-secondary focus-visible:ring-2 focus-visible:ring-ring"
            title="Edit project"
          >
            {p.name}
          </button>
          <span className="mt-1 block truncate font-mono text-[11px] text-muted-foreground">
            {p.id}
          </span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="icon"
              size="icon"
              className="-mr-1.5 -mt-1 size-8 shrink-0 shadow-none"
              aria-label={`Actions for ${p.name}`}
            >
              <EllipsisVertical className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil className="size-4" aria-hidden />
              Edit members
            </DropdownMenuItem>
            {hasDiscovery ? (
              <DropdownMenuItem onSelect={onAccess}>
                <KeyRound className="size-4" aria-hidden />
                Client access
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={busy}
              className="text-destructive focus:text-destructive"
              onSelect={onDelete}
            >
              <Trash2 className="size-4" aria-hidden />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex flex-1 flex-col gap-4 px-5 pb-5">
        <div className="grid grid-cols-3 divide-x divide-secondary/15 rounded-xl border border-secondary/15 bg-secondary/[0.06] py-3">
          <Stat value={members.length} label={members.length === 1 ? "Member" : "Members"} />
          <Stat value={kinds.length} label={kinds.length === 1 ? "Type" : "Types"} />
          <Stat value={dbCount || "All"} label="Databases" />
        </div>

        {kinds.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {kinds.map(([label, { icon: Icon, n }]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1 rounded-full bg-secondary/10 px-2.5 py-0.5 text-[11px] font-medium text-foreground/85 ring-1 ring-inset ring-secondary/20"
              >
                <Icon className="size-3 text-secondary" aria-hidden />
                {label}
                <span className="text-muted-foreground">×{n}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className="flex min-h-6 flex-wrap items-center gap-1.5">
          {members.length === 0 ? (
            <span className="text-xs text-muted-foreground">No members yet — edit to add services.</span>
          ) : (
            <>
              {shown.map((m) => (
                <span
                  key={m}
                  className="max-w-full truncate rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/75"
                  title={formatMemberRef(m)}
                >
                  {formatMemberRef(m)}
                </span>
              ))}
              {extra > 0 ? (
                <span className="rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  +{extra} more
                </span>
              ) : null}
            </>
          )}
        </div>

        <footer className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className={cn(
                "size-1.5 rounded-full",
                hasDiscovery
                  ? p.discovery_configured
                    ? "bg-secondary ring-4 ring-secondary/20"
                    : "bg-amber-500"
                  : "bg-muted-foreground/40",
              )}
              aria-hidden
            />
            {hasDiscovery
              ? p.discovery_configured
                ? "Discovery live"
                : "Token not generated"
              : "Discovery off"}
          </span>
          {hasDiscovery ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 border-secondary/40 px-2.5 text-xs text-secondary hover:bg-secondary/10 hover:text-secondary"
              onClick={onAccess}
            >
              <KeyRound className="size-3.5" aria-hidden />
              Client access
            </Button>
          ) : null}
        </footer>
      </div>
    </article>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="px-3 text-center">
      <div className="text-xl font-semibold leading-none tabular-nums">{value}</div>
      <div className="mt-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
    </div>
  );
}

function AccessUrlRow({
  icon: Icon,
  title,
  hint,
  label,
  value,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  label: string;
  value: string;
}) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
        <Icon className="size-3.5 text-muted-foreground" aria-hidden />
        {title}
      </p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
      <CodeBlock inline className="mt-1.5" language="url" code={value} copyLabel={`Copy ${label}`} />
    </div>
  );
}

function AccessStep({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        {children}
      </div>
    </div>
  );
}
