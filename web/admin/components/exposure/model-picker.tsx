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
import {
  ModelAccessPicker,
  type ModelCatalog,
} from "@/components/exposure/model-access-picker";
import { Layers, ShieldCheck } from "lucide-react";
import * as React from "react";

/**
 * Compact allowlist field for forms: shows the current scope and opens the full
 * picker in a dialog. Empty selection means every model is allowed.
 */
export function ModelPicker({
  value,
  onChange,
  catalog,
  loading = false,
  error,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  catalog: ModelCatalog;
  loading?: boolean;
  error?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string[]>(value);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDraft(value);
          setOpen(true);
        }}
        className="flex w-full items-center gap-2.5 rounded-xl bg-muted/40 px-3 py-2.5 text-left ring-1 ring-border/60 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {value.length === 0 ? (
          <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />
        ) : (
          <Layers className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">
            {value.length === 0
              ? "All models"
              : `${value.length} model${value.length === 1 ? "" : "s"} allowed`}
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {value.length === 0
              ? "No restriction. Click to limit this key."
              : value.slice(0, 3).join(", ") + (value.length > 3 ? ` +${value.length - 3}` : "")}
          </span>
        </span>
        <span className="shrink-0 text-[12px] font-medium text-link">Choose</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-[min(86dvh,680px)] max-w-2xl">
          <DialogHeader>
            <DialogTitle>Allowed models</DialogTitle>
            <DialogDescription>
              Pick the models this key may call, grouped by the provider that serves them.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex min-h-0 flex-1 flex-col space-y-0 overflow-hidden p-0">
            <ModelAccessPicker
              value={draft}
              onChange={setDraft}
              catalog={catalog}
              loading={loading}
              error={error}
              className="flex-1"
            />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                onChange(draft);
                setOpen(false);
              }}
            >
              Apply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
