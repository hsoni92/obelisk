import type { NavId } from "@/lib/nav";
import {
  Box,
  FolderKanban,
  Gauge,
  HardDriveDownload,
  KeyRound,
  LayoutDashboard,
  Network,
  Rocket,
  ScrollText,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type NavGroupId = "workspace" | "workloads" | "workflows" | "gateways" | "operations";

export type ConsoleNavItem = {
  id: NavId;
  label: string;
  icon: LucideIcon;
  group: NavGroupId;
};

export type ConsoleNavGroup = {
  id: NavGroupId;
  label: string;
  items: ConsoleNavItem[];
};

export const CONSOLE_NAV_GROUPS: ConsoleNavGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { id: "overview", label: "Overview", icon: Gauge, group: "workspace" },
      { id: "projects", label: "Projects", icon: FolderKanban, group: "workspace" },
      { id: "vault", label: "Secrets vault", icon: KeyRound, group: "workspace" },
    ],
  },
  {
    id: "workloads",
    label: "Workloads",
    items: [
      { id: "services", label: "Services", icon: LayoutDashboard, group: "workloads" },
      { id: "sandboxes", label: "Sandboxes", icon: Box, group: "workloads" },
      { id: "deployments", label: "Deployments", icon: Rocket, group: "workloads" },
    ],
  },
  {
    id: "workflows",
    label: "Workflows",
    items: [
      { id: "ci-runners", label: "CI Runners", icon: Workflow, group: "workflows" },
    ],
  },
  {
    id: "gateways",
    label: "Gateways",
    items: [
      { id: "model-gateway", label: "Model Gateway", icon: Sparkles, group: "gateways" },
      { id: "exposure", label: "Exposure", icon: Share2, group: "gateways" },
      { id: "connectivity", label: "Connectivity", icon: Network, group: "gateways" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      { id: "dr", label: "Disaster Recovery", icon: HardDriveDownload, group: "operations" },
      { id: "security", label: "Security", icon: ShieldCheck, group: "operations" },
      { id: "logs", label: "Logs", icon: ScrollText, group: "operations" },
      { id: "platform", label: "Platform", icon: Settings, group: "operations" },
    ],
  },
];

export const CONSOLE_NAV: ConsoleNavItem[] = CONSOLE_NAV_GROUPS.flatMap(
  (group) => group.items,
);

/** Primary destinations shown in the mobile bottom bar. */
export const MOBILE_TAB_NAV: ConsoleNavItem[] = [
  CONSOLE_NAV_GROUPS[0]!.items[0]!,
  CONSOLE_NAV_GROUPS[0]!.items[2]!,
  CONSOLE_NAV_GROUPS[0]!.items[1]!,
];
