"use client";

import { CopyButton } from "@/components/services/copy-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  Sparkles,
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

  function toggleMember(ref: string, type: string, on: boolean) {
    const next = new Set(members);
    const nextDb = { ...instanceDatabases };
    const nextTenants = { ...instanceLogTenants };
    if (on) {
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
    setMembers(next);
    setInstanceDatabases(nextDb);
    setInstanceLogTenants(nextTenants);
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
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
                          <div className="flex items-center gap-2">
                            <code className="min-w-0 flex-1 break-all text-xs">
                              {tokenReveal.token}
                            </code>
                            <CopyButton
                              label="Bearer token"
                              value={tokenReveal.token}
                            />
                          </div>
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
                    >
                      <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
                        {`# Remote / edge (default)
curl -sS \\
  -H "Authorization: Bearer YOUR_TOKEN" \\
  "${discoveryAbsolute(accessProject.discovery_url)}"

# Same cluster (pod in another namespace)
curl -sS \\
  -H "Authorization: Bearer YOUR_TOKEN" \\
  "${discoveryAbsolute(accessProject.discovery_url)}?audience=in_cluster"`}
                      </pre>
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
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{edit ? "Edit project" : "New project"}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. vercel-webapp"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="project-discovery">Enable discovery URL</Label>
              <Switch
                id="project-discovery"
                checked={discovery}
                onCheckedChange={setDiscovery}
              />
            </div>
            <fieldset className="space-y-2">
              <legend className="px-0 text-sm font-medium">
                Data service instances
              </legend>
              <p className="text-xs text-muted-foreground">
                For PostgreSQL, MySQL, and MongoDB, choose which logical
                databases discovery may expose (defaults to bootstrap only).
                For VictoriaLogs, choose which org/project tenants to expose.
              </p>
              <div className="max-h-52 space-y-3 overflow-y-auto rounded-md border border-border p-3">
                {instances.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No instances yet — create them under Services.
                  </p>
                ) : (
                  instances.map((inst) => {
                    const member = members.has(inst.ref);
                    const dbNames = relationalDatabaseNamesFromStatus(
                      statusInstances,
                      inst.ref,
                    );
                    const showDbPicker =
                      member &&
                      isRelationalInstanceType(inst.type) &&
                      dbNames.length > 0;
                    const tenantNames = victoriaLogsTenantNamesFromStatus(
                      statusInstances,
                      inst.ref,
                    );
                    const showTenantPicker =
                      member &&
                      isVictoriaLogsInstanceType(inst.type) &&
                      tenantNames.length > 0;
                    const selected = instanceDatabases[inst.ref];
                    const selectedTenants = instanceLogTenants[inst.ref];
                    return (
                      <div key={inst.ref} className="space-y-1.5">
                        <label className="flex cursor-pointer items-center gap-2 text-sm">
                          <Checkbox
                            checked={member}
                            onCheckedChange={(on) =>
                              toggleMember(inst.ref, inst.type, !!on)
                            }
                          />
                          <span
                            className={
                              inst.enabled ? "" : "text-muted-foreground"
                            }
                          >
                            {inst.label}
                            {!inst.enabled ? " (disabled)" : ""}
                          </span>
                        </label>
                        {showDbPicker ? (
                          <div className="ml-6 space-y-1 border-l border-border/70 pl-3">
                            <p className="text-[11px] text-muted-foreground">
                              Logical databases
                            </p>
                            {dbNames.map((db) => (
                              <label
                                key={db}
                                className="flex cursor-pointer items-center gap-2 text-xs"
                              >
                                <Checkbox
                                  checked={selected?.has(db) ?? false}
                                  onCheckedChange={(on) =>
                                    toggleInstanceDatabase(inst.ref, db, !!on)
                                  }
                                />
                                <code className="text-[11px]">{db}</code>
                              </label>
                            ))}
                          </div>
                        ) : null}
                        {showTenantPicker ? (
                          <div className="ml-6 space-y-1 border-l border-border/70 pl-3">
                            <p className="text-[11px] text-muted-foreground">
                              Log tenants
                            </p>
                            {tenantNames.map((tenant) => (
                              <label
                                key={tenant}
                                className="flex cursor-pointer items-center gap-2 text-xs"
                              >
                                <Checkbox
                                  checked={selectedTenants?.has(tenant) ?? false}
                                  onCheckedChange={(on) =>
                                    toggleInstanceLogTenant(inst.ref, tenant, !!on)
                                  }
                                />
                                <code className="text-[11px]">{tenant}</code>
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="px-0 flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="size-3.5" aria-hidden />
                Exposure gateways
              </legend>
              <p className="text-xs text-muted-foreground">
                Include Kong HTTP gateways configured under Exposure. Discovery
                returns gateway URLs and bearer tokens when configured.
              </p>
              <div className="space-y-2 rounded-md border border-border p-3">
                {exposureMembers.map((ex) => (
                  <label
                    key={ex.ref}
                    className="flex cursor-pointer items-start gap-2 text-sm"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={members.has(ex.ref)}
                      onCheckedChange={(on) => {
                        const next = new Set(members);
                        if (on) next.add(ex.ref);
                        else next.delete(ex.ref);
                        setMembers(next);
                      }}
                    />
                    <span>
                      <span className="font-medium">{ex.label}</span>
                      <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                        {ex.ref}
                      </span>
                      {!ex.enabled ? (
                        <span className="text-xs text-muted-foreground">
                          Gateway disabled on Exposure
                        </span>
                      ) : !ex.configured ? (
                        <span className="text-xs text-amber-700 dark:text-amber-400">
                          Enable gateway token on Exposure first
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {tokenReveal && edit?.id === tokenReveal.projectId && (
              <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                <p className="text-xs font-medium">
                  Copy token now — it will not be shown again
                </p>
                <code className="block break-all text-xs">
                  {tokenReveal.token}
                </code>
                <CopyButton label="Bearer token" value={tokenReveal.token} />
              </div>
            )}
          </DialogBody>
          <DialogFooter>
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

/** Deterministic 32-bit hash so each project gets its own stable pattern. */
function hashString(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Static geometric banner (no filters/animation) seeded from the project id. */
function ProjectPattern({ seed, active }: { seed: string; active: boolean }) {
  const h = hashString(seed);
  const cell = 28;
  const cols = 14;
  const rows = 3;
  const shapes: React.ReactNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = hashString(`${h}:${r}:${c}`) % 7;
      const x = c * cell;
      const y = r * cell;
      const k = `${r}-${c}`;
      if (v === 0) {
        shapes.push(<path key={k} d={`M${x} ${y}h${cell}v${cell}z`} className="fill-current opacity-[0.18]" />);
      } else if (v === 1) {
        shapes.push(<path key={k} d={`M${x} ${y + cell}L${x + cell} ${y}v${cell}z`} className="fill-current opacity-[0.10]" />);
      } else if (v === 2) {
        shapes.push(<circle key={k} cx={x + cell / 2} cy={y + cell / 2} r={cell / 4} className="fill-current opacity-[0.22]" />);
      } else if (v === 3) {
        shapes.push(<path key={k} d={`M${x + cell / 2} ${y + 3}L${x + cell - 3} ${y + cell / 2}L${x + cell / 2} ${y + cell - 3}L${x + 3} ${y + cell / 2}z`} className="fill-none stroke-current opacity-30" strokeWidth={1} />);
      } else if (v === 4) {
        shapes.push(<path key={k} d={`M${x} ${y + cell}A${cell} ${cell} 0 0 1 ${x + cell} ${y}`} className="fill-none stroke-current opacity-25" strokeWidth={1} />);
      }
    }
  }
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${cols * cell} ${rows * cell}`}
      preserveAspectRatio="xMaxYMid slice"
      className={cn(
        "pointer-events-none absolute inset-0 size-full",
        active ? "text-primary" : "text-muted-foreground",
      )}
      style={{
        maskImage: "linear-gradient(to left, black 10%, transparent 85%)",
        WebkitMaskImage: "linear-gradient(to left, black 10%, transparent 85%)",
      }}
    >
      {shapes}
    </svg>
  );
}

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
    <article className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm transition-[border-color,box-shadow] duration-150 hover:border-primary/50 hover:shadow-rb-2">
      <div
        className={cn(
          "relative overflow-hidden border-b border-border/60 bg-gradient-to-br to-transparent px-4 pb-3.5 pt-4",
          hasDiscovery ? "from-primary/15" : "from-muted",
        )}
      >
        <ProjectPattern seed={p.id} active={hasDiscovery} />
        <div className="relative flex items-start gap-3">
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl ring-1",
              hasDiscovery
                ? "bg-primary/20 text-primary ring-primary/30"
                : "bg-muted text-muted-foreground ring-border",
            )}
          >
            <FolderKanban className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={onEdit}
              className="block max-w-full truncate rounded-sm text-left text-base font-semibold leading-tight outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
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
                className="size-7 shrink-0 shadow-none"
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
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="grid grid-cols-3 gap-2">
          <Stat value={members.length} label={members.length === 1 ? "Member" : "Members"} />
          <Stat value={kinds.length} label={kinds.length === 1 ? "Type" : "Types"} />
          <Stat value={dbCount || "All"} label="Databases" />
        </div>

        {kinds.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {kinds.map(([label, { icon: Icon, n }]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground/80"
              >
                <Icon className="size-3 text-muted-foreground" aria-hidden />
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
                  className="max-w-full truncate rounded-md border border-border/60 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/75"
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
                    ? "bg-emerald-500"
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
              className="h-7 gap-1.5 px-2.5 text-xs"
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
    <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
      <div className="text-base font-semibold leading-none tabular-nums">{value}</div>
      <div className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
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
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
          <Icon className="size-3.5 text-muted-foreground" aria-hidden />
          {title}
        </p>
        <CopyButton label={label} value={value} />
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
      <code className="mt-1.5 block break-all rounded-xl bg-muted px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground">
        {value}
      </code>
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
