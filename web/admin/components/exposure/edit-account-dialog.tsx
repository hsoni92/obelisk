"use client";

import type { GatewayAccount } from "@/components/exposure/gateway-card";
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
import { Field, FieldPassword } from "@/components/ui/field";
import { toast } from "@/lib/toast";
import * as React from "react";

export type AccountEdit = { label?: string; api_key?: string };

/** Rename an account or replace its key. The endpoint is fixed once added. */
export function EditAccountDialog({
  account,
  noun,
  takenLabels,
  labelError,
  onSave,
  onClose,
}: {
  account: GatewayAccount;
  noun: string;
  /** Lower-cased names of the other accounts. */
  takenLabels: string[];
  labelError?: (label: string, accountId?: string) => string | undefined;
  /** Reject to keep the dialog open. */
  onSave: (id: string, edit: AccountEdit) => Promise<void>;
  onClose: () => void;
}) {
  const [label, setLabel] = React.useState(account.label);
  const [apiKey, setApiKey] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const name = label.trim();
  const key = apiKey.trim();
  // An unchanged name is left alone, even if it predates the current rules.
  const nameError =
    saving || name === account.label
      ? undefined
      : takenLabels.includes(name.toLowerCase())
        ? `Another ${noun} already has this name.`
        : name
          ? labelError?.(name, account.id)
          : undefined;
  const edit: AccountEdit = {
    label: name !== account.label ? name : undefined,
    api_key: key || undefined,
  };
  const dirty = edit.label !== undefined || edit.api_key !== undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(account.id, edit);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={(e) => void submit(e)} className="contents">
          <DialogHeader>
            <DialogTitle>Edit {noun}</DialogTitle>
            <DialogDescription>
              Rename it or replace its key. Routes and access keys keep working. To use a different
              URL, add a new {noun}.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div>
              <Field
                id="edit-account-label"
                label="Name"
                autoComplete="off"
                autoFocus
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
              {nameError && (
                <p role="alert" className="mt-1 text-[11px] text-destructive">
                  {nameError}
                </p>
              )}
            </div>
            <div>
              <FieldPassword
                id="edit-account-key"
                label="New API key"
                autoComplete="new-password"
                placeholder="Leave empty to keep the current key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!dirty || !name || !!nameError || saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
