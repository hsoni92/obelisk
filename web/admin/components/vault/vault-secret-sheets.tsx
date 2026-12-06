"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MultiSelect } from "@/components/ui/multi-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/lib/toast";
import { generateSecretValue, parseSecrets, type ParsedSecret } from "@/lib/vault-import";
import { cn } from "@/lib/utils";
import { Plus, Upload, Wand2 } from "lucide-react";
import { useRef, useState } from "react";

export type SaveSecretFn = (env: string, name: string, value: string, description?: string) => Promise<boolean>;

type Common = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  envs: string[];
  defaultEnvs: string[];
  save: SaveSecretFn;
};

const MAX_BYTES = 1024 * 1024;

function EnvPicker({ envs, value, onChange }: { envs: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="space-y-1.5">
      <Label>Environments</Label>
      <MultiSelect
        options={envs.map((e) => ({ value: e, label: e }))}
        value={value}
        onValueChange={onChange}
        placeholder="Select environments"
        noun="environments"
        aria-label="Environments"
      />
    </div>
  );
}

/** Right-hand drawer: create one secret across one or more environments. */
export function AddSecretSheet({
  open,
  onOpenChange,
  envs,
  defaultEnvs,
  save,
  onImport,
}: Common & { onImport: () => void }) {
  const [selected, setSelected] = useState<string[]>(defaultEnvs);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [comment, setComment] = useState("");
  const [addMore, setAddMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setSelected(defaultEnvs);
      setName("");
      setValue("");
      setComment("");
      setAddMore(false);
    }
  }

  const valid = name.trim() !== "" && value !== "" && selected.length > 0;

  async function create() {
    if (!valid) return;
    setBusy(true);
    let ok = true;
    for (const env of selected) ok = (await save(env, name.trim(), value, comment)) && ok;
    setBusy(false);
    if (!ok) return;
    toast.success(`${name.trim()} saved to ${selected.length} environment${selected.length === 1 ? "" : "s"}`);
    if (addMore) {
      setName("");
      setValue("");
      setComment("");
      keyRef.current?.focus();
    } else {
      onOpenChange(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-lg">
        <SheetHeader>
          <SheetTitle>Create secret</SheetTitle>
          <SheetDescription>Add a key to one or more environments at once.</SheetDescription>
        </SheetHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <EnvPicker envs={envs} value={selected} onChange={setSelected} />
            <div className="space-y-1.5">
              <Label htmlFor="add-key">Key</Label>
              <Input
                id="add-key"
                ref={keyRef}
                value={name}
                onChange={(e) => setName(e.target.value.toUpperCase().replace(/\s+/g, "_"))}
                placeholder="Type your secret name"
                className="font-mono"
                autoFocus
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="add-value">Value</Label>
                <button
                  type="button"
                  onClick={() => setValue(generateSecretValue())}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Wand2 className="size-3" aria-hidden />
                  Generate
                </button>
              </div>
              <textarea
                id="add-value"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                rows={3}
                spellCheck={false}
                placeholder="Enter secret value…"
                className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-comment">Comment</Label>
              <textarea
                id="add-comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                placeholder="Add a comment for this secret…"
                className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={addMore} onChange={(e) => setAddMore(e.target.checked)} className="size-4 accent-primary" />
              <Plus className="size-3.5 text-muted-foreground" aria-hidden />
              Add more after creating
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onImport();
              }}
            >
              <Upload className="size-4" aria-hidden />
              Import
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!valid || busy}>
                {busy ? "Creating…" : "Create"}
              </Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Right-hand drawer: import secrets from a file or pasted text into chosen environments. */
