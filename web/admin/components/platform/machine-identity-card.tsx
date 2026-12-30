"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Loader2, Pencil, Server } from "lucide-react";
import { useEffect, useState } from "react";

type MachineIdentity = {
  machine_id: string;
  machine_name: string;
  display_name: string;
  instance_id: string;
};

export const MACHINE_NAME_CHANGED_EVENT = "obelisk:machine-name-changed";

export function MachineIdentityCard() {
  const [identity, setIdentity] = useState<MachineIdentity | null>(null);
  const [open, setOpen] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/machine/identity", { credentials: "same-origin" })
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`)),
      )
      .then((data: MachineIdentity) => {
        if (!active) return;
        setIdentity(data);
        setNameInput(data.machine_name ?? "");
      })
      .catch(() => {
        if (active) setIdentity(null);
      });
    return () => {
      active = false;
    };
  }, []);

  function openDialog() {
    setNameInput(identity?.machine_name ?? "");
    setError(null);
    setOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/machine/identity", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ machine_name: nameInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      const next = data as MachineIdentity;
      setIdentity(next);
      setOpen(false);
      window.dispatchEvent(
        new CustomEvent(MACHINE_NAME_CHANGED_EVENT, {
          detail: { machine_name: next.machine_name ?? "" },
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save machine name.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (!identity) return null;

  const hasName = Boolean(identity.machine_name?.trim());

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/60 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-medium text-foreground">
              {hasName ? identity.machine_name : "Unnamed machine"}
            </span>
            <code className="font-mono text-[11px] text-muted-foreground">
              {identity.machine_id}
            </code>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={openDialog}
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          <Pencil className="h-3 w-3" />
          {hasName ? "Rename" : "Set name"}
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{hasName ? "Rename machine" : "Set machine name"}</DialogTitle>
            <DialogDescription>
              Shown in the sidebar, paired gateways, and blueprint restore lists.
              Falls back to <code className="font-mono text-xs">{identity.machine_id}</code> when empty.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="machine-name-dialog-input"
                className="text-xs font-medium text-foreground"
              >
                Machine name
              </label>
              <Input
                id="machine-name-dialog-input"
                type="text"
                maxLength={64}
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Hetzner-Primary"
              />
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
