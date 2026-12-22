"use client";

import { useCallback, useId, useMemo, useState } from "react";
import {
  Check,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
  Variable,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  useGetVaultEnvironmentsQuery,
  useGetVaultProjectsQuery,
  useGetVaultSecretsQuery,
  useGetVaultStatusQuery,
} from "@/lib/api";
import { formatVaultSecretRef, vaultRefLabel } from "@/lib/vault-secret-ref";
import { cn } from "@/lib/utils";
import type { EnvVar } from "./types";

const LS_PROJECT = "obelisk.deploy.vault.project";
const LS_ENV = "obelisk.deploy.vault.env";

export type EnvEntry =
  | { id: string; kind: "literal"; key: string; value: string }
  | {
      id: string;
      kind: "vault";
      key: string;
      projectId: string;
      env: string;
      secretName: string;
    };

function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function envEntriesToVars(entries: EnvEntry[]): EnvVar[] {
  const out: EnvVar[] = [];
  for (const e of entries) {
    const key = e.key.trim();
    if (!key) continue;
    if (e.kind === "literal") {
      out.push({ key, value: e.value });
    } else {
      out.push({
        key,
        secret_ref: formatVaultSecretRef(e.projectId, e.env, e.secretName),
      });
    }
  }
  return out;
}

export function envVarsToEntries(vars: EnvVar[]): EnvEntry[] {
  return vars.map((v) => {
    if (v.secret_ref) {
      const parts = v.secret_ref.replace(/^secret:/, "").replace(/^vault:/, "").split("/");
      if (parts.length === 3) {
        return {
          id: newId(),
          kind: "vault" as const,
          key: v.key,
          projectId: parts[0]!,
          env: parts[1]!,
          secretName: parts[2]!,
        };
      }
    }
    return { id: newId(), kind: "literal" as const, key: v.key, value: v.value ?? "" };
  });
}

export function keysFromImageInspect(keys: string[], existing: EnvEntry[]): EnvEntry[] {
  const have = new Set(existing.map((e) => e.key.trim().toUpperCase()));
  const added: EnvEntry[] = [];
  for (const k of keys) {
    const key = k.trim();
    if (!key || have.has(key.toUpperCase())) continue;
    have.add(key.toUpperCase());
    added.push({ id: newId(), kind: "literal", key, value: "" });
  }
  return [...existing, ...added];
}