export function ImportSecretsSheet({ open, onOpenChange, envs, defaultEnvs, save }: Common) {
  const [tab, setTab] = useState<"file" | "paste">("file");
  const [selected, setSelected] = useState<string[]>(defaultEnvs);
  const [text, setText] = useState("");
  const [filename, setFilename] = useState<string | undefined>();
  const [parsed, setParsed] = useState<ParsedSecret[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setTab("file");
      setSelected(defaultEnvs);
      setText("");
      setFilename(undefined);
      setParsed([]);
      setProgress(0);
    }
  }

  function ingest(raw: string, name?: string) {
    setText(raw);
    setFilename(name);
    setParsed(parseSecrets(raw, name));
  }

  async function readFile(file: File) {
    if (file.size > MAX_BYTES) {
      toast.error("File is larger than the 1 MB limit");
      return;
    }
    ingest(await file.text(), file.name);
    setTab("paste");
  }

  const total = parsed.length * selected.length;
  const canImport = parsed.length > 0 && selected.length > 0 && !busy;

  async function run() {
    setBusy(true);
    setProgress(0);
    let done = 0;
    let failed = 0;
    for (const env of selected) {
      for (const s of parsed) {
        if (!(await save(env, s.name, s.value))) failed++;
        setProgress(++done);
      }
    }
    setBusy(false);
    if (failed === 0) {
      toast.success(`Imported ${parsed.length} secret${parsed.length === 1 ? "" : "s"} into ${selected.length} environment${selected.length === 1 ? "" : "s"}`);
      onOpenChange(false);
    } else {
      toast.error(`${failed} of ${total} writes failed`);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-xl">
        <SheetHeader>
          <SheetTitle>Import secrets</SheetTitle>
          <SheetDescription>Existing keys in the selected environments are overwritten.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <EnvPicker envs={envs} value={selected} onChange={setSelected} />

          <div role="tablist" className="flex gap-1 border-b border-border">
            {(
              [
                ["file", "Upload file"],
                ["paste", "Paste secrets"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm",
                  tab === id ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "file" ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                const f = e.dataTransfer.files[0];
                if (f) void readFile(f);
              }}
              className={cn(
                "flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors",
                drag ? "border-primary bg-primary/5" : "border-border bg-muted/20",
              )}
            >
              <span className="grid size-10 place-items-center rounded-lg bg-muted">
                <Upload className="size-5" aria-hidden />
              </span>
              <p className="text-sm">
                Drag &amp; drop or{" "}
                <button type="button" className="text-primary underline" onClick={() => fileRef.current?.click()}>
                  choose file
                </button>{" "}
                to upload
              </p>
              <p className="text-xs text-muted-foreground">.env, .json, .yml, .csv (1 MB limit)</p>
              <input
                ref={fileRef}
                type="file"
                accept=".env,.json,.yml,.yaml,.csv,text/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void readFile(f);
                  e.target.value = "";
                }}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <textarea
                value={text}
                onChange={(e) => ingest(e.target.value, filename)}
                rows={8}
                spellCheck={false}
                placeholder={"API_KEY=abc123\nDATABASE_URL=postgres://…\n# comments are ignored"}
                className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Paste secrets"
              />
              <p className="text-xs text-muted-foreground">
                {filename ? `${filename} · ` : ""}.env, JSON, YAML or key,value CSV.
              </p>
            </div>
          )}

          {parsed.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-border/70">
              <div className="border-b border-border/60 bg-muted/40 px-3 py-1.5 text-xs font-semibold">
                {parsed.length} secret{parsed.length === 1 ? "" : "s"} found
              </div>
              <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto">
                {parsed.map((s) => (
                  <li key={s.name} className="flex items-center justify-between gap-3 px-3 py-1.5 font-mono text-xs">
                    <span className="truncate">{s.name}</span>
                    <span className="shrink-0 text-muted-foreground">{"•".repeat(Math.min(10, Math.max(3, s.value.length)))}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : text.trim() ? (
            <p className="text-sm text-amber-600 dark:text-amber-400">No KEY=value pairs recognised.</p>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-6 py-4">
          <span className="text-xs text-muted-foreground">{busy ? `Writing ${progress}/${total}…` : ""}</span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={!canImport} onClick={() => void run()}>
              Import {parsed.length || ""}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
