"use client";

import { CopyButton } from "@/components/services/copy-button";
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
import type { GatewayAccessKeyView } from "@/lib/types";
import { KeyRound, Plus, X } from "lucide-react";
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

export type GatewayAccessKeysProps = {
  keys: GatewayAccessKeyView[];
  configured: boolean;
  highlight?: boolean;
  pending?: string | null;
  tokenReveal?: string | null;
  onDismissToken?: () => void;
  onCreate: (name: string, expiresIn: string) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
};

export function GatewayAccessKeys({
  keys,
  configured,
  highlight,
  pending,
  tokenReveal,
  onDismissToken,
  onCreate,
  onToggle,
}: GatewayAccessKeysProps) {
  const [addOpen, setAddOpen] = React.useState(false);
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
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[11px]">
              {tokenReveal}
            </code>
            <CopyButton value={tokenReveal} label="Access key" />
          </div>
        </div>
      )}

      <AddKeyDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdd={onCreate}
      />
    </div>
  );
}

function AddKeyDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdd: (name: string, expiresIn: string) => Promise<void>;
}) {
  const [name, setName] = React.useState("");
  const [expiresIn, setExpiresIn] =
    React.useState<(typeof EXPIRY_OPTIONS)[number]["value"]>("90d");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setName("");
      setExpiresIn("90d");
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onAdd(name.trim(), expiresIn);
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
            <label className="mt-3 block text-[13px] font-medium" htmlFor="key-expiry">
              Expiration
            </label>
            <select
              id="key-expiry"
              className="mt-1 w-full rounded-md border border-border bg-background px-2.5 py-2 text-[13px]"
              value={expiresIn}
              onChange={(e) =>
                setExpiresIn(
                  e.target.value as (typeof EXPIRY_OPTIONS)[number]["value"],
                )
              }
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || submitting}>
              {submitting ? "Generating…" : "Generate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}