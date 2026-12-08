"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Loader2, RefreshCw, Hand, Tag } from "lucide-react";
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
import { PortMap } from "./port-map";
import { ImagePicker } from "./image-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  EnvConfigurator,
  envEntriesToVars,
  keysFromImageInspect,
  type EnvEntry,
} from "./env-configurator";
import { apiError, type RegistryCredential, type UpdatePolicy } from "./types";

const PUBLIC = "__public__";
const STEPS = ["Image", "Runtime", "Updates"] as const;

const POLICIES: { id: UpdatePolicy; title: string; desc: string; icon: typeof RefreshCw }[] = [
  { id: "auto_digest", title: "Auto-update", desc: "Roll out when the tag’s image changes. Health-checked, auto-rollback.", icon: RefreshCw },
  { id: "semver", title: "Semver", desc: "Follow newer semantic versions only.", icon: Tag },
  { id: "manual", title: "Manual", desc: "Notify me; I’ll update by hand.", icon: Hand },
];

const DEFAULTS = { hostPort: "18080", containerPort: "8080", health: "/healthz" };

function splitRef(ref: string): { image: string; tag: string } {
  const v = ref.trim();
  const i = v.lastIndexOf(":");
  if (i > v.lastIndexOf("/") && i > 0) return { image: v.slice(0, i), tag: v.slice(i + 1) || "latest" };
  return { image: v, tag: "latest" };
}

function deriveName(image: string, tag: string) {
  const repo = image.split("/").pop() ?? "";
  const base = tag ? `${repo}-${tag}` : repo;
  return base.replace(/[^a-zA-Z0-9-_.]/g, "-").toLowerCase();
}

export function NewDeploymentDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  registries: RegistryCredential[];
  onCreated: () => Promise<void>;
  onManageRegistries: () => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {/* Content mounts only while open, so the wizard state resets each time. */}
      <DialogContent className="max-w-2xl">
        <Wizard {...props} />
      </DialogContent>
    </Dialog>
  );
}

