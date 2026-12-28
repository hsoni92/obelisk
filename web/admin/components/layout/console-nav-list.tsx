"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NAV_ROUTES, type NavId } from "@/lib/nav";
import { type ConsoleNavGroup, type ConsoleNavItem } from "@/lib/console-nav";
import { cn } from "@/lib/utils";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

/** Fixed row heights + gaps for deterministic overflow & density math. */
const DESKTOP_ROW_HEIGHT = 36; // h-9
const DESKTOP_ROW_GAP = 2; // gap-0.5
const TOUCH_ROW_HEIGHT = 40; // h-10
const TOUCH_ROW_GAP = 4; // gap-1
const GROUP_LABEL_HEIGHT = 22; // pt-2 pb-0.5 + 10px line
const GROUP_DIVIDER_HEIGHT = 13; // my-1.5 + 1px hairline

type ConsoleNavListProps = {
  items?: ConsoleNavItem[];
  groups?: ConsoleNavGroup[];
  active: NavId;
  compact?: boolean;
  /** Larger 40px rows for comfortable touch targets (mobile drawer). */
  touchTargets?: boolean;
  /** Controls group headings: auto collapses to dividers before overflowing. */
  showGroupLabels?: "auto" | "always" | "never";
  /** Available max height (px) for the list. When set, trailing items move into an overflow menu. */
  maxHeight?: number;
  onNavigate?: () => void;
  className?: string;
};

type OverflowGroup = {
  id: string;
  label: string;
  items: ConsoleNavItem[];
};

function groupOverflowItems(
  items: ConsoleNavItem[],
  groupLabels: Map<string, string>,
): OverflowGroup[] {
  const result: OverflowGroup[] = [];
  for (const item of items) {
    const last = result[result.length - 1];
    if (last && last.id === item.group) {
      last.items.push(item);
    } else {
      result.push({
        id: item.group,
        label: groupLabels.get(item.group) ?? item.group,
        items: [item],
      });
    }
  }
  return result;
}

export function ConsoleNavList({
  items,
  groups,
  active,
  compact = false,
  touchTargets = false,
  showGroupLabels = "auto",
  maxHeight,
  onNavigate,
  className,
}: ConsoleNavListProps) {
  const router = useRouter();

  const resolvedGroups = React.useMemo<ConsoleNavGroup[]>(() => {
    if (groups?.length) return groups;
    return [{ id: "workspace", label: "", items: items ?? [] }];
  }, [groups, items]);

  const flatItems = React.useMemo(
    () => resolvedGroups.flatMap((group) => group.items),
    [resolvedGroups],
  );

  const groupLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const group of resolvedGroups) {
      if (group.label) map.set(group.id, group.label);
    }
    return map;
  }, [resolvedGroups]);

  const rowHeight = touchTargets ? TOUCH_ROW_HEIGHT : DESKTOP_ROW_HEIGHT;
  const rowGap = touchTargets ? TOUCH_ROW_GAP : DESKTOP_ROW_GAP;
  const rowStep = rowHeight + rowGap;
  const hasMultipleGroups = resolvedGroups.length > 1;

  // Height estimates for progressive adaptation:
  // 1) All items + group labels (most scannable)
  // 2) All items + hairline dividers (compact, keeps all items visible)
  // 3) Overflow trailing items into a grouped "More" menu (shortest screens)
  const fullWithLabelsHeight =
    flatItems.length * rowHeight +
    Math.max(0, flatItems.length - 1) * rowGap +
    (hasMultipleGroups ? resolvedGroups.length * GROUP_LABEL_HEIGHT : 0);

  const fullWithDividersHeight =
    flatItems.length * rowHeight +
    Math.max(0, flatItems.length - 1) * rowGap +
    (hasMultipleGroups ? (resolvedGroups.length - 1) * GROUP_DIVIDER_HEIGHT : 0);

  const hasMaxHeight = typeof maxHeight === "number" && maxHeight > 0;

  const renderLabels =
    !compact &&
    hasMultipleGroups &&
    (showGroupLabels === "always" ||
      (showGroupLabels === "auto" &&
        (!hasMaxHeight || maxHeight >= fullWithLabelsHeight)));

  let visibleCount = flatItems.length;
  if (hasMaxHeight) {
    const fitsFully = renderLabels
      ? maxHeight >= fullWithLabelsHeight
      : maxHeight >= fullWithDividersHeight;

    if (!fitsFully) {
      // Reserve space for group dividers plus the divider above the "More" trigger.
      const dividerBudget =
        (hasMultipleGroups ? (resolvedGroups.length - 1) * GROUP_DIVIDER_HEIGHT : 0) +
        GROUP_DIVIDER_HEIGHT;
      const availableForRows = Math.max(0, maxHeight - dividerBudget);
      const capacity = Math.max(
        1,
        Math.floor((availableForRows + rowGap) / rowStep),
      );
      if (capacity < flatItems.length) {
        // Reserve one slot for the "More" overflow trigger.
        visibleCount = Math.max(1, capacity - 1);
      }
    }
  }

  const overflowItems = flatItems.slice(visibleCount);
  const activeOverflow = overflowItems.find((item) => item.id === active);
  const overflowGroups = groupOverflowItems(overflowItems, groupLabels);

  const visibleGroups: ConsoleNavGroup[] = [];
  let remaining = visibleCount;
  for (const group of resolvedGroups) {
    if (remaining <= 0) break;
    const slice = group.items.slice(0, remaining);
    if (slice.length > 0) {
      visibleGroups.push({ ...group, items: slice });
      remaining -= slice.length;
    }
  }

  return (
    <nav
      className={cn("flex flex-col", touchTargets ? "gap-1" : "gap-0.5", className)}
      aria-label="Main"
    >
      {visibleGroups.map((group, groupIndex) => (
        <React.Fragment key={group.id}>
          {renderLabels && group.label ? (
            <p
              className={cn(
                "px-3 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground/65 select-none",
                groupIndex === 0 ? "pb-0.5 pt-1" : "pb-0.5 pt-2.5",
              )}
            >
              {group.label}
            </p>
          ) : groupIndex > 0 ? (
            <div
              aria-hidden
              className={cn(
                "h-px bg-border/80",
                compact ? "mx-auto my-1.5 w-5" : "mx-2.5 my-1.5",
              )}
            />
          ) : null}

          {group.items.map((item) => {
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
                  "relative flex w-full shrink-0 items-center overflow-clip rounded-full px-3 text-left transition-colors",
                  touchTargets ? "h-10 text-sm" : "h-9 text-[13.5px]",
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
        </React.Fragment>
      ))}

      {overflowItems.length > 0 ? (
        <>
          <div
            aria-hidden
            className={cn(
              "h-px bg-border/80",
              compact ? "mx-auto my-1.5 w-5" : "mx-2.5 my-1.5",
            )}
          />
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
                  "group relative flex w-full shrink-0 items-center overflow-clip rounded-full px-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  touchTargets ? "h-10 text-sm" : "h-9 text-[13.5px]",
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
              className="min-w-[216px] rounded-2xl border border-border/60 bg-card p-1.5 shadow-rb-2"
            >
              {overflowGroups.map((group, groupIndex) => (
                <React.Fragment key={group.id}>
                  {groupIndex > 0 ? <DropdownMenuSeparator className="my-1" /> : null}
                  {group.label && hasMultipleGroups ? (
                    <DropdownMenuLabel className="px-3 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground/65">
                      {group.label}
                    </DropdownMenuLabel>
                  ) : null}
                  {group.items.map((item) => {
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
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : null}
    </nav>
  );
}
