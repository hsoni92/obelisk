"use client";

import { useState } from "react";
import { Check, Loader2, Plus, Trash2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusDot } from "@/components/ui/status-dot";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  apiError,
  PROVIDER_LABEL,
  type Provider,
  type RegistryCredential,
} from "./types";

export function RegistriesDialog({
  open,
  onOpenChange,
  registries,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  registries: RegistryCredential[];
  onChanged: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [provider, setProvider] = useState<Provider>("ghcr");
  const [token, setToken] = useState("");
  const [username, setUsername] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setAdding(false);
    setToken("");
    setUsername("");
    setVerified(false);
  };

  const verify = async () => {
    if (!token) return;
    setVerifying(true);
    try {
      const res = await fetch("/api/v1/deployments/registries/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, username, token }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.username) setUsername(data.username);
        setVerified(true);
      }
    } finally {
      setVerifying(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/deployments/registries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${provider === "ghcr" ? "GHCR" : "Docker Hub"} · ${username}`,
          provider,
          username,
          token,
        }),
      });
      if (!res.ok) {
        toast.error("Couldn’t connect registry", await apiError(res, "Check the token and try again."));
        return;
      }
      toast.success("Registry connected", username);
      reset();
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<RegistryCredential | null>(null);
  const [removing, setRemoving] = useState(false);

  const confirmRemove = async () => {
    if (!confirmRemoveTarget) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/v1/deployments/registries/${confirmRemoveTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error("Couldn’t remove registry", await apiError(res, "Try again."));
        return;
      }
      setConfirmRemoveTarget(null);
      await onChanged();
    } finally {
      setRemoving(false);
    }
  };

  const showForm = adding || registries.length === 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Container registries</DialogTitle>
          <DialogDescription>
            Connect a registry once to deploy private images. Public images need no credentials.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {registries.length > 0 && (
            <ul className="divide-y divide-border overflow-hidden rounded-xl ring-1 ring-border">
              {registries.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <StatusDot tone="ok" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.username}</p>
                    <p className="text-xs text-muted-foreground">{PROVIDER_LABEL[r.provider]}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="size-8 px-0"
                    aria-label={`Remove ${r.name}`}
                    onClick={() => setConfirmRemoveTarget(r)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {showForm ? (
            <form onSubmit={save} className="space-y-4 rounded-xl bg-muted/50 p-4">
              <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1" role="radiogroup" aria-label="Provider">
                {(["ghcr", "dockerhub"] as Provider[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={provider === p}
                    onClick={() => {
                      setProvider(p);
                      setVerified(false);
                    }}
                    className={cn(
                      "h-8 rounded-full text-[13px] transition-colors",
                      provider === p ? "bg-card font-medium shadow-rb-1" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {PROVIDER_LABEL[p]}
                  </button>
                ))}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reg-token">Access token</Label>
                <div className="relative">
                  <Input
                    id="reg-token"
                    type="password"
                    autoComplete="off"
                    value={token}
                    placeholder={provider === "ghcr" ? "ghp_… (read:packages)" : "dckr_pat_…"}
                    onChange={(e) => {
                      setToken(e.target.value);
                      setVerified(false);
                    }}
                    onBlur={() => void verify()}
                    required
                    className="pr-10"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                    {verifying ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : verified ? (
                      <Check className="size-4 text-success" />
                    ) : null}
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reg-user">Username</Label>
                <Input
                  id="reg-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={provider === "ghcr" ? "Detected from token" : "Docker Hub username"}
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                {registries.length > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={reset}>
                    Cancel
                  </Button>
                )}
                <Button type="submit" size="sm" disabled={saving || !token || !username}>
                  {saving && <Loader2 className="size-3.5 animate-spin" />}
                  Connect
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="outline" className="w-full" onClick={() => setAdding(true)}>
              <Plus className="size-4" /> Connect another registry
            </Button>
          )}
        </DialogBody>
      </DialogContent>
      <AlertDialog
        open={!!confirmRemoveTarget}
        onOpenChange={(o) => !o && setConfirmRemoveTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove registry &ldquo;{confirmRemoveTarget?.username}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Deployments using private images from this registry will no longer be able to pull updates.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={removing}
              onClick={() => void confirmRemove()}
            >
              {removing ? "Removing…" : "Remove registry"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