function Wizard({
  onOpenChange,
  registries,
  onCreated,
  onManageRegistries,
}: {
  onOpenChange: (o: boolean) => void;
  registries: RegistryCredential[];
  onCreated: () => Promise<void>;
  onManageRegistries: () => void;
}) {
  const [step, setStep] = useState(0);
  const [regId, setRegId] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [ref, setRef] = useState("");
  const { image, tag } = splitRef(ref);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [hostPort, setHostPort] = useState(DEFAULTS.hostPort);
  const [containerPort, setContainerPort] = useState(DEFAULTS.containerPort);
  const [health, setHealth] = useState(DEFAULTS.health);
  const [envEntries, setEnvEntries] = useState<EnvEntry[]>([]);
  const [policy, setPolicy] = useState<UpdatePolicy>("auto_digest");
  const [autoExpose, setAutoExpose] = useState(true);
  const [inspecting, setInspecting] = useState(false);
  const [detected, setDetected] = useState(false);
  const [containerPortFromImage, setContainerPortFromImage] = useState(false);
  const [portsTouched, setPortsTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const pickRegistry = async (id: string) => {
    setRegId(id);
    setOptions([]);
    setRef("");
    if (!id) return;
    setLoadingOptions(true);
    try {
      const res = await fetch(`/api/v1/deployments/registries/${id}/images`);
      if (!res.ok) return;
      const images: string[] = (await res.json()).images ?? [];
      const combos = await Promise.all(
        images.map(async (img) => {
          const r = await fetch(
            `/api/v1/deployments/registries/${id}/tags?image=${encodeURIComponent(img)}`,
          ).catch(() => null);
          const tags: string[] = r?.ok ? ((await r.json()).tags ?? []) : [];
          return (tags.length ? tags : ["latest"]).map((t) => `${img}:${t}`);
        }),
      );
      setOptions(combos.flat());
    } finally {
      setLoadingOptions(false);
    }
  };

  const onRefChange = (v: string) => {
    setRef(v);
    if (!nameTouched) {
      const r = splitRef(v);
      setName(deriveName(r.image, r.tag));
    }
  };

  const goRuntime = async () => {
    setStep(1);
    if (!image.trim()) return;
    setInspecting(true);
    setContainerPortFromImage(false);
    try {
      const q = `image=${encodeURIComponent(image)}&tag=${encodeURIComponent(tag)}`;
      const url = regId
        ? `/api/v1/deployments/registries/${regId}/inspect?${q}`
        : `/api/v1/deployments/inspect?${q}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.exposed_ports?.length && !portsTouched) {
          const port = String(data.exposed_ports[0]);
          setContainerPort(port);
          setHostPort(port);
          setContainerPortFromImage(true);
          setDetected(true);
        }
        if (data.env_keys?.length) {
          setEnvEntries((cur) => {
            if (cur.length > 0) return cur;
            setDetected(true);
            return keysFromImageInspect(data.env_keys, []);
          });
        }
      }
    } finally {
      setInspecting(false);
    }
  };

  const envCount = useMemo(() => envEntries.filter((e) => e.key.trim()).length, [envEntries]);

  const canNext = [!!image.trim() && !!name.trim(), !!hostPort && !!containerPort, true][step];

  const submit = async () => {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/deployments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          registry_credential_id: regId || undefined,
          image: image.trim(),
          tag: tag.trim() || "latest",
          update_policy: policy,
          health_check_path: health,
          auto_expose: autoExpose,
          ports: [{ host_port: Number(hostPort), container_port: Number(containerPort) }],
          env_vars: envEntriesToVars(envEntries),
        }),
      });
      if (!res.ok) {
        toast.error("Deployment failed to start", await apiError(res, "Please review the settings."));
        return;
      }
      toast.success("Deployment created", `${name} is rolling out.`);
      onOpenChange(false);
      await onCreated();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
        <DialogHeader>
          <DialogTitle>New deployment</DialogTitle>
          <DialogDescription>Run a container image and keep it up to date.</DialogDescription>
          <ol className="flex items-center gap-2 pt-3" aria-label="Progress">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-[11px] transition-colors",
                    i < step && "bg-success text-white",
                    i === step && "bg-foreground text-background",
                    i > step && "bg-muted-foreground/20 text-muted-foreground",
                  )}
                >
                  {i < step ? <Check className="size-3" /> : i + 1}
                </span>
                <span className={cn("text-xs", i === step ? "font-medium" : "text-muted-foreground")}>{s}</span>
                {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
              </li>
            ))}
          </ol>
        </DialogHeader>

        <DialogBody className="min-h-[360px]">
          {step === 0 && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="dep-registry">Registry</Label>
                <Select
                  value={regId || PUBLIC}
                  onValueChange={(v) => void pickRegistry(v === PUBLIC ? "" : v)}
                >
                  <SelectTrigger id="dep-registry">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PUBLIC}>Public image · no credentials</SelectItem>
                    {registries.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.username} · {r.provider === "ghcr" ? "GHCR" : "Docker Hub"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {registries.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Need a private image?{" "}
                    <button type="button" className="text-link hover:underline" onClick={onManageRegistries}>
                      Connect a registry
                    </button>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="dep-image">Image</Label>
                <ImagePicker
                  id="dep-image"
                  value={ref}
                  options={options}
                  loading={loadingOptions}
                  onChange={onRefChange}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="dep-name">Name</Label>
                <Input
                  id="dep-name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameTouched(true);
                  }}
                  placeholder="my-api"
                />
              </div>
            </>
          )}

          {step === 1 && (
            <>
              {inspecting ? (
                <p className="flex items-center gap-2 rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Inspecting image for ports and env keys…
                </p>
              ) : detected ? (
                <p className="flex items-center gap-2 rounded-xl bg-success-tint px-3.5 py-2.5 text-xs text-success">
                  <Check className="size-3.5" /> Ports and env keys detected from the image.
                </p>
              ) : null}

              <div className="space-y-1.5">
                <Label>Port mapping</Label>
                <PortMap
                  hostPort={hostPort}
                  containerPort={containerPort}
                  containerPortFromImage={containerPortFromImage}
                  onHostPort={(v) => {
                    setPortsTouched(true);
                    setContainerPortFromImage(false);
                    setHostPort(v);
                  }}
                  onContainerPort={(v) => {
                    setPortsTouched(true);
                    setContainerPortFromImage(false);
                    setContainerPort(v);
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="dep-hc">Health check path</Label>
                <Input id="dep-hc" value={health} onChange={(e) => setHealth(e.target.value)} placeholder="/healthz" />
                <p className="text-[11px] text-muted-foreground">
                  Requested on the container after each update; a failure triggers an automatic rollback.
                </p>
              </div>

              <EnvConfigurator entries={envEntries} onChange={setEnvEntries} />
            </>
          )}

          {step === 2 && (
            <>
              <div className="space-y-1.5">
                <Label>Update policy</Label>
                <div className="space-y-2">
                  {POLICIES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPolicy(p.id)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-xl p-3 text-left ring-1 transition-all",
                        policy === p.id ? "bg-muted ring-2 ring-foreground" : "ring-border hover:bg-muted/60",
                      )}
                    >
                      <p.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span>
                        <span className="block text-sm font-medium">{p.title}</span>
                        <span className="block text-xs text-muted-foreground">{p.desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl p-3 ring-1 ring-border">
                <span>
                  <span className="block text-sm font-medium">Expose via project</span>
                  <span className="block text-xs text-muted-foreground">Publish through the gateway. Off keeps it internal.</span>
                </span>
                <Switch checked={autoExpose} onCheckedChange={setAutoExpose} />
              </label>

              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-muted/50 p-3.5 text-xs">
                <dt className="text-muted-foreground">Name</dt>
                <dd className="font-medium">{name}</dd>
                <dt className="text-muted-foreground">Image</dt>
                <dd className="truncate font-mono">{image}:{tag || "latest"}</dd>
                <dt className="text-muted-foreground">Ports</dt>
                <dd className="font-mono">{hostPort} → {containerPort}</dd>
                <dt className="text-muted-foreground">Environment</dt>
                <dd>{envCount === 0 ? "None" : `${envCount} variable${envCount === 1 ? "" : "s"}`}</dd>
              </dl>
            </>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <Button variant="outline" size="sm" onClick={() => (step === 0 ? onOpenChange(false) : setStep(step - 1))}>
            {step > 0 && <ArrowLeft className="size-3.5" />}
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < 2 ? (
            <Button size="sm" disabled={!canNext} onClick={() => (step === 0 ? void goRuntime() : setStep(2))}>
              Continue <ArrowRight className="size-3.5" />
            </Button>
          ) : (
            <Button size="sm" disabled={submitting} onClick={() => void submit()}>
              {submitting && <Loader2 className="size-3.5 animate-spin" />}
              Deploy
            </Button>
          )}
        </DialogFooter>
    </>
  );
}
