import type { NavId } from "@/lib/nav";
import {
  Gauge,
  HardDriveDownload,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  Network,
  Rocket,
  ScrollText,
  Box,
  Settings,
  Share2,
  type LucideIcon,
} from "lucide-react";

export type ConsoleNavItem = { id: NavId; label: string; icon: LucideIcon };

export const CONSOLE_NAV: ConsoleNavItem[] = [
  { id: "overview", label: "Overview", icon: Gauge },
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "vault", label: "Secrets vault", icon: KeyRound },
  { id: "services", label: "Services", icon: LayoutDashboard },
  { id: "sandboxes", label: "Sandboxes", icon: Box },
  { id: "deployments", label: "Deployments", icon: Rocket },
  { id: "dr", label: "Disaster Recovery", icon: HardDriveDownload },
  { id: "exposure", label: "Exposure", icon: Share2 },
  { id: "connectivity", label: "Connectivity", icon: Network },
  { id: "logs", label: "Logs", icon: ScrollText },
  { id: "platform", label: "Platform", icon: Settings },
];

/** Primary destinations shown in the mobile bottom bar. */
export const MOBILE_TAB_NAV: ConsoleNavItem[] = [
  CONSOLE_NAV[0]!,
  CONSOLE_NAV[2]!,
  CONSOLE_NAV[1]!,
];