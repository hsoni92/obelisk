"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CodeBlock } from "@/components/ui/code-block";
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
import { Switch } from "@/components/ui/switch";
import {
  ModelAccessPicker,
  type ModelCatalog,
} from "@/components/exposure/model-access-picker";
import { CapabilityPicker } from "@/components/exposure/capability-picker";
import { ModelPicker } from "@/components/exposure/model-picker";
import type { GatewayAccessKeyView } from "@/lib/types";
import { capabilityLabel } from "@/lib/capabilities";
import { KeyRound, Layers, Plus, Trash2, X } from "lucide-react";
import * as React from "react";

const EXPIRY_OPTIONS = [
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "1y", label: "1 year" },
  { value: "never", label: "Never" },
] as const;

function formatWhen(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Per-key model allowlists (OpenRouter). Omit the prop for gateways without model scoping. */
export type KeyModelScope = {
  /** Routes and per-provider models; filled once `onOpen` has triggered the request. */
  catalog: ModelCatalog;
  loading: boolean;
  error?: string;
  /** Called when a dialog that needs the catalog opens. Must be stable across renders. */
  onOpen: () => void;
  /** Persist a key's allowlists. Reject to keep the dialog open. */
  onSave: (id: string, models: string[], capabilities: string[]) => Promise<void>;
};

export type GatewayAccessKeysProps = {
  keys: GatewayAccessKeyView[];
  configured: boolean;
  highlight?: boolean;
  pending?: string | null;
  tokenReveal?: string | null;
  onDismissToken?: () => void;
  onCreate: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  models?: KeyModelScope;
};

function modelScopeLabel(allowed: string[] | undefined) {
  const n = allowed?.length ?? 0;
  return n === 0 ? "All models" : `${n} model${n === 1 ? "" : "s"}`;
}

export function GatewayAccessKeys({
  keys,
  configured,
  highlight,
  pending,
  tokenReveal,
  onDismissToken,
  onCreate,
  onToggle,
  onDelete,
  models,
}: GatewayAccessKeysProps) {
  const [addOpen, setAddOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<GatewayAccessKeyView | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const editing = keys.find((k) => k.id === editingId) ?? null;
  const active = keys.filter((k) => k.enabled && !k.expired).length;

  return (
    <div className="space-y-1.5">
      <div className="flex min-h-6 items-center gap-1.5">
        <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="text-eyebrow text-muted-foreground">Access keys</h3>
        <span className="text-[11px] text-muted-foreground">
          · {active} of {keys.length} active
        </span>
        <span className="ml-auto">
          <Button
            size="sm"
            className="h-6 px-2 text-[11px]"
            variant={highlight && !configured ? "default" : "outline"}
            disabled={pending === "access-key"}
            onClick={() => setAddOpen(true)}
          >
            <Plus className="size-3" /> Add key
          </Button>
        </span>
      </div>

      {keys.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No keys yet. Add one for each client or environment.
        </p>
      ) : (
        <ul className="max-h-52 divide-y divide-border/60 overflow-y-auto rounded-lg bg-muted/30 ring-1 ring-border/60">
          {keys.map((k) => (
            <li key={k.id} className="space-y-1 px-2.5 py-2">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {k.name}
                </p>
                {models && (
                  <button
                    type="button"
                    onClick={() => setEditingId(k.id)}
                    aria-label={`Edit allowed models for ${k.name}`}
                    title="Allowed models"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground ring-1 ring-border/70 transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Layers className="size-3" aria-hidden />
                    {modelScopeLabel(k.allowed_models)}
                    {k.allowed_capabilities?.length
                      ? ` · ${k.allowed_capabilities.map(capabilityLabel).join(", ")}`
                      : ""}
                  </button>
                )}
                {k.expired && <Badge variant="warning">Expired</Badge>}
                {k.key_tail && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    …{k.key_tail}
                  </span>
                )}
                <Switch
                  aria-label={`${k.enabled ? "Disable" : "Enable"} ${k.name}`}
                  checked={k.enabled}
                  disabled={k.expired}
                  onCheckedChange={(v) => void onToggle(k.id, v)}
                />
                <button
                  type="button"
                  aria-label={`Delete ${k.name}`}
                  title="Delete"
                  onClick={() => setDeleting(k)}
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              <p className="text-[10px] text-muted-foreground">
                {k.request_count.toLocaleString()} calls
                {" · "}
                Last used {formatWhen(k.last_used_at)}
                {k.expires_at ? ` · Expires ${formatWhen(k.expires_at)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}

      {tokenReveal && (
        <div
          role="status"
          className="rounded-lg bg-broadcast-tint p-2.5 ring-1 ring-broadcast/40"
        >
          <div className="mb-1 flex items-center justify-between">
            <p className="text-[11px] font-semibold text-foreground">
              Copy the new key now — it won&apos;t be shown again
            </p>
            {onDismissToken && (
              <button
                type="button"
                aria-label="Dismiss"
                onClick={onDismissToken}
                className="rounded-full p-0.5 text-foreground hover:bg-broadcast/30"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <CodeBlock inline language="text" code={tokenReveal} copyLabel="Copy access key" />
        </div>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete key {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Anything using it stops working immediately, and it can’t be restored.
              {keys.length === 1
                ? " This is the only key, so the gateway stops serving requests until you add another."
                : " To pause it instead, switch it off."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                // Callers report their own errors.
                if (deleting) void onDelete(deleting.id).catch(() => {});
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AddKeyDialog
        // Only the LLM gateway (which scopes models) requires unique names.
        takenNames={models ? keys.filter((k) => !k.expired).map((k) => k.name.toLowerCase()) : []}
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdd={onCreate}
        models={models}
      />

      {models && editing && (
        <KeyModelsDialog
          keyView={editing}
          models={models}
          onOpenChange={(o) => {
            if (!o) setEditingId(null);
          }}
        />
      )}
    </div>
  );
}

function AddKeyDialog({
  open,
  onOpenChange,
  onAdd,
  models,
  takenNames,
}: {
  takenNames: string[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdd: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
  models?: KeyModelScope;
}) {
  const [capabilities, setCapabilities] = React.useState<string[]>([]);
  const [name, setName] = React.useState("");
  const [expiresIn, setExpiresIn] =
    React.useState<(typeof EXPIRY_OPTIONS)[number]["value"]>("90d");
  const [allowedModels, setAllowedModels] = React.useState<string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const onOpenCatalog = models?.onOpen;
  // Not while submitting: the refetched list already holds the key being created.
  const taken = !submitting && takenNames.includes(name.trim().toLowerCase());

  React.useEffect(() => {
    if (!open) {
      setName("");
      setExpiresIn("90d");
      setAllowedModels([]);
      setCapabilities([]);
    } else {
      onOpenCatalog?.();
    }
  }, [open, onOpenCatalog]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onAdd(
        name.trim(),
        expiresIn,
        models ? allowedModels : undefined,
        models ? capabilities : undefined,
      );
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={(e) => void submit(e)} className="contents">
          <DialogHeader>
            <DialogTitle>Generate access key</DialogTitle>
            <DialogDescription>
              Named keys can be disabled individually. Expired keys stop working
              automatically.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field
              id="key-name"
              label="Name"
              placeholder="e.g. Vercel production"
              autoFocus
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {taken && (
              <p role="alert" className="mt-1 text-[11px] text-destructive">
                A key with this name already exists.
              </p>
            )}
            <label className="mt-3 block text-[13px] font-medium" htmlFor="key-expiry">
              Expiration
            </label>
            <Select
              value={expiresIn}
              onValueChange={(v) => setExpiresIn(v as (typeof EXPIRY_OPTIONS)[number]["value"])}
            >
              <SelectTrigger id="key-expiry" className="mt-1" aria-label="Expiration">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {models && (
              <>
                <span className="mt-3 block text-[13px] font-medium">
                  Allowed capabilities
                </span>
                <div className="mt-1">
                  <CapabilityPicker value={capabilities} onChange={setCapabilities} />
                </div>
                <span className="mt-3 block text-[13px] font-medium">
                  Allowed models
                </span>
                <div className="mt-1">
                  <ModelPicker
                    value={allowedModels}
                    onChange={setAllowedModels}
                    catalog={models.catalog}
                    loading={models.loading}
                    error={models.error}
                  />
                </div>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || taken || submitting}>
              {submitting ? "Generating…" : "Generate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function sameModelSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((m) => b.includes(m));
}

function KeyModelsDialog({
  keyView,
  models,
  onOpenChange,
}: {
  keyView: GatewayAccessKeyView;
  models: KeyModelScope;
  onOpenChange: (o: boolean) => void;
}) {
  const saved = keyView.allowed_models ?? [];
  const savedCapabilities = keyView.allowed_capabilities ?? [];
  const [value, setValue] = React.useState<string[]>(saved);
  const [capabilities, setCapabilities] = React.useState<string[]>(savedCapabilities);
  const [saving, setSaving] = React.useState(false);
  const { onOpen } = models;
  const dirty = !sameModelSet(value, saved) || !sameModelSet(capabilities, savedCapabilities);

  React.useEffect(() => {
    onOpen();
  }, [onOpen]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await models.onSave(keyView.id, value, capabilities);
      onOpenChange(false);
    } catch {
      // The caller has already reported the error; keep the dialog open so nothing is lost.
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(86dvh,680px)] max-w-2xl">
        <form onSubmit={(e) => void save(e)} className="contents">
          <DialogHeader>
            <DialogTitle>Key access</DialogTitle>
            <DialogDescription>
              For “{keyView.name}”. Anything outside the selection is hidden from
              this key and rejected if requested.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex min-h-0 flex-1 flex-col space-y-0 overflow-hidden p-0">
            <div className="border-b border-border/60 px-6 py-3">
              <CapabilityPicker value={capabilities} onChange={setCapabilities} />
            </div>
            <ModelAccessPicker
              value={value}
              onChange={setValue}
              catalog={models.catalog}
              loading={models.loading}
              error={models.error}
              className="flex-1"
            />
          </DialogBody>
          <DialogFooter>
            <span className="mr-auto text-[11px] text-muted-foreground">
              {dirty ? "Unsaved changes" : "No changes"}
            </span>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
