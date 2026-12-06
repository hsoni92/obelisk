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
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-display max-sm:text-[1.75rem] max-sm:leading-8">{title}</h1>
        <p className="mt-1 text-base font-normal leading-snug tracking-tight text-muted-foreground sm:text-lg sm:leading-6">
          {subtitle}
        </p>
      </div>
      {action ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
