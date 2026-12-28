"use client";

import { MOBILE_TAB_NAV, type ConsoleNavItem } from "@/lib/console-nav";
import { NAV_ROUTES, type NavId } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";

type MobileBottomNavProps = {
  active: NavId;
  onOpenMenu: () => void;
};

const MORE_IDS = new Set<NavId>([
  "dr",
  "exposure",
  "model-gateway",
  "connectivity",
  "logs",
  "platform",
]);

export function MobileBottomNav({ active, onOpenMenu }: MobileBottomNavProps) {
  const moreActive = MORE_IDS.has(active);

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-rb-2 md:hidden"
      aria-label="Quick navigation"
    >
      <BottomNavItems active={active} moreActive={moreActive} onOpenMenu={onOpenMenu} />
    </nav>
  );
}

function BottomNavItems({
  active,
  moreActive,
  onOpenMenu,
}: {
  active: NavId;
  moreActive: boolean;
  onOpenMenu: () => void;
}) {
  return (
    <ul className="mx-auto flex max-w-lg items-stretch justify-around px-2 pt-1.5">
      {MOBILE_TAB_NAV.map((item) => (
        <Tab key={item.id} item={item} active={active === item.id} />
      ))}
      <li className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMenu}
          className={cn(
            "mx-auto flex w-full max-w-[5.5rem] flex-col items-center gap-0.5 rounded-xl px-2 py-2 text-[10px] font-medium transition-colors",
            moreActive
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
          aria-label="All sections"
          aria-expanded={undefined}
        >
          <span
            className={cn(
              "flex size-9 items-center justify-center rounded-full transition-colors",
              moreActive ? "bg-ink text-ink-foreground" : "bg-muted",
            )}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </span>
          <span>More</span>
        </button>
      </li>
    </ul>
  );
}

function Tab({ item, active }: { item: ConsoleNavItem; active: boolean }) {
  const Icon = item.icon;
  const short =
    item.id === "overview"
      ? "Home"
      : item.id === "services"
        ? "Services"
        : item.label;
  return (
    <li className="min-w-0 flex-1">
      <Link
        href={NAV_ROUTES[item.id]}
        className={cn(
          "mx-auto flex w-full max-w-[5.5rem] flex-col items-center gap-0.5 rounded-xl px-2 py-2 text-[10px] font-medium transition-colors",
          active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
        aria-current={active ? "page" : undefined}
      >
        <span
          className={cn(
            "flex size-9 items-center justify-center rounded-full transition-colors",
            active ? "bg-ink text-ink-foreground" : "bg-muted",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="truncate">{short}</span>
      </Link>
    </li>
  );
}