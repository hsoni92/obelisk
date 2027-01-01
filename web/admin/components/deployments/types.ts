export type Provider = "ghcr" | "dockerhub";
export type UpdatePolicy = "auto_digest" | "semver" | "manual";

export interface RegistryCredential {
  id: string;
  name: string;
  provider: Provider;
  username: string;
  created_at: string;
}

export interface ImageMetadata {
  name: string;
  last_updated?: string;
  description?: string;
  is_private?: boolean;
  pull_count?: number;
  star_count?: number;
}

export interface PortMapping {
  host_port: number;
  container_port: number;
  protocol?: string;
}

export interface EnvVar {
  key: string;
  value?: string;
  secret_ref?: string;
}

export interface DeploymentAPIKey {
  id: string;
  label: string;
  prefix: string;
  created_at: string;
  last_used_at?: string;
  request_count: number;
}

export interface Deployment {
  id: string;
  name: string;
  /** Discovery grouping label; multiple deployments may share a kind. */
  kind?: string;
  project_id?: string;
  registry_credential_id?: string;
  image: string;
  tag: string;
  current_digest?: string;
  update_policy: UpdatePolicy;
  health_check_path?: string;
  openapi_path?: string;
  ports?: PortMapping[];
  env_vars?: EnvVar[];
  memory_limit_mb?: number;
  cpu_limit?: number;
  auto_expose: boolean;
  public_url?: string;
  hibernate_enabled?: boolean;
  hibernate_idle_seconds?: number;
  last_activity_at?: string;
  status: string;
  last_error?: string;
  last_checked_at?: string;
  last_updated_at?: string;
  remote?: boolean;
  peer_id?: string;
  peer_name?: string;
}

export function peerQuery(d?: Pick<Deployment, "peer_id"> | null): string {
  return d?.peer_id ? `?peer_id=${encodeURIComponent(d.peer_id)}` : "";
}

export interface RolloutEvent {
  id: string;
  from_digest?: string;
  to_digest: string;
  trigger: string;
  status: string;
  error?: string;
  timestamp: string;
}

export const PROVIDER_LABEL: Record<Provider, string> = {
  ghcr: "GitHub (GHCR)",
  dockerhub: "Docker Hub",
};

export const POLICY_LABEL: Record<UpdatePolicy, string> = {
  auto_digest: "Auto-update",
  semver: "Semver",
  manual: "Manual",
};

export const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  hibernated: "Hibernated",
  updating: "Updating",
  update_available: "Update available",
  rolled_back: "Rolled back",
  failed: "Failed",
  stopped: "Stopped",
};

export function statusTone(status: string): "ok" | "warn" | "bad" | "idle" {
  if (status === "running") return "ok";
  if (status === "updating" || status === "update_available") return "warn";
  if (status === "failed") return "bad";
  return "idle";
}

export function timeAgo(iso?: string): string {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export async function apiError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body.error === "string" ? body.error : fallback;
}

export interface UnmanagedContainer {
  id: string;
  name: string;
  deployment_id: string;
  state: string;
  restart_count: number;
  crash_looping: boolean;
  stage: boolean;
  created_at?: string;
  remote?: boolean;
  peer_id?: string;
  peer_name?: string;
}

export interface MetricSample {
  t: number;
  cpu: number;
  mem_mb: number;
  mem_limit_mb: number;
  mem_pct: number;
  disk_mb: number;
  uptime_s: number;
}

export interface DeploymentMetrics {
  deployment_id: string;
  container_id?: string;
  uptime_s: number;
  latest?: MetricSample;
  history: MetricSample[];
}
