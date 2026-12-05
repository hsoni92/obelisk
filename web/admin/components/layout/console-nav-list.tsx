"use client";

import { NAV_ROUTES, type NavId } from "@/lib/nav";
import { type ConsoleNavItem } from "@/lib/console-nav";
import { cn } from "@/lib/utils";
import Link from "next/link";

type ConsoleNavListProps = {
  items: ConsoleNavItem[];
  active: NavId;
  compact?: boolean;
  onNavigate?: () => void;
  className?: string;
};

export function ConsoleNavList({
  items,
  active,
  compact = false,
  onNavigate,
  className,
}: ConsoleNavListProps) {
  return (
    <nav className={cn("flex flex-col gap-1", className)} aria-label="Main">
      {items.map((item) => {
        const selected = active === item.id;
        const Icon = item.icon;
        return (
          <Link
            key={item.id}
            href={NAV_ROUTES[item.id]}
            onClick={onNavigate}
            title={item.label}
            aria-current={selected ? "page" : undefined}
            className={cn(
              "relative flex w-full shrink-0 items-center overflow-clip rounded-full py-2.5 pl-3 pr-3 text-left text-sm transition-colors",
              compact ? "justify-center px-0" : "",
              selected
                ? "font-medium text-ink-foreground"
                : "font-normal text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "absolute inset-0 rounded-full bg-ink transition-opacity duration-200",
                selected ? "opacity-100" : "opacity-0",
              )}
            />
            <Icon className="relative size-4 shrink-0" />
            {!compact ? (
              <span className="relative ml-2.5 overflow-hidden whitespace-nowrap">
                {item.label}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}