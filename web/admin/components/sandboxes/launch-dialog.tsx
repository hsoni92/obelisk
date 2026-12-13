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
import { cn } from "@/lib/utils";
import { Loader2, Rocket } from "lucide-react";
import { useState } from "react";
import { type Guardrails, PRESET_IMAGES } from "./types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guardrails: Guardrails;
  busy: boolean;
  onLaunch: (image: string, ttlMinutes: number) => void;
};

export function LaunchDialog({
  open,
  onOpenChange,
  guardrails,
  busy,
  onLaunch,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        {/* Mounted only while open, so the form state resets on every open. */}
        <LaunchForm
          guardrails={guardrails}
          busy={busy}
          onLaunch={onLaunch}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function LaunchForm({
  guardrails,
  busy,
  onLaunch,
  onCancel,
}: Pick<Props, "guardrails" | "busy" | "onLaunch"> & { onCancel: () => void }) {
  const [image, setImage] = useState(PRESET_IMAGES[0].value);
  const [ttl, setTtl] = useState(guardrails.default_ttl_minutes);

  const ttlPresets = [5, 10, 30, 60].filter(
    (m) => m <= guardrails.max_ttl_minutes,
  );
  const valid =
    image.trim() !== "" && ttl >= 1 && ttl <= guardrails.max_ttl_minutes;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onLaunch(image.trim(), ttl);
      }}
    >
      <DialogHeader>
        <DialogTitle>Launch sandbox</DialogTitle>
        <DialogDescription>
          Start an ephemeral container. It is removed automatically when its TTL
          expires.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="space-y-2">
          <Label htmlFor="sbx-image">Image</Label>
          <Input
            id="sbx-image"
            value={image}
            onChange={(e) => setImage(e.target.value)}
            className="font-mono"
            autoComplete="off"
            required
          />
          <div className="flex flex-wrap gap-1.5">
            {PRESET_IMAGES.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setImage(p.value)}
                className={cn(
                  "rounded-full px-3 py-1 text-[12px] ring-1 ring-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  image === p.value
                    ? "bg-ink text-ink-foreground ring-transparent"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="sbx-ttl">Time to live (minutes)</Label>
          <Input
            id="sbx-ttl"
            type="number"
            min={1}
            max={guardrails.max_ttl_minutes}
            value={ttl}
            onChange={(e) => setTtl(Number(e.target.value))}
          />
          <div className="flex flex-wrap gap-1.5">
            {ttlPresets.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setTtl(m)}
                className={cn(
                  "rounded-full px-3 py-1 text-[12px] ring-1 ring-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  ttl === m
                    ? "bg-ink text-ink-foreground ring-transparent"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {m}m
              </button>
            ))}
          </div>
          <p className="text-metadata text-muted-foreground">
            Max {guardrails.max_ttl_minutes}m · up to{" "}
            {guardrails.per_sandbox_cpu_limit} vCPU and{" "}
            {guardrails.per_sandbox_memory_limit} memory per sandbox.
          </p>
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
        <Button type="submit" disabled={busy || !valid}>
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Rocket className="size-4" aria-hidden />
          )}
          {busy ? "Launching…" : "Launch"}
        </Button>
      </DialogFooter>
    </form>
  );
}
