"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Box, Check, Container, Globe, Loader2, RefreshCw, Hand, Tag } from "lucide-react";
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
import { PortMap, type PortDraft } from "./port-map";

const PREFERRED_HTTP_PORTS = [80, 443, 8080, 8000, 3000, 4000, 5000, 8081, 8443];

function sortExposedPorts(ports: number[]): number[] {
  return [...new Set(ports)].sort((a, b) => {
    const ai = PREFERRED_HTTP_PORTS.indexOf(a);
    const bi = PREFERRED_HTTP_PORTS.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a - b;
  });
}
import { ImagePicker, type ImageOption } from "./image-picker";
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
import { apiError, type ImageMetadata, type RegistryCredential, type UpdatePolicy } from "./types";

const PUBLIC = "__public__";
const LOCAL_TARGET = "__local__";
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
  peers?: { id: string; name?: string; admitted?: boolean }[];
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
  peers = [],
  onCreated,
  onManageRegistries,
}: {
  onOpenChange: (o: boolean) => void;
  registries: RegistryCredential[];
  peers?: { id: string; name?: string; admitted?: boolean }[];
  onCreated: () => Promise<void>;
  onManageRegistries: () => void;
}) {
  const [step, setStep] = useState(0);
  const [targetPeerId, setTargetPeerId] = useState("");
  const [targetRegistries, setTargetRegistries] = useState<RegistryCredential[]>(registries);
  const [regId, setRegId] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  const [imageItems, setImageItems] = useState<ImageOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [ref, setRef] = useState("");
  const { image, tag } = splitRef(ref);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [kind, setKind] = useState("default");
  const [ports, setPorts] = useState<PortDraft[]>([
    { hostPort: DEFAULTS.hostPort, containerPort: DEFAULTS.containerPort },
  ]);
  const [health, setHealth] = useState(DEFAULTS.health);
  const [memoryLimitMB, setMemoryLimitMB] = useState("");
  const [cpuLimit, setCpuLimit] = useState("");
  const [envEntries, setEnvEntries] = useState<EnvEntry[]>([]);
  const [policy, setPolicy] = useState<UpdatePolicy>("auto_digest");
  const [autoExpose, setAutoExpose] = useState(true);
  const [inspecting, setInspecting] = useState(false);
  const [detected, setDetected] = useState(false);
  const [containerPortFromImage, setContainerPortFromImage] = useState(false);
  const [portsTouched, setPortsTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const targetReqRef = useRef(0);
  const peerQs = targetPeerId ? `peer_id=${encodeURIComponent(targetPeerId)}` : "";

  const pickTarget = async (peerId: string) => {
    const reqId = ++targetReqRef.current;
    setTargetPeerId(peerId);
    setRegId("");
    setOptions([]);
    setImageItems([]);
    setRef("");
    if (!peerId) {
      setTargetRegistries(registries);
      return;
    }
    try {
      const res = await fetch(`/api/v1/registries?peer_id=${encodeURIComponent(peerId)}`);
      if (targetReqRef.current !== reqId) return;
      if (res.ok) {
        const body = await res.json();
        if (targetReqRef.current !== reqId) return;
        setTargetRegistries(body.registries ?? []);
      } else {
        setTargetRegistries([]);
      }
    } catch {
      if (targetReqRef.current !== reqId) return;
      setTargetRegistries([]);
    }
  };

  const pickRegistry = async (id: string) => {
    setRegId(id);
    setOptions([]);
    setImageItems([]);
    setRef("");
    if (!id) return;
    setLoadingOptions(true);
    try {
      const suffix = peerQs ? `?${peerQs}` : "";
      const res = await fetch(`/api/v1/registries/${id}/images${suffix}`);
      if (!res.ok) return;
      const body = await res.json();
      const images: string[] = body.images ?? [];
      const metaList: ImageMetadata[] = body.image_meta ?? [];
      const metaByName = new Map<string, ImageMetadata>();
      for (const m of metaList) {
        metaByName.set(m.name, m);
      }
      const combos = await Promise.all(
        images.map(async (img) => {
          const tq = [`image=${encodeURIComponent(img)}`, peerQs].filter(Boolean).join("&");
          const r = await fetch(`/api/v1/registries/${id}/tags?${tq}`).catch(() => null);
          const tags: string[] = r?.ok ? ((await r.json()).tags ?? []) : [];
          const meta = metaByName.get(img);
          return (tags.length ? tags : ["latest"]).map((t): ImageOption => ({
            ref: `${img}:${t}`,
            lastUpdated: meta?.last_updated,
            isPrivate: meta?.is_private,
            pullCount: meta?.pull_count,
            description: meta?.description,
          }));
        }),
      );
      const flat = combos.flat();
      setImageItems(flat);
      setOptions(flat.map((x) => x.ref));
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
      const q = [`image=${encodeURIComponent(image)}`, `tag=${encodeURIComponent(tag)}`, peerQs]
        .filter(Boolean)
        .join("&");
      const url = regId
        ? `/api/v1/registries/${regId}/inspect?${q}`
        : `/api/v1/deployments/inspect?${q}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.exposed_ports?.length && !portsTouched) {
          const sorted = sortExposedPorts(data.exposed_ports as number[]);
          setPorts(sorted.map((p) => ({ hostPort: "", containerPort: String(p) })));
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

  const canNext = [!!image.trim() && !!name.trim(), ports.some((p) => !!p.containerPort), true][step];

  const submit = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/deployments${peerQs ? `?${peerQs}` : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          kind: kind.trim() || "default",
          registry_credential_id: regId || undefined,
          image: image.trim(),
          tag: tag.trim() || "latest",
          update_policy: policy,
          health_check_path: health,
          memory_limit_mb: memoryLimitMB.trim() ? Math.max(0, Number.parseInt(memoryLimitMB, 10) || 0) : undefined,
          cpu_limit: cpuLimit.trim() ? Math.max(0, Number.parseFloat(cpuLimit) || 0) : undefined,
          auto_expose: true,
          ports: ports
            .filter((p) => Number(p.containerPort) > 0)
            .map((p) => ({
              host_port: p.hostPort ? Number(p.hostPort) : 0,
              container_port: Number(p.containerPort),
            })),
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
              {peers.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="dep-target">Target host</Label>
                  <Select
                    value={targetPeerId || LOCAL_TARGET}
                    onValueChange={(v) => void pickTarget(v === LOCAL_TARGET ? "" : v)}
                  >
                    <SelectTrigger id="dep-target">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={LOCAL_TARGET}>This gateway (local)</SelectItem>
                      {peers.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          Remote · {p.name ?? p.id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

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
                    <SelectItem value={PUBLIC}>
                      <span className="inline-flex items-center gap-2">
                        <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                        <span>Public image</span>
                        <span className="text-muted-foreground">· no credentials</span>
                      </span>
                    </SelectItem>
                    {targetRegistries.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        <span className="inline-flex items-center gap-2">
                          {r.provider === "ghcr" ? (
                            <Box className="size-3.5 shrink-0 text-muted-foreground" />
                          ) : (
                            <Container className="size-3.5 shrink-0 text-sky-500" />
                          )}
                          <span className="font-medium">
                            {r.provider === "ghcr" ? "GHCR" : "Docker Hub"}
                          </span>
                          <span className="text-muted-foreground">· {r.username}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {targetRegistries.length === 0 && !targetPeerId && (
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
                  items={imageItems}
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

              <div className="space-y-1.5">
                <Label htmlFor="dep-kind">Kind</Label>
                <p className="text-[11px] text-muted-foreground">
                  Discovery label when this deployment is in a project. Replicas can share a kind.
                </p>
                <Input
                  id="dep-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  className="font-mono text-sm"
                  placeholder="default"
                  spellCheck={false}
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
                  ports={ports}
                  containerPortFromImage={containerPortFromImage}
                  onChange={(next) => {
                    setPortsTouched(true);
                    setContainerPortFromImage(false);
                    setPorts(next);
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

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="dep-mem">Memory limit (MB)</Label>
                  <Input
                    id="dep-mem"
                    type="number"
                    min={0}
                    step={64}
                    value={memoryLimitMB}
                    onChange={(e) => setMemoryLimitMB(e.target.value)}
                    placeholder="Unlimited (e.g. 512)"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dep-cpu">CPU limit (cores)</Label>
                  <Input
                    id="dep-cpu"
                    type="number"
                    min={0}
                    step={0.25}
                    value={cpuLimit}
                    onChange={(e) => setCpuLimit(e.target.value)}
                    placeholder="Unlimited (e.g. 1)"
                  />
                </div>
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

              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-muted/50 p-3.5 text-xs">
                <dt className="text-muted-foreground">Name</dt>
                <dd className="font-medium">{name}</dd>
                <dt className="text-muted-foreground">Image</dt>
                <dd className="truncate font-mono">{image}:{tag || "latest"}</dd>
                <dt className="text-muted-foreground">Ports</dt>
                <dd className="font-mono">
                  {ports
                    .filter((p) => p.containerPort)
                    .map((p) => `${p.hostPort || "auto"} → ${p.containerPort}`)
                    .join(", ")}
                </dd>
                <dt className="text-muted-foreground">Resources</dt>
                <dd className="font-mono">
                  {memoryLimitMB.trim() || cpuLimit.trim()
                    ? [
                        memoryLimitMB.trim() ? `${memoryLimitMB.trim()} MB` : null,
                        cpuLimit.trim() ? `${cpuLimit.trim()} CPU` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : "Unlimited"}
                </dd>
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
