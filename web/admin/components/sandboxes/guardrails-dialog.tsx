"use client";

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
import { Loader2 } from "lucide-react";
import { useState } from "react";
import type { Guardrails } from "./types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: Guardrails;
  busy: boolean;
  onSave: (g: Guardrails) => void;
};

export function GuardrailsDialog({
  open,
  onOpenChange,
  value,
  busy,
  onSave,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        {/* Mounted only while open, so the draft resets on every open. */}
        <GuardrailsForm
          value={value}
          busy={busy}
          onSave={onSave}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function GuardrailsForm({
  value,
  busy,
  onSave,
  onCancel,
}: Pick<Props, "value" | "busy" | "onSave"> & { onCancel: () => void }) {
  const [draft, setDraft] = useState(value);

  const num = (k: keyof Guardrails) => (
    <Input
      id={`g-${k}`}
      type="number"
      min={1}
      value={draft[k] as number}
      onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })}
    />
  );
  const txt = (k: keyof Guardrails) => (
    <Input
      id={`g-${k}`}
      value={draft[k] as string}
      className="font-mono"
      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
    />
  );

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <DialogHeader>
        <DialogTitle>Guardrails</DialogTitle>
        <DialogDescription>
          Limits applied to every sandbox launched from the console or SDK.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="g-max_concurrent">Max concurrent</Label>
            {num("max_concurrent")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-default_ttl_minutes">Default TTL (min)</Label>
            {num("default_ttl_minutes")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-max_ttl_minutes">Max TTL (min)</Label>
            {num("max_ttl_minutes")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-pool_cpu_limit">Pool CPU cap</Label>
            {txt("pool_cpu_limit")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-pool_memory_limit">Pool memory cap</Label>
            {txt("pool_memory_limit")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-per_sandbox_cpu_limit">Per-sandbox CPU</Label>
            {txt("per_sandbox_cpu_limit")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="g-per_sandbox_memory_limit">
              Per-sandbox memory
            </Label>
            {txt("per_sandbox_memory_limit")}
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : null}
          Save guardrails
        </Button>
      </DialogFooter>
    </form>
  );
}
