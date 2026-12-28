"use client";

import { CapabilityPicker } from "@/components/exposure/capability-picker";
import type { KeyModelScope } from "@/components/exposure/gateway-access-keys";
import { ModelAccessPicker } from "@/components/exposure/model-access-picker";
import { ModelPicker } from "@/components/exposure/model-picker";
import { ListPagination } from "@/components/model-gateway/list-pagination";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { capabilityLabel } from "@/lib/capabilities";
import type { GatewayAccessKeyView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { KeyRound, Layers, Plus, Search, Trash2, X } from "lucide-react";
import * as React from "react";

const EXPIRY_OPTIONS = [
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "1y", label: "1 year" },
  { value: "never", label: "Never" },
] as const;

type KeyStatusFilter = "all" | "active" | "disabled" | "expired";

function formatWhen(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function modelScopeLabel(allowed: string[] | undefined) {
  const n = allowed?.length ?? 0;
  return n === 0 ? "All models" : `${n} model${n === 1 ? "" : "s"}`;
}

export function AccessKeysTab({
  keys,
  tokenReveal,
  onDismissToken,
  models,
  onCreate,
  onToggle,
  onDelete,
}: {
  keys: GatewayAccessKeyView[];
  tokenReveal: string | null;
  onDismissToken: () => void;
  models: KeyModelScope;
  onCreate: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<KeyStatusFilter>("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [addOpen, setAddOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<GatewayAccessKeyView | null>(null);
  const [togglingId, setTogglingId] = React.useState<string | null>(null);

  const editing = keys.find((k) => k.id === editingId) ?? null;

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return keys.filter((k) => {
      if (statusFilter === "active" && (!k.enabled || k.expired)) return false;
      if (statusFilter === "disabled" && (k.enabled || k.expired)) return false;
      if (statusFilter === "expired" && !k.expired) return false;
      if (!q) return true;
      return (
        k.name.toLowerCase().includes(q) ||
        (k.key_tail ?? "").toLowerCase().includes(q) ||
        (k.allowed_models ?? []).some((m) => m.toLowerCase().includes(q)) ||
        (k.allowed_capabilities ?? []).some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [keys, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "all";

  async function handleToggle(id: string, next: boolean) {
    setTogglingId(id);
    try {
      await onToggle(id, next);
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <section
      aria-label="Access keys"
      className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-rb-1"
    >
      {tokenReveal && (
        <div className="border-b border-warning/30 bg-warning/10 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[12px] font-medium text-foreground">
                Copy this access key now — it won&apos;t be shown again.
              </p>
              <CodeBlock
                inline
                language="text"
                code={tokenReveal}
                copyLabel="Copy access key"
              />
            </div>
            <Button
              type="button"
              variant="icon"
              size="icon"
              className="size-7 shrink-0"
              aria-label="Dismiss key reveal"
              onClick={onDismissToken}
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 border-b border-border/60 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search keys, tails, allowed models…"
              aria-label="Search access keys"
              className="h-9 pl-8 pr-8 text-[13px]"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear access key search"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v as KeyStatusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label="Filter by key status"
              className="h-9 w-full sm:w-[140px] text-[12px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="disabled">Disabled</SelectItem>
              <SelectItem value="expired">Expired</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-8 px-2 text-[12px] text-muted-foreground"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        <Button
          size="sm"
          className="h-9 shrink-0 px-3.5 text-[13px]"
          onClick={() => setAddOpen(true)}
        >
          <Plus className="size-4" aria-hidden />
          Add key
        </Button>
      </div>

      {keys.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <h3 className="mt-3 text-[15px] font-medium">No access keys yet</h3>
          <p className="mt-1 max-w-md text-[13px] text-muted-foreground">
            Create separate keys per app or environment, with optional expiration dates and
            per-model or per-capability allowlists.
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-4"
            onClick={() => setAddOpen(true)}
          >
            <Plus className="size-4" aria-hidden />
            Create your first key
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-[13px] text-muted-foreground">
            No access keys match your current search or filter.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setPage(1);
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed border-collapse text-left text-[13px]">
              <colgroup>
                <col className="w-[200px]" />
                <col />
                <col className="w-[165px]" />
                <col className="w-[165px]" />
                <col className="w-[82px]" />
                <col className="w-[76px]" />
              </colgroup>
              <thead className="border-b border-border/60 bg-muted/35 text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Key</th>
                  <th className="px-4 py-2.5">Scope</th>
                  <th className="px-4 py-2.5">Created</th>
                  <th className="px-4 py-2.5">Expires</th>
                  <th className="px-4 py-2.5 text-right">Enabled</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {pageItems.map((k) => (
                  <tr
                    key={k.id}
                    className={cn(
                      "align-middle transition-colors hover:bg-muted/25",
                      (!k.enabled || k.expired) && "opacity-70",
                    )}
                  >
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{k.name}</span>
                        {k.expired && <Badge variant="warning">Expired</Badge>}
                      </div>
                      {k.key_tail && (
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          …{k.key_tail}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setEditingId(k.id)}
                        aria-label={`Edit allowed models for ${k.name}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground ring-1 ring-border/60 transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Layers className="size-3" aria-hidden />
                        <span>{modelScopeLabel(k.allowed_models)}</span>
                        {k.allowed_capabilities?.length ? (
                          <span className="text-foreground">
                            · {k.allowed_capabilities.map(capabilityLabel).join(", ")}
                          </span>
                        ) : null}
                      </button>
                    </td>

                    <td className="px-4 py-3 text-[12px] text-muted-foreground">
                      {formatWhen(k.created_at)}
                    </td>

                    <td className="px-4 py-3 text-[12px] text-muted-foreground">
                      {k.expires_at ? formatWhen(k.expires_at) : "Never"}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Switch
                        aria-label={`Enable key ${k.name}`}
                        checked={k.enabled}
                        disabled={k.expired || togglingId === k.id}
                        onCheckedChange={(v) => void handleToggle(k.id, v)}
                      />
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        variant="icon"
                        size="icon"
                        className="size-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete key ${k.name}`}
                        title={`Delete key ${k.name}`}
                        onClick={() => setDeleting(k)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ListPagination
            total={filtered.length}
            page={safePage}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            noun={filtered.length === 1 ? "key" : "keys"}
          />
        </>
      )}

      <AddAccessKeyDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        models={models}
        onCreate={onCreate}
      />

      {editing && (
        <EditKeyScopeDialog
          key={editing.id}
          accessKey={editing}
          models={models}
          onClose={() => setEditingId(null)}
        />
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete access key “{deleting?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Clients using this key will immediately get 401 Unauthorized.
              {keys.length === 1
                ? " This is the only key, so the gateway will reject all requests until you add a new one."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleting) return;
                const id = deleting.id;
                setDeleting(null);
                void onDelete(id);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function AddAccessKeyDialog({
  open,
  onOpenChange,
  models,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  models: KeyModelScope;
  onCreate: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        {open && (
          <AddAccessKeyForm
            models={models}
            onCreate={onCreate}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddAccessKeyForm({
  models,
  onCreate,
  onClose,
}: {
  models: KeyModelScope;
  onCreate: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = React.useState("");
  const [expiresIn, setExpiresIn] = React.useState<string>("90d");
  const [allowedModels, setAllowedModels] = React.useState<string[]>([]);
  const [allowedCapabilities, setAllowedCapabilities] = React.useState<string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onCreate(
        name.trim(),
        expiresIn,
        allowedModels.length ? allowedModels : undefined,
        allowedCapabilities.length ? allowedCapabilities : undefined,
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="contents">
      <DialogHeader>
        <DialogTitle>Add access key</DialogTitle>
        <DialogDescription>
          Issue a key for a client or environment. You can optionally scope which models or
          capabilities it may call.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <Field
          id="mg-add-key-name"
          label="Name"
          placeholder="e.g. production-web"
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <div className="space-y-1.5">
          <label htmlFor="mg-add-key-expiry" className="text-[12px] font-medium">
            Expires in
          </label>
          <Select value={expiresIn} onValueChange={setExpiresIn}>
            <SelectTrigger id="mg-add-key-expiry">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <p className="text-[12px] font-medium">Allowed capabilities (optional)</p>
          <CapabilityPicker
            value={allowedCapabilities}
            onChange={setAllowedCapabilities}
          />
        </div>

        <div className="space-y-1.5">
          <p className="text-[12px] font-medium">Allowed models &amp; routes (optional)</p>
          <ModelPicker
            catalog={models.catalog}
            loading={models.loading}
            error={models.error}
            value={allowedModels}
            onChange={setAllowedModels}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || submitting}>
          {submitting ? "Creating…" : "Create key"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function EditKeyScopeDialog({
  accessKey,
  models,
  onClose,
}: {
  accessKey: GatewayAccessKeyView;
  models: KeyModelScope;
  onClose: () => void;
}) {
  const [allowedModels, setAllowedModels] = React.useState<string[]>(
    accessKey.allowed_models ?? [],
  );
  const [allowedCapabilities, setAllowedCapabilities] = React.useState<string[]>(
    accessKey.allowed_capabilities ?? [],
  );
  const [saving, setSaving] = React.useState(false);

  async function save() {
    setSaving(true);
    try {
      await models.onSave(accessKey.id, allowedModels, allowedCapabilities);
      onClose();
    } catch {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Model access for “{accessKey.name}”</DialogTitle>
          <DialogDescription>
            Leave empty to allow every model and route available on this gateway.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-[12px] font-medium">Allowed capabilities</p>
            <CapabilityPicker
              value={allowedCapabilities}
              onChange={setAllowedCapabilities}
            />
          </div>
          <ModelAccessPicker
            catalog={models.catalog}
            loading={models.loading}
            error={models.error}
            value={allowedModels}
            onChange={setAllowedModels}
          />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save access"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
