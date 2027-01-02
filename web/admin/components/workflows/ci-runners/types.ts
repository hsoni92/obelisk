export type CIRunnerProvider = "github" | "gitlab" | "buildkite";

export type CIRunnerStatus = {
  state: string;
  message?: string;
};

export type CIRunner = {
  id: string;
  provider: CIRunnerProvider;
  enabled: boolean;
  labels?: string[];
  gitlab_url?: string;
  tags?: string[];
  buildkite_tags?: string[];
  status: CIRunnerStatus;
  remote?: boolean;
  peer_id?: string;
  peer_name?: string;
};

export type CIRunnersFeature = {
  enabled: boolean;
  runner_count: number;
  reconciler_active: boolean;
};

export function peerQuery(peerId?: string): string {
  return peerId ? `?peer_id=${encodeURIComponent(peerId)}` : "";
}

export function providerLabel(p: CIRunnerProvider): string {
  switch (p) {
    case "github":
      return "GitHub Actions";
    case "gitlab":
      return "GitLab CI";
    case "buildkite":
      return "Buildkite";
    default:
      return p;
  }
}