export function EnvConfigurator({
  entries,
  onChange,
  className,
}: {
  entries: EnvEntry[];
  onChange: (next: EnvEntry[]) => void;
  className?: string;
}) {
  const pickId = useId();
  const { data: vaultStatus } = useGetVaultStatusQuery();
  const vaultReady = vaultStatus?.unlocked === true;
  const { data: projectsData, isLoading: projectsLoading } = useGetVaultProjectsQuery(undefined, {
    skip: !vaultReady,
  });
  const projects = Array.isArray(projectsData) ? projectsData : [];

  const [projectId, setProjectId] = useState(() =>
    typeof window === "undefined" ? "" : (sessionStorage.getItem(LS_PROJECT) ?? ""),
  );
  const [envName, setEnvName] = useState(() =>
    typeof window === "undefined" ? "" : (sessionStorage.getItem(LS_ENV) ?? ""),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [secretQ, setSecretQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

  const project = projects.find((p) => p.id === projectId);
  const { data: environmentsData, isLoading: envsLoading } = useGetVaultEnvironmentsQuery(
    { project: projectId },
    { skip: !projectId || !vaultReady },
  );
  const environments = Array.isArray(environmentsData) ? environmentsData : [];

  const sortedEnvs = useMemo(
    () => [...environments].sort((a, b) => a.name.localeCompare(b.name)),
    [environments],
  );

  const effectiveEnv =
    sortedEnvs.find((e) => e.name === envName)?.name ?? sortedEnvs[0]?.name ?? "";

  const { data: secretsData, isLoading: secretsLoading } = useGetVaultSecretsQuery(
    { project: projectId, env: effectiveEnv },
    { skip: !projectId || !effectiveEnv || !vaultReady },
  );
  const secrets = Array.isArray(secretsData) ? secretsData : [];

  const filteredSecrets = useMemo(() => {
    const q = secretQ.trim().toLowerCase();
    return secrets.filter((s) => !q || s.name.toLowerCase().includes(q));
  }, [secrets, secretQ]);

  const existingKeys = useMemo(() => new Set(entries.map((e) => e.key.trim().toUpperCase())), [entries]);

  const projectNameById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const persistVaultSelection = useCallback((pid: string, env: string) => {
    setProjectId(pid);
    setEnvName(env);
    if (typeof window !== "undefined") {
      if (pid) sessionStorage.setItem(LS_PROJECT, pid);
      else sessionStorage.removeItem(LS_PROJECT);
      if (env) sessionStorage.setItem(LS_ENV, env);
      else sessionStorage.removeItem(LS_ENV);
    }
  }, []);

  const upsertVault = useCallback(
    (list: { name: string }[]) => {
      const next = [...entries];
      const keys = new Set(next.map((e) => e.key.trim().toUpperCase()));
      for (const sec of list) {
        const key = sec.name;
        if (keys.has(key.toUpperCase())) continue;
        keys.add(key.toUpperCase());
        next.push({
          id: newId(),
          kind: "vault",
          key,
          projectId,
          env: effectiveEnv,
          secretName: sec.name,
        });
      }
      onChange(next);
    },
    [entries, onChange, projectId, effectiveEnv],
  );

  const importAll = () => {
    if (!projectId || !effectiveEnv || secrets.length === 0) return;
    upsertVault(secrets);
  };

  const applyPicked = () => {
    const toAdd = secrets.filter((s) => picked.has(s.name));
    upsertVault(toAdd);
    setPicked(new Set());
    setSecretQ("");
    setPickerOpen(false);
  };

  const updateEntry = (id: string, patch: Partial<EnvEntry>) => {
    onChange(
      entries.map((e) => (e.id === id ? ({ ...e, ...patch } as EnvEntry) : e)),
    );
  };

  const removeEntry = (id: string) => onChange(entries.filter((e) => e.id !== id));

  const addLiteral = () =>
    onChange([...entries, { id: newId(), kind: "literal", key: "", value: "" }]);

  return (
    <div className={cn("space-y-4", className)}>
      <div className="space-y-1">
        <Label>Environment variables</Label>
        <p className="text-[11px] text-muted-foreground">
          Pull from the vault by project and environment, or add custom literals for this container.
        </p>
      </div>

      {!vaultReady ? (
        <div className="rounded-xl bg-warning-tint px-3.5 py-2.5 text-xs text-warning ring-1 ring-warning/25">
          Vault is locked — unlock your blueprint on Platform to browse and link secrets.
        </div>
      ) : (
        <div className="rounded-xl p-3.5 ring-1 ring-border">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <KeyRound className="size-3.5" />
            From vault
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${pickId}-project`} className="text-[11px] text-muted-foreground">
                Project
              </Label>
              <Select
                value={projectId || undefined}
                onValueChange={(v) => persistVaultSelection(v, "")}
                disabled={projectsLoading || projects.length === 0}
              >
                <SelectTrigger id={`${pickId}-project`}>
                  <SelectValue placeholder={projectsLoading ? "Loading…" : "Select project"} />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${pickId}-env`} className="text-[11px] text-muted-foreground">
                Environment
              </Label>
              <Select
                value={effectiveEnv || undefined}
                onValueChange={(v) => persistVaultSelection(projectId, v)}
                disabled={!projectId || envsLoading || sortedEnvs.length === 0}
              >
                <SelectTrigger id={`${pickId}-env`}>
                  <SelectValue placeholder={envsLoading ? "Loading…" : "Select environment"} />
                </SelectTrigger>
                <SelectContent>
                  {sortedEnvs.map((e) => (
                    <SelectItem key={e.id} value={e.name}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {projectId && effectiveEnv && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={secretsLoading || secrets.length === 0}
                onClick={importAll}
              >
                <Layers className="size-3.5" />
                Import entire environment
                {secrets.length > 0 && (
                  <Badge variant="outline" className="ml-1 font-mono">
                    {secrets.length}
                  </Badge>
                )}
              </Button>

              <Popover
                open={pickerOpen}
                onOpenChange={(o) => {
                  setPickerOpen(o);
                  if (!o) {
                    setSecretQ("");
                    setPicked(new Set());
                  }
                }}
              >
                <PopoverTrigger asChild>
                  <Button type="button" size="sm" variant="outline" disabled={secretsLoading}>
                    <Plus className="size-3.5" />
                    Pick secrets
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-80 p-0">
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                    <Search className="size-3.5 text-muted-foreground" />
                    <input
                      autoFocus
                      value={secretQ}
                      onChange={(e) => setSecretQ(e.target.value)}
                      placeholder="Search secrets…"
                      className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                  <ul className="max-h-52 overflow-y-auto p-1.5" role="listbox">
                    {secretsLoading ? (
                      <li className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin" /> Loading…
                      </li>
                    ) : filteredSecrets.length === 0 ? (
                      <li className="px-2 py-3 text-xs text-muted-foreground">No secrets in this environment.</li>
                    ) : (
                      filteredSecrets.map((s) => {
                        const disabled = existingKeys.has(s.name.toUpperCase());
                        const on = picked.has(s.name);
                        return (
                          <li key={s.name}>
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                setPicked((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(s.name)) next.delete(s.name);
                                  else next.add(s.name);
                                  return next;
                                })
                              }
                              className={cn(
                                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm",
                                disabled && "cursor-not-allowed opacity-40",
                                !disabled && "hover:bg-muted",
                              )}
                            >
                              <span
                                className={cn(
                                  "flex size-4 shrink-0 items-center justify-center rounded border",
                                  on && "border-foreground bg-foreground text-background",
                                )}
                              >
                                {on && <Check className="size-3" />}
                              </span>
                              <span className="truncate font-mono text-[13px]">{s.name}</span>
                              {disabled && (
                                <span className="ml-auto text-[10px] text-muted-foreground">added</span>
                              )}
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                  <div className="border-t border-border p-2">
                    <Button
                      type="button"
                      size="sm"
                      className="w-full"
                      disabled={picked.size === 0}
                      onClick={applyPicked}
                    >
                      Add {picked.size || ""} secret{picked.size === 1 ? "" : "s"}
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          )}

          {projects.length === 0 && !projectsLoading && (
            <p className="mt-2 text-xs text-muted-foreground">No vault projects yet — create one under Secrets.</p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Variable className="size-3.5" />
            Variables
            {entries.length > 0 && (
              <Badge variant="outline" className="font-mono">
                {entries.length}
              </Badge>
            )}
          </span>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={addLiteral}>
            <Plus className="size-3.5" />
            Custom
          </Button>
        </div>

        {entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
            No variables yet. Import from a vault environment or add a custom value.
          </div>
        ) : (
          <ul className="space-y-2">
            {entries.map((e) => (
              <li
                key={e.id}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-2 rounded-xl bg-muted/40 px-2.5 py-2 ring-1 ring-border/60"
              >
                <Input
                  value={e.key}
                  onChange={(ev) => updateEntry(e.id, { key: ev.target.value })}
                  placeholder="KEY"
                  className="h-8 font-mono text-xs"
                  aria-label="Variable name"
                />
                {e.kind === "literal" ? (
                  <Input
                    value={e.value}
                    onChange={(ev) => updateEntry(e.id, { value: ev.target.value })}
                    placeholder="value"
                    className="h-8 font-mono text-xs"
                    aria-label="Variable value"
                  />
                ) : (
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
                    <KeyRound className="size-3 shrink-0 text-link" aria-hidden />
                    <span
                      className="truncate"
                      title={vaultRefLabel(projectNameById.get(e.projectId) ?? e.projectId, e.env, e.secretName)}
                    >
                      {vaultRefLabel(projectNameById.get(e.projectId) ?? e.projectId, e.env, e.secretName)}
                    </span>
                  </span>
                )}
                <Button
                  type="button"
                  size="icon"
                  variant="icon"
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => removeEntry(e.id)}
                  aria-label="Remove variable"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}