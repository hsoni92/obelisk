"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Server } from "lucide-react";

type MachineIdentity = {
  machine_id: string;
  machine_name: string;
  display_name: string;
  instance_id: string;
};

export function MachineIdentityCard() {
  const [identity, setIdentity] = useState<MachineIdentity | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/machine/identity", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: MachineIdentity) => {
        if (!active) return;
        setIdentity(data);
        setNameInput(data.machine_name ?? "");
      })
      .catch(() => {
        if (active) setError("Could not load machine identity.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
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
      setIdentity(data as MachineIdentity);
      setNameInput(data.machine_name ?? "");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save machine name.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mb-6 rounded-xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Server className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Machine Identity
          </h2>
          <p className="text-xs text-muted-foreground">
            Shown across paired gateways, peer lists, and blueprint restore dropdowns. Falls back to Machine ID when empty.
          </p>
        </div>
      </div>

      <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <label
            htmlFor="machine-name-input"
            className="block text-xs font-medium text-foreground"
          >
            Machine name
          </label>
          <input
            id="machine-name-input"
            type="text"
            maxLength={64}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder={identity?.machine_id || "e.g. prod-eu-1"}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none ring-offset-background transition focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <button
          type="submit"
          disabled={saving || !identity}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : saved ? (
            <Check className="h-3.5 w-3.5" />
          ) : null}
          {saved ? "Saved" : "Save name"}
        </button>
      </form>

      {error && (
        <p className="mt-2.5 text-xs text-destructive">{error}</p>
      )}

      {identity && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-border/50 pt-3 text-[11px] text-muted-foreground">
          <span>
            <strong className="font-medium text-foreground">Machine ID:</strong>{" "}
            <code className="font-mono">{identity.machine_id || "—"}</code>
          </span>
          <span>
            <strong className="font-medium text-foreground">Display label:</strong>{" "}
            {identity.display_name || "—"}
          </span>
        </div>
      )}
    </section>
  );
}
