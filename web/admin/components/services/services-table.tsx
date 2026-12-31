"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConnectionCredentialsPanel } from "@/components/services/connection-credentials";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { ServiceDetailsDialog } from "@/components/services/service-details-dialog";
import { ServiceBackupsDialog } from "@/components/services/service-backups-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { StateStatus } from "@/components/ui/status-dot";
import type { ServiceRow } from "@/lib/service-rows";
import { formatDuration, relativeTime } from "@/lib/overview-series";
import { formatBytes } from "@/lib/format-bytes";
import { cn } from "@/lib/utils";
import type { ServiceInstance } from "@/lib/api";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Box,
  Cuboid,
  Database,
  DatabaseBackup,
  HardDrive,
  Layers,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  Activity,
  ListOrdered,
  Globe,
  GitBranch,
  BookOpen,
  Brain,
  ScrollText,
  LockKeyhole,
  LockOpen,
  MoreHorizontal,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isManuallyLocked, isProjectLocked } from "@/lib/instance-lock";
import * as React from "react";

const TYPE_ICONS = {
  postgres: Database,
  mysql: Server,
  mongodb: Cuboid,
  redis: Layers,
  rustfs: HardDrive,
  qdrant: Box,
  searxng: Search,
  redpanda: Radio,
  unimeter: Activity,
  bunqueue: ListOrdered,
  browserless: Globe,
  lightpanda: Globe,
  forgejo: GitBranch,
  silverbullet: BookOpen,
  victorialogs: ScrollText,
  mempalace: Brain,
} as const;

const GRID =
  "grid grid-cols-[40px_minmax(150px,1fr)_80px_76px_92px_72px_96px_104px_minmax(120px,1fr)_76px] items-center gap-2";

const ROW_HEIGHT = 56;

/** Centers row/header checkboxes in the 40px selection column. */
const SELECT_CELL = "flex items-center justify-center self-stretch";

type ServicesTableProps = {
  /** First load in flight: render skeleton rows instead of the empty state. */
  loading?: boolean;
  rows: ServiceRow[];
  totalCount: number;
  busyKey: string | null;
  filtered?: boolean;
  selected: Set<string>;
  onSelectedChange: React.Dispatch<React.SetStateAction<Set<string>>>;
  selectionDisabled?: boolean;
  onConfigure: (inst: ServiceInstance) => void;
  onLock?: (inst: ServiceInstance) => void;
  onUnlock?: (inst: ServiceInstance) => void;
  onClearFilters?: () => void;
  inClusterNotes?: string;
};

const SKELETON_HEADERS = [
  "",
  "Service",
  "Type",
  "CPU",
  "Memory",
  "Uptime",
  "Last backup",
  "Status",
  "Endpoint",
  "",
];

/** Same grid + row height as the live table, so nothing jumps when data lands. */
export function ServicesTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <SkeletonRegion
      label="Loading services"
      className="flex min-h-0 flex-col overflow-clip rounded-2xl bg-card shadow-rb-2"
    >
        <div
          className={cn(GRID, "border-b border-border bg-muted px-3")}
          style={{ height: ROW_HEIGHT }}
          aria-hidden
        >
        {SKELETON_HEADERS.map((h, i) => (
          <div
            key={i}
            className={cn("min-w-0", i === 0 && SELECT_CELL, i === 1 && "pl-[42px]")}
          >
            {i === 0 ? (
              <Skeleton className="size-5 rounded-full" />
            ) : (
              <span className="text-eyebrow text-muted-foreground">{h}</span>
            )}
          </div>
        ))}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={cn(GRID, "border-b border-border px-3")}
          style={{ height: ROW_HEIGHT }}
          aria-hidden
        >
          <div className={SELECT_CELL}>
            <Skeleton className="size-5 rounded-full" />
          </div>
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-24" />
          </div>
          <Skeleton className="h-4 w-14" />
          <UsageSkeleton />
          <UsageSkeleton />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-4 w-40 max-w-full" />
          <div className="flex justify-end">
            <Skeleton className="size-8 rounded-full" />
          </div>
        </div>
      ))}
      <div className="border-t border-border bg-muted px-4 py-3.5" aria-hidden>
        <Skeleton className="h-3 w-20" />
      </div>
    </SkeletonRegion>
  );
}

