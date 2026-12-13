"use client";

import { CopyChip } from "@/components/ui/code-block";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export function LogsSheet({
  target,
  onClose,
}: {
  target: { id: string; text: string } | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="max-w-xl">
        <SheetHeader>
          <SheetTitle className="font-mono">{target?.id}</SheetTitle>
          <SheetDescription>Last 200 log lines</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
          <div className="flex justify-end">
            <CopyChip value={target?.text ?? ""} label="Copy logs" />
          </div>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border/70 bg-muted/50 p-3 font-mono text-[12px] leading-5">
            {target?.text?.trim() ? target.text : "No output yet."}
          </pre>
        </div>
      </SheetContent>
    </Sheet>
  );
}
