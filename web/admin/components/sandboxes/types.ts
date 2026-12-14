export type Guardrails = {
  max_concurrent: number;
  default_ttl_minutes: number;
  max_ttl_minutes: number;
  pool_cpu_limit: string;
  pool_memory_limit: string;
  per_sandbox_cpu_limit: string;
  per_sandbox_memory_limit: string;
};

export type SandboxItem = {
  id: string;
  image: string;
  status: string;
  created_at: string;
  ttl_minutes: number;
  ttl_left_seconds: number;
  cpu: string;
  memory: string;
};

export type SandboxesResponse = {
  enabled: boolean;
  state?: string;
  ready?: boolean;
  endpoint: string;
  api_key: string;
  guardrails: Guardrails;
  pool: { active_count: number; max_concurrent: number };
  sandboxes: SandboxItem[];
};

export const PRESET_IMAGES = [
  { label: "Python 3.12", value: "python:3.12-slim" },
  { label: "Node 22", value: "node:22-slim" },
  { label: "Ubuntu 24.04", value: "ubuntu:24.04" },
];

/** Reads `{error}` JSON bodies from the admin API, falling back to raw text. */
export async function apiError(
  res: Response,
  fallback: string,
): Promise<string> {
  const text = await res.text();
  try {
    const j = JSON.parse(text) as { error?: string };
    if (j.error) return j.error;
  } catch {
    /* not JSON */
  }
  return text.trim() || fallback;
}

export function formatTTL(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}
