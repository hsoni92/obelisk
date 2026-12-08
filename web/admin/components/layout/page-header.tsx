import type { ReactNode } from "react";
import type { NavId } from "@/lib/nav";
import { PAGE_TITLES } from "@/lib/nav";

type PageHeaderProps = {
  section: NavId;
  action?: ReactNode;
};

export function PageHeader({ section, action }: PageHeaderProps) {
  const { title, subtitle } = PAGE_TITLES[section];
  return (
    <div className="mb-4 flex flex-col gap-3 sm:mb-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {subtitle}
        </p>
      </div>
      {action ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
