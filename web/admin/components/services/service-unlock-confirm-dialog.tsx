"use client";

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
import { Input } from "@/components/ui/input";
import { useState } from "react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count?: number;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
};

export function ServiceUnlockConfirmDialog({
  open,
  onOpenChange,
  count = 1,
  busy = false,
  onConfirm,
}: Props) {
  const [phrase, setPhrase] = useState("");

  const ready = phrase.trim() === "confirm";

  function handleOpenChange(next: boolean) {
    if (!next) setPhrase("");
    onOpenChange(next);
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Unlock {count === 1 ? "service" : `${count} services`}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Termination will be allowed again for operator-locked services. Type{" "}
            <span className="font-mono">confirm</span> to unlock.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="px-6 pb-4">
          <Input
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="confirm"
            autoComplete="off"
            aria-label="Unlock confirmation"
            disabled={busy}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy || !ready}
            onClick={(e) => {
              e.preventDefault();
              void onConfirm();
            }}
          >
            {busy ? "Unlocking…" : "Unlock"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}