export function ServicesTable({
  loading = false,
  rows,
  totalCount,
  busyKey,
  filtered = false,
  selected,
  onSelectedChange,
  selectionDisabled = false,
  onConfigure,
  onLock,
  onUnlock,
  onClearFilters,
  inClusterNotes,
}: ServicesTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "name", desc: false },
  ]);

  React.useEffect(() => {
    const visible = new Set(rows.map((r) => r.rowKey));
    onSelectedChange((prev) => {
      const next = new Set([...prev].filter((k) => visible.has(k)));
      if (next.size === prev.size) {
        let same = true;
        for (const k of next) {
          if (!prev.has(k)) {
            same = false;
            break;
          }
        }
        if (same) return prev;
      }
      return next;
    });
  }, [rows, onSelectedChange]);

  const [detailsKey, setDetailsKey] = React.useState<string | null>(null);
  const [backupsKey, setBackupsKey] = React.useState<string | null>(null);
  const callbacksRef = React.useRef({
    onConfigure,
    onLock,
    onUnlock,
  });
  callbacksRef.current = { onConfigure, onLock, onUnlock };
  const detailsRow = rows.find((r) => r.rowKey === detailsKey) ?? null;
  const backupsRow = rows.find((r) => r.rowKey === backupsKey) ?? null;

  const selectionLocked = selectionDisabled || busyKey !== null;

  const columns = React.useMemo<ColumnDef<ServiceRow>[]>(
    () => [
      {
        id: "select",
        header: () => null,
        enableSorting: false,
        cell: ({ row }) => (
          <Checkbox
            checked={selected.has(row.original.rowKey)}
            disabled={selectionLocked}
            onCheckedChange={(v) => {
              const key = row.original.rowKey;
              onSelectedChange((prev) => {
                const next = new Set(prev);
                if (v === true) next.add(key);
                else next.delete(key);
                return next;
              });
            }}
            aria-label={`Select ${row.original.instance.display_name || row.original.instance.id}`}
            onClick={(e) => e.stopPropagation()}
          />
        ),
      },
      {
        id: "name",
        accessorFn: (r) =>
          (r.instance.display_name || r.instance.id).toLowerCase(),
        header: "Service",
        cell: ({ row }) => {
          const inst = row.original.instance;
          const Icon =
            TYPE_ICONS[inst.type as keyof typeof TYPE_ICONS] ?? Database;
          const label = inst.display_name || inst.id;
          const federated = inst.origin === "federated";
          const protectedRow =
            !federated && (isProjectLocked(inst) || isManuallyLocked(inst));
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-broadcast-tint text-foreground">
                <Icon className="size-4" aria-hidden />
              </div>
              <button
                type="button"
                onClick={() => setDetailsKey(row.original.rowKey)}
                title="View details"
                className="min-w-0 rounded-md text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="block truncate text-sm font-medium capitalize">
                    {label}
                  </span>
                  {federated ? (
                    <Badge variant="info" className="shrink-0 text-[10px] px-1.5 py-0">
                      remote
                    </Badge>
                  ) : null}
                  {protectedRow ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex shrink-0 text-muted-foreground">
                          <LockKeyhole className="size-3.5" aria-hidden />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isProjectLocked(inst)
                          ? "In use by a project — remove from projects to terminate"
                          : "Locked — unlock before terminate"}
                      </TooltipContent>
                    </Tooltip>
                  ) : null}
                </span>
                {inst.display_name || federated ? (
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {federated
                      ? `${inst.peer_name?.trim() || inst.peer_id || "peer"} · ${inst.id}`
                      : inst.id}
                  </span>
                ) : null}
              </button>
            </div>
          );
        },
      },
      {
        id: "type",
        accessorFn: (r) => r.instance.type,
        header: "Type",
        cell: ({ getValue }) => (
          <span className="text-[13px] capitalize text-muted-foreground">
            {String(getValue())}
          </span>
        ),
      },
      {
        id: "cpu",
        accessorFn: (r) => usageSortValue(r, "cpu"),
        header: "CPU",
        sortUndefined: "last",
        cell: ({ row }) => <UsageCell row={row.original} kind="cpu" />,
      },
      {
        id: "memory",
        accessorFn: (r) => usageSortValue(r, "memory"),
        header: "Memory",
        sortUndefined: "last",
        cell: ({ row }) => <UsageCell row={row.original} kind="memory" />,
      },
      {
        id: "uptime",
        accessorFn: (r) => {
          const since = r.vitals?.running_since;
          if (!since || r.state !== "running") return -1;
          return new Date(since).getTime();
        },
        header: "Uptime",
        sortUndefined: "last",
        cell: ({ row }) => <UptimeCell row={row.original} />,
      },
      {
        id: "backup",
        accessorFn: (r) =>
          r.instance.deployment?.backup?.supported
            ? r.instance.deployment.backup.enabled
              ? r.lastBackupAt
                ? new Date(r.lastBackupAt).getTime()
                : 0
              : -1
            : -2,
        header: "Last backup",
        cell: ({ row }) => {
          const b = row.original.instance.deployment?.backup;
          const at = row.original.lastBackupAt;
          if (!b?.supported) {
            return (
              <span className="text-metadata text-muted-foreground">N/A</span>
            );
          }
          if (!b.enabled) {
            return (
              <span className="text-[13px] text-muted-foreground">Off</span>
            );
          }
          if (!at) {
            return (
              <span className="text-[13px] text-muted-foreground">Never</span>
            );
          }
          return (
            <span className="text-[13px]" title={new Date(at).toLocaleString()}>
              {relativeTime(at)}
            </span>
          );
        },
      },
      {
        id: "state",
        accessorFn: (r) => r.state,
        header: "Status",
        cell: ({ row }) => (
          <StateStatus
            state={row.original.state}
            title={row.original.statusHint}
          />
        ),
      },
      {
        id: "endpoint",
        header: "Remote connection",
        enableSorting: false,
        cell: ({ row }) => (
          <ConnectionCredentialsPanel
            connection={row.original.connection}
            enabled={row.original.instance.enabled}
            compact
          />
        ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        cell: ({ row }) => {
          const inst = row.original.instance;
          const label = inst.display_name || inst.id;
          const busy = busyKey === row.original.rowKey;
          const backupCapable = inst.deployment?.backup?.supported;
          const federated = inst.origin === "federated";
          const manualLocked = isManuallyLocked(inst);
          const canLock =
            !federated && !manualLocked && onLock !== undefined;
          const canUnlock =
            !federated && manualLocked && onUnlock !== undefined;
          return (
            <div className="flex justify-end gap-1">
              {backupCapable ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="icon"
                      size="icon"
                      className="size-8 shrink-0 bg-card ring-1 ring-border shadow-none hover:bg-muted"
                      disabled={busy}
                      aria-label={`Backup history for ${label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setBackupsKey(row.original.rowKey);
                      }}
                    >
                      <DatabaseBackup className="size-4" aria-hidden />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Backup history & lineage</TooltipContent>
                </Tooltip>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="icon"
                    size="icon"
                    className="size-8 shrink-0 bg-card ring-1 ring-border shadow-none hover:bg-muted"
                    disabled={busy}
                    aria-label={`Actions for ${label}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    onSelect={() => callbacksRef.current.onConfigure(inst)}
                  >
                    <SlidersHorizontal className="size-3.5" aria-hidden />
                    Configure
                  </DropdownMenuItem>
                  {canLock ? (
                    <DropdownMenuItem onSelect={() => callbacksRef.current.onLock?.(inst)}>
                      <LockKeyhole className="size-3.5" aria-hidden />
                      Lock against terminate
                    </DropdownMenuItem>
                  ) : null}
                  {canUnlock ? (
                    <DropdownMenuItem onSelect={() => callbacksRef.current.onUnlock?.(inst)}>
                      <LockOpen className="size-3.5" aria-hidden />
                      Unlock
                    </DropdownMenuItem>
                  ) : null}
                  {backupCapable ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => setBackupsKey(row.original.rowKey)}
                      >
                        <DatabaseBackup className="size-3.5" aria-hidden />
                        Backup history
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [
      busyKey,
      onSelectedChange,
      selected,
      selectionLocked,
    ],
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (row) => row.rowKey,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const { rows: tableRows } = table.getRowModel();
  const visibleKeys = tableRows.map((r) => r.id);
  const allVisibleSelected =
    visibleKeys.length > 0 && visibleKeys.every((k) => selected.has(k));
  const someVisibleSelected = visibleKeys.some((k) => selected.has(k));

  const parentRef = React.useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  if (loading) return <ServicesTableSkeleton />;

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-12 text-center shadow-rb-2">
        <p className="text-section-title">No services</p>
        <p className="mt-1 text-body text-muted-foreground">
          {totalCount === 0
            ? "Add an instance above to get started."
            : "No rows match your filters."}
        </p>
        {filtered && totalCount > 0 && onClearFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={onClearFilters}
          >
            Clear filters
          </Button>
        )}
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex min-h-0 flex-col overflow-clip rounded-2xl bg-card shadow-rb-2">
      <ServiceDetailsDialog
        row={detailsRow}
        onOpenChange={(o) => !o && setDetailsKey(null)}
        onConfigure={onConfigure}
        onOpenBackups={(key) => setBackupsKey(key)}
        inClusterNotes={inClusterNotes}
      />
      <ServiceBackupsDialog
        row={backupsRow}
        onOpenChange={(o) => !o && setBackupsKey(null)}
      />
      <ServicesMobileList
        className="md:hidden"
        rows={tableRows.map((r) => r.original)}
        selected={selected}
        selectionLocked={selectionLocked}
        onSelectedChange={onSelectedChange}
        busyKey={busyKey}
        onConfigure={onConfigure}
        onLock={onLock}
        onUnlock={onUnlock}
        onOpenDetails={setDetailsKey}
        onOpenBackups={setBackupsKey}
      />
      <div
        ref={parentRef}
        className="hidden max-h-[min(640px,calc(100dvh-16rem))] overflow-auto md:block"
        role="region"
        aria-label="Services table"
      >
        <div
          className={cn(
            GRID,
            "sticky top-0 z-10 border-b border-border bg-muted px-3",
          )}
          style={{ height: ROW_HEIGHT }}
          role="row"
        >
          <div role="columnheader" className={SELECT_CELL}>
            <Checkbox
              checked={
                allVisibleSelected
                  ? true
                  : someVisibleSelected
                    ? "indeterminate"
                    : false
              }
              disabled={selectionLocked || visibleKeys.length === 0}
              onCheckedChange={(v) => {
                if (v === true) {
                  onSelectedChange(new Set(visibleKeys));
                } else {
                  onSelectedChange((prev) => {
                    const next = new Set(prev);
                    for (const k of visibleKeys) next.delete(k);
                    return next;
                  });
                }
              }}
              aria-label="Select all visible services"
            />
          </div>
          {table.getHeaderGroups().map((hg) =>
            hg.headers
              .filter((header) => header.column.id !== "select")
              .map((header) => (
              <div
                key={header.id}
                role="columnheader"
                className={cn(
                  "min-w-0",
                  header.column.id === "name" && "pl-[42px]",
                  header.column.id === "actions" && "text-right",
                )}
              >
                {header.isPlaceholder ? null : header.column.getCanSort() ? (
                  <button
                    type="button"
                    className={cn(
                      "text-eyebrow text-muted-foreground hover:text-foreground",
                      header.column.getIsSorted() && "text-foreground",
                    )}
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                    {{
                      asc: " ↑",
                      desc: " ↓",
                    }[header.column.getIsSorted() as string] ?? null}
                  </button>
                ) : (
                  <span className="text-eyebrow text-muted-foreground">
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                  </span>
                )}
              </div>
            )),
          )}
        </div>

        <div
          className="relative w-full"
          style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const row = tableRows[virtualRow.index];
            if (!row) return null;
            return (
              <div
                key={row.id}
                data-index={virtualRow.index}
                ref={rowVirtualizer.measureElement}
                className={cn(
                  GRID,
                  "absolute left-0 w-full overflow-hidden border-b border-border px-3 hover:bg-muted/40",
                )}
                style={{
                  height: ROW_HEIGHT,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                role="row"
              >
                {row.getVisibleCells().map((cell) => (
                  <div
                    key={cell.id}
                    role="cell"
                    className={cn(
                      "min-w-0",
                      cell.column.id === "select" && SELECT_CELL,
                      cell.column.id === "endpoint" && "overflow-hidden",
                    )}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 items-center border-t border-border bg-muted px-4 py-3.5 text-metadata text-muted-foreground">
        {tableRows.length === totalCount
          ? `${totalCount} instance${totalCount === 1 ? "" : "s"}`
          : `${tableRows.length} of ${totalCount} instances`}
      </div>
    </div>
    </TooltipProvider>
  );
}

type UsageKind = "cpu" | "memory";

function usageMeter(row: ServiceRow, kind: UsageKind) {
  const m = row.vitals?.[kind];
  if (!row.vitals || !m || !m.known || m.not_running) return null;
  return m;
}

function usageSortValue(row: ServiceRow, kind: UsageKind): number | undefined {
  const m = usageMeter(row, kind);
  if (!m) return undefined;
  return kind === "memory" ? (m.used_bytes ?? m.percent) : m.percent;
}

function toneClass(pct: number) {
  return pct >= 85 ? "bg-destructive" : pct >= 65 ? "bg-warning" : "bg-feature";
}

/** One compact value with a hairline meter beneath it; "—" when not sampled. */
function UsageCell({ row, kind }: { row: ServiceRow; kind: UsageKind }) {
  const m = usageMeter(row, kind);
  if (!m) {
    return (
      <span
        className="text-[13px] text-muted-foreground"
        title={row.state === "running" ? "No sample yet" : "Not running"}
      >
        —
      </span>
    );
  }
  const pct = Math.min(100, Math.max(0, m.percent));
  const text =
    kind === "memory"
      ? formatBytes(m.used_bytes ?? 0)
      : m.percent > 0 && m.percent < 1
        ? "<1%"
        : `${m.percent < 10 ? m.percent.toFixed(1) : Math.round(m.percent)}%`;
  const title =
    kind === "memory" && m.total_bytes
      ? `${formatBytes(m.used_bytes ?? 0)} of ${formatBytes(m.total_bytes)} machine memory (${pct.toFixed(1)}%)`
      : `${pct.toFixed(1)}% of machine ${kind === "cpu" ? "CPU" : "memory"}`;
  return (
    <div className="w-full pr-2" title={title}>
      <span className="text-[13px] tabular-nums">{text}</span>
      <div
        className="mt-1 h-[3px] overflow-hidden rounded-full bg-muted"
        aria-hidden
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500",
            toneClass(pct),
          )}
          style={{ width: `${Math.max(pct, 3)}%` }}
        />
      </div>
    </div>
  );
}

function UsageSkeleton() {
  return (
    <div className="pr-2">
      <Skeleton className="h-3.5 w-10" />
      <Skeleton className="mt-1.5 h-[3px] w-full" />
    </div>
  );
}

type ServicesMobileListProps = {
  className?: string;
  rows: ServiceRow[];
  selected: Set<string>;
  selectionLocked: boolean;
  onSelectedChange: React.Dispatch<React.SetStateAction<Set<string>>>;
  busyKey: string | null;
  onConfigure: (inst: ServiceInstance) => void;
  onLock?: (inst: ServiceInstance) => void;
  onUnlock?: (inst: ServiceInstance) => void;
  onOpenDetails: (key: string) => void;
  onOpenBackups: (key: string) => void;
};

function ServicesMobileList({
  className,
  rows,
  selected,
  selectionLocked,
  onSelectedChange,
  busyKey,
  onConfigure,
  onLock,
  onUnlock,
  onOpenDetails,
  onOpenBackups,
}: ServicesMobileListProps) {
  return (
    <ul className={cn("divide-y divide-border", className)}>
      {rows.map((row) => {
        const inst = row.instance;
        const label = inst.display_name || inst.id;
        const Icon = TYPE_ICONS[inst.type as keyof typeof TYPE_ICONS] ?? Database;
        const busy = busyKey === row.rowKey;
        const backupCapable = inst.deployment?.backup?.supported;
        const federated = inst.origin === "federated";
        const manualLocked = isManuallyLocked(inst);
        const canLock = !federated && !manualLocked && onLock !== undefined;
        const canUnlock = !federated && manualLocked && onUnlock !== undefined;
        const cpu = usageMeter(row, "cpu");
        const mem = usageMeter(row, "memory");
        return (
          <li key={row.rowKey} className="px-3 py-3">
            <div className="flex items-center gap-2.5">
              <Checkbox
                checked={selected.has(row.rowKey)}
                disabled={selectionLocked}
                onCheckedChange={(v) => {
                  const key = row.rowKey;
                  onSelectedChange((prev) => {
                    const next = new Set(prev);
                    if (v === true) next.add(key);
                    else next.delete(key);
                    return next;
                  });
                }}
                aria-label={`Select ${label}`}
              />
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                onClick={() => onOpenDetails(row.rowKey)}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-broadcast-tint">
                  <Icon className="size-4" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium capitalize">
                      {label}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {inst.type}
                    {federated && inst.peer_id
                      ? ` · ${inst.peer_name?.trim() || inst.peer_id}`
                      : ""}
                  </p>
                </div>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="icon"
                    size="icon"
                    className="size-8 shrink-0"
                    disabled={busy}
                    aria-label={`Actions for ${label}`}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem onSelect={() => onConfigure(inst)}>
                    <SlidersHorizontal className="size-4" aria-hidden />
                    Configure
                  </DropdownMenuItem>
                  {backupCapable ? (
                    <DropdownMenuItem onSelect={() => onOpenBackups(row.rowKey)}>
                      <DatabaseBackup className="size-4" aria-hidden />
                      Backups
                    </DropdownMenuItem>
                  ) : null}
                  {(canLock || canUnlock) && <DropdownMenuSeparator />}
                  {canLock ? (
                    <DropdownMenuItem onSelect={() => onLock!(inst)}>
                      <LockKeyhole className="size-4" aria-hidden />
                      Lock
                    </DropdownMenuItem>
                  ) : null}
                  {canUnlock ? (
                    <DropdownMenuItem onSelect={() => onUnlock!(inst)}>
                      <LockOpen className="size-4" aria-hidden />
                      Unlock
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <button
              type="button"
              className="mt-2.5 grid w-full grid-cols-3 items-center gap-2 rounded-xl bg-muted/40 px-3 py-2 text-left text-[12px]"
              onClick={() => onOpenDetails(row.rowKey)}
            >
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Status
                </div>
                <div className="mt-0.5 truncate">
                  <StateStatus state={row.state} title={row.statusHint} />
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  CPU
                </div>
                <div className="mt-0.5 tabular-nums">
                  {cpu
                    ? `${cpu.percent < 10 ? cpu.percent.toFixed(1) : Math.round(cpu.percent)}%`
                    : "—"}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Memory
                </div>
                <div className="mt-0.5 tabular-nums">
                  {mem ? formatBytes(mem.used_bytes ?? 0) : "—"}
                </div>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function UptimeCell({ row }: { row: ServiceRow }) {
  const v = row.vitals;
  const since = v?.running_since;
  if (row.state !== "running" || !since) {
    return <span className="text-[13px] text-muted-foreground">—</span>;
  }
  const label = formatDuration(since);
  if (label === "—") {
    return <span className="text-[13px] text-muted-foreground">—</span>;
  }
  const restarts = v?.restart_count ?? 0;
  const title = [
    `Up since ${new Date(since).toLocaleString()}`,
  ]
    .concat(restarts > 0 ? [`${restarts} restart(s)`] : [])
    .join(" · ");
  return (
    <span className="text-[13px] tabular-nums" title={title}>
      {label}
      {restarts > 0 ? (
        <span className="ml-1 text-muted-foreground">({restarts}↺)</span>
      ) : null}
    </span>
  );
}
