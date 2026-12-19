"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NAV_ROUTES, type NavId } from "@/lib/nav";
import { type ConsoleNavItem } from "@/lib/console-nav";
import { cn } from "@/lib/utils";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

/** Fixed row height (h-10) + vertical gap (gap-1) for deterministic overflow math. */
const ITEM_HEIGHT = 40;
const ITEM_GAP = 4;
const ROW_STEP = ITEM_HEIGHT + ITEM_GAP;

type ConsoleNavListProps = {
  items: ConsoleNavItem[];
  active: NavId;
  compact?: boolean;
  /** Available max height (px) for the list. When set, trailing items move into an overflow menu. */
  maxHeight?: number;
  onNavigate?: () => void;
  className?: string;
};

export function ConsoleNavList({
  items,
  active,
  compact = false,
  maxHeight,
  onNavigate,
  className,
}: ConsoleNavListProps) {
  const router = useRouter();

  // Compute how many rows fit cleanly without scrolling.
  let visibleCount = items.length;
  if (typeof maxHeight === "number" && maxHeight > 0) {
    const capacity = Math.max(1, Math.floor((maxHeight + ITEM_GAP) / ROW_STEP));
    if (capacity < items.length) {
      // Reserve one slot for the "More" overflow trigger.
      visibleCount = Math.max(0, capacity - 1);
    }
  }

  const visibleItems = items.slice(0, visibleCount);
  const overflowItems = items.slice(visibleCount);
  const activeOverflow = overflowItems.find((item) => item.id === active);

  return (
    <nav className={cn("flex flex-col gap-1", className)} aria-label="Main">
      {visibleItems.map((item) => {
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
              "relative flex h-10 w-full shrink-0 items-center overflow-clip rounded-full px-3 text-left text-sm transition-colors",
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

      {overflowItems.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={
                activeOverflow
                  ? `${activeOverflow.label} (and ${overflowItems.length - 1} more)`
                  : `${overflowItems.length} more sections`
              }
              aria-label={
                activeOverflow
                  ? `More sections — current: ${activeOverflow.label}`
                  : `More sections (${overflowItems.length})`
              }
              className={cn(
                "group relative flex h-10 w-full shrink-0 items-center overflow-clip rounded-full px-3 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                compact ? "justify-center px-0" : "",
                activeOverflow
                  ? "font-medium text-ink-foreground"
                  : "font-normal text-muted-foreground hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "absolute inset-0 rounded-full bg-ink transition-opacity duration-200",
                  activeOverflow ? "opacity-100" : "opacity-0",
                )}
              />
              {activeOverflow && !compact ? (
                <activeOverflow.icon className="relative size-4 shrink-0" />
              ) : (
                <MoreHorizontal className="relative size-4 shrink-0" />
              )}
              {compact ? (
                activeOverflow ? (
                  <span
                    aria-hidden
                    className="absolute right-2 top-2 size-1.5 rounded-full bg-broadcast"
                  />
                ) : null
              ) : (
                <>
                  <span className="relative ml-2.5 min-w-0 flex-1 truncate">
                    {activeOverflow ? activeOverflow.label : "More"}
                  </span>
                  {activeOverflow ? (
                    <ChevronRight
                      aria-hidden
                      className="relative size-3.5 shrink-0 opacity-70 transition-transform duration-150 group-data-[state=open]:translate-x-0.5"
                    />
                  ) : (
                    <span className="relative ml-1 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground transition-colors group-hover:bg-background/70 group-hover:text-foreground group-data-[state=open]:bg-background/70 group-data-[state=open]:text-foreground">
                      {overflowItems.length}
                    </span>
                  )}
                </>
              )}
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            side="right"
            align="end"
            sideOffset={14}
            collisionPadding={12}
            className="min-w-[210px] rounded-2xl border border-border/60 bg-card p-1.5 shadow-rb-2"
          >
            {overflowItems.map((item) => {
              const selected = active === item.id;
              const Icon = item.icon;
              return (
                <DropdownMenuItem
                  key={item.id}
                  onSelect={() => {
                    router.push(NAV_ROUTES[item.id]);
                    onNavigate?.();
                  }}
                  className={cn(
                    "flex h-9 cursor-pointer items-center gap-2.5 rounded-full px-3 text-sm transition-colors",
                    selected
                      ? "bg-ink font-medium text-ink-foreground focus:bg-ink focus:text-ink-foreground"
                      : "text-muted-foreground focus:bg-muted focus:text-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{item.label}</span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </nav>
  );
}