"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TerminateBlockedRow } from "@/lib/instance-lock";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type Props = {
  blocked: TerminateBlockedRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Manual-lock rows the operator can unlock from this flow. */
  onUnlockManual?: (rows: TerminateBlockedRow[]) => Promise<void>;
  unlockBusy?: boolean;
};

export function TerminateBlockedDialog({
  blocked,
  open,
  onOpenChange,
  onUnlockManual,
  unlockBusy,
}: Props) {
  const projectRows = useMemo(
    () => blocked.filter((r) => r.reason === "projects"),
    [blocked],
  );
  const lockedRows = useMemo(
    () => blocked.filter((r) => r.reason === "locked"),
    [blocked],
  );
  const [unlockConfirm, setUnlockConfirm] = useState("");

  useEffect(() => {
    if (!open) setUnlockConfirm("");
  }, [open]);

  const onlyProjects = projectRows.length > 0 && lockedRows.length === 0;
  const onlyLocked = lockedRows.length > 0 && projectRows.length === 0;

  async function submitUnlock() {
    if (unlockConfirm.trim() !== "confirm" || !onUnlockManual) return;
    await onUnlockManual(lockedRows);
    setUnlockConfirm("");
    onOpenChange(false);
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {onlyProjects
              ? "In use by projects"
              : onlyLocked
                ? "Locked services"
                : "Cannot terminate selection"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {onlyProjects ? (
              <>
                Remove these services from every project below before
                terminating. Project membership keeps them protected
                automatically.
              </>
            ) : onlyLocked ? (
              <>
                These services are locked against termination. Unlock them
                (type <strong>confirm</strong>) or deselect them to continue.
              </>
            ) : (
              <>
                Some selected services are locked or still belong to projects.
                Resolve each block before terminating.
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="max-h-64 space-y-4 overflow-y-auto px-6 pb-2">
          {projectRows.length > 0 ? (
            <div className="space-y-3">
              {projectRows.map((row) => (
                <div
                  key={row.rowKey}
                  className="rounded-lg border border-border bg-muted/30 p-3 text-sm"
                >
                  <p className="font-medium text-foreground">{row.label}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {row.stateKey}
                  </p>
                  <ul className="mt-2 list-disc pl-5 text-metadata text-muted-foreground">
                    {(row.projects ?? []).map((p) => (
                      <li key={p.id}>{p.name}</li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="text-metadata text-muted-foreground">
                Edit membership on the{" "}
                <Link href="/projects" className="text-foreground underline">
                  Projects
                </Link>{" "}
                page.
              </p>
            </div>
          ) : null}

          {lockedRows.length > 0 && onUnlockManual ? (
            <div className="space-y-3">
              {lockedRows.map((row) => (
                <div
                  key={row.rowKey}
                  className="rounded-lg border border-border bg-muted/30 p-3 text-sm"
                >
                  <p className="font-medium">{row.label}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {row.stateKey}
                  </p>
                </div>
              ))}
              <div>
                <p className="mb-2 text-metadata text-muted-foreground">
                  Type <span className="font-mono">confirm</span> to unlock{" "}
                  {lockedRows.length === 1 ? "this service" : "these services"}.
                </p>
                <Input
                  value={unlockConfirm}
                  onChange={(e) => setUnlockConfirm(e.target.value)}
                  placeholder="confirm"
                  autoComplete="off"
                  aria-label="Unlock confirmation"
                />
              </div>
            </div>
          ) : null}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={unlockBusy}>Close</AlertDialogCancel>
          {lockedRows.length > 0 && onUnlockManual ? (
            <Button
              type="button"
              disabled={unlockBusy || unlockConfirm.trim() !== "confirm"}
              onClick={() => void submitUnlock()}
            >
              {unlockBusy ? "Unlocking…" : "Unlock"}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}