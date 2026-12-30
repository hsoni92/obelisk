"use client";

import { ObeliskWordmark } from "@/components/brand/obelisk-logo";
import { usePeerUIContext } from "@/lib/peer-context";
import { ConsoleNavList } from "@/components/layout/console-nav-list";
import { MobileBottomNav } from "@/components/layout/mobile-bottom-nav";
import { SidebarFooter } from "@/components/layout/sidebar-footer";
import { InstallAppButton } from "@/components/pwa/install-app-button";
import { CONSOLE_NAV_GROUPS } from "@/lib/console-nav";
import { type NavId } from "@/lib/nav";
import { useIsMobile } from "@/lib/use-mobile";
import { cn } from "@/lib/utils";
import { MotionConfig, motion } from "framer-motion";
import { Menu, Search } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export type { NavId };

type AppShellProps = {
  active: NavId;
  children: React.ReactNode;
  meta?: React.ReactNode;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  defaultRail?: boolean;
};

export function AppShell({
  active,
  children,
  meta,
  searchQuery = "",
  onSearchChange,
  defaultRail = false,
}: AppShellProps) {
  const isMobile = useIsMobile();
  const [rail, setRail] = React.useState(defaultRail);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const { isPeerUI, peerId } = usePeerUIContext();
  const [machineName, setMachineName] = React.useState("");
  React.useEffect(() => {
    if (isPeerUI) return;
    let active = true;
    fetch("/api/v1/machine/identity", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { machine_name?: string } | null) => {
        if (active && data) setMachineName((data.machine_name ?? "").trim());
      })
      .catch(() => {});
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ machine_name?: string }>).detail;
      setMachineName((detail?.machine_name ?? "").trim());
    };
    window.addEventListener("obelisk:machine-name-changed", onChanged);
    return () => {
      active = false;
      window.removeEventListener("obelisk:machine-name-changed", onChanged);
    };
  }, [isPeerUI]);
  const logoSubtitle = isPeerUI
    ? peerId
      ? `Peer console · ${peerId}`
      : "Peer console"
    : machineName || "Admin console";
  const logoIndicatorClass = isPeerUI ? "bg-cyan" : "bg-broadcast";
  const [mobileSearchOpen, setMobileSearchOpen] = React.useState(false);
  const navSlotRef = React.useRef<HTMLDivElement | null>(null);
  const [navMaxHeight, setNavMaxHeight] = React.useState<number | undefined>(
    undefined,
  );

  React.useLayoutEffect(() => {
    const el = navSlotRef.current;
    if (!el) return;
    // Account for the nav card's vertical padding (p-2 = 16px).
    const update = () => setNavMaxHeight(Math.max(0, el.clientHeight - 16));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ease = [0.32, 0.72, 0, 1] as const;
  const showSearch = onSearchChange !== undefined;

  React.useEffect(() => {
    if (!isMobile) setMobileNavOpen(false);
  }, [isMobile]);

  const closeMobileNav = React.useCallback(() => setMobileNavOpen(false), []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh overflow-hidden text-foreground">
        {/* Desktop sidebar */}
        <motion.aside
          initial={false}
          animate={{ width: rail ? 76 : 240 }}
          transition={{ duration: 0.26, ease, delay: rail ? 0.1 : 0 }}
          className="hidden h-full shrink-0 flex-col overflow-clip py-5 pl-5 md:flex"
        >
          <div className="pl-1">
            <ObeliskWordmark
              compact={rail}
              subtitle={logoSubtitle}
              indicatorClassName={logoIndicatorClass}
            />
          </div>

          <div
            ref={navSlotRef}
            className="my-5 flex min-h-0 w-full flex-1 flex-col"
          >
            <div className="w-full rounded-[28px] bg-card p-2 shadow-rb-2">
              <ConsoleNavList
                groups={CONSOLE_NAV_GROUPS}
                active={active}
                compact={rail}
                showGroupLabels="auto"
                maxHeight={navMaxHeight}
              />
            </div>
          </div>

          <SidebarFooter rail={rail} className="mt-0 shrink-0" />
        </motion.aside>

        {/* Mobile navigation drawer */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent side="left" className="max-w-[min(100%,20rem)] gap-0 p-0">
            <SheetHeader className="border-none px-5 pb-2 pt-6">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <Link href="/overview" onClick={closeMobileNav} className="inline-flex">
                <ObeliskWordmark
                  subtitle={logoSubtitle}
                  indicatorClassName={logoIndicatorClass}
                />
              </Link>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-6">
              <div className="rounded-[28px] bg-muted/80 p-2">
                <ConsoleNavList
                  groups={CONSOLE_NAV_GROUPS}
                  active={active}
                  touchTargets
                  showGroupLabels="always"
                  onNavigate={closeMobileNav}
                />
              </div>
              <div className="mt-4 w-full">
                <SidebarFooter rail={false} className="w-full" />
              </div>
            </div>
          </SheetContent>
        </Sheet>

        <div className="scroll-stable flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain max-md:pb-[calc(4.25rem+env(safe-area-inset-bottom))]">
          <header className="sticky top-0 z-30 flex shrink-0 flex-col gap-2 bg-background/95 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 md:h-16 md:flex-row md:items-center md:gap-3 md:px-6 md:pb-0 md:pt-0">
            <div className="flex h-12 items-center gap-2 md:h-auto md:flex-1">
              <Button
                type="button"
                variant="icon"
                size="icon"
                className="shrink-0"
                aria-label={isMobile ? "Open navigation" : "Toggle sidebar"}
                onClick={() =>
                  isMobile ? setMobileNavOpen(true) : setRail((r) => !r)
                }
              >
                <Menu className="size-4" />
              </Button>
              <motion.div
                initial={false}
                className={cn(
                  "flex-1 max-w-md",
                  isMobile && !mobileSearchOpen && !showSearch && "hidden",
                  isMobile && showSearch && !mobileSearchOpen && "flex justify-end md:justify-start",
                )}
              >
                {isMobile && showSearch && !mobileSearchOpen ? (
                  <Button
                    type="button"
                    variant="icon"
                    size="icon"
                    aria-label="Search services"
                    onClick={() => setMobileSearchOpen(true)}
                  >
                    <Search className="size-4" />
                  </Button>
                ) : (
                  <label
                    className={cn(
                      "flex h-10 flex-1 items-center gap-2 rounded-full bg-card px-4 text-muted-foreground shadow-rb-1 focus-within:ring-2 focus-within:ring-ring/60",
                      isMobile && !showSearch && "hidden md:flex",
                      !onSearchChange && "pointer-events-none opacity-60",
                    )}
                    htmlFor="admin-search"
                  >
                    <Search className="size-3.5 shrink-0" />
                    <input
                      id="admin-search"
                      placeholder={
                        active === "services"
                          ? "Filter services…"
                          : "Search admin…"
                      }
                      value={searchQuery}
                      onChange={(e) => onSearchChange?.(e.target.value)}
                      onBlur={() => {
                        if (isMobile && !searchQuery.trim()) {
                          setMobileSearchOpen(false);
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground outline-none md:text-sm"
                    />
                  </label>
                )}
              </motion.div>
              <div className="ml-auto flex items-center gap-1.5 sm:gap-2 md:ml-0">
                <InstallAppButton variant="compact" />
                {meta}
              </div>
            </div>
          </header>

          <motion.main
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease }}
            className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-3 pb-6 pt-1 sm:px-4 md:px-5 md:pb-8 md:pt-2"
          >
            {children}
          </motion.main>
        </div>

        <MobileBottomNav
          active={active}
          onOpenMenu={() => setMobileNavOpen(true)}
        />
      </div>
    </MotionConfig>
  );
}