export type NavId =
  | "overview"
  | "services"
  | "sandboxes"
  | "deployments"
  | "ci-runners"
  | "projects"
  | "vault"
  | "dr"
  | "exposure"
  | "model-gateway"
  | "connectivity"
  | "security"
  | "logs"
  | "platform";

export const NAV_ROUTES: Record<NavId, string> = {
  overview: "/overview",
  services: "/services",
  sandboxes: "/sandboxes",
  deployments: "/deployments",
  "ci-runners": "/workflows/ci-runners",
  projects: "/projects",
  vault: "/vault",
  dr: "/dr",
  exposure: "/exposure",
  "model-gateway": "/model-gateway",
  connectivity: "/connectivity",
  security: "/security",
  logs: "/logs",
  platform: "/platform",
};

export const PAGE_TITLES: Record<
  NavId,
  { title: string; subtitle: string }
> = {
  overview: {
    title: "Overview",
    subtitle:
      "Platform and data services health from k3s/Helm, with recent state history.",
  },
  services: {
    title: "Services",
    subtitle:
      "Manage instances in one table — sort, filter, copy connection strings per row.",
  },
  sandboxes: {
    title: "Sandboxes",
    subtitle:
      "Ephemeral container workloads and agent CLIs powered by OpenSandbox on k3s.",
  },
  deployments: {
    title: "Deployments",
    subtitle:
      "Deploy Docker containers with automatic registry polling, health-check & swap, and 1-click rollback.",
  },
  "ci-runners": {
    title: "CI Runners",
    subtitle:
      "Self-hosted GitHub Actions, GitLab CI, and Buildkite agents — on this machine or a paired peer.",
  },
  projects: {
    title: "Projects",
    subtitle:
      "Group data services and exposure gateways for connection discovery URLs.",
  },
  vault: {
    title: "Secrets vault",
    subtitle:
      "App secrets by project and environment — synced to your encrypted blueprint mirror when unlocked.",
  },
  dr: {
    title: "Disaster Recovery",
    subtitle:
      "Add S3/R2 destinations, set global policy and replication, then back up every running data service.",
  },
  exposure: {
    title: "Exposure",
    subtitle: "Kong HTTP routes and public edge exposure.",
  },
  "model-gateway": {
    title: "Model Gateway",
    subtitle:
      "One OpenAI-style API for chat, images, speech, decisions and more: named routes with fallbacks, or direct models.",
  },
  connectivity: {
    title: "Connectivity",
    subtitle: "Gateway role and peer tunnels.",
  },
  security: {
    title: "Security",
    subtitle:
      "Lightweight host hardening: CrowdSec IPS, AIDE integrity, Lynis audits, Trivy images, firewall, and updates.",
  },
  logs: {
    title: "Logs",
    subtitle:
      "Live and historical platform logs across controller, gateways, deployments, and peers.",
  },
  platform: {
    title: "Platform",
    subtitle: "Appearance and blueprint — always available here.",
  },
};

const PATH_TO_NAV: Record<string, NavId> = Object.fromEntries(
  (Object.entries(NAV_ROUTES) as [NavId, string][]).map(([id, path]) => [
    path,
    id,
  ]),
) as Record<string, NavId>;

export function navIdFromPathname(pathname: string): NavId | null {
  return PATH_TO_NAV[pathname] ?? null;
}