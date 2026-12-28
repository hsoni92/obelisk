"use client";

import {
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastSurface,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import {
  dismiss,
  dismissAll,
  getToasts,
  getToastsServerSnapshot,
  remove,
  subscribe,
  type ToastRecord,
  type ToastVariant,
} from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Info,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";

const VARIANT_STYLE: Record<
  ToastVariant,
  { icon: LucideIcon; tile: string; bar: string; title: string }
> = {
  default: { icon: Info, tile: "bg-muted text-muted-foreground", bar: "bg-foreground/30", title: "text-foreground" },
  success: { icon: CheckCircle2, tile: "bg-success-tint text-success", bar: "bg-success", title: "text-foreground" },
  error: { icon: XCircle, tile: "bg-destructive-tint text-destructive", bar: "bg-destructive", title: "text-foreground" },
  info: { icon: Info, tile: "bg-link-tint text-link", bar: "bg-link", title: "text-foreground" },
  warning: { icon: AlertTriangle, tile: "bg-warning-tint text-warning", bar: "bg-warning", title: "text-foreground" },
};

const LONG_DESCRIPTION = 110;

function ToastBody({ t }: { t: ToastRecord }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const style = VARIANT_STYLE[t.variant];
  const Icon = style.icon;
  const isLong = (t.description?.length ?? 0) > LONG_DESCRIPTION;
  const copyable = t.variant === "error" || isLong;

  async function onCopy() {
    const text = t.description ? `${t.title}\n${t.description}` : t.title;
    try {
      await copyToClipboard(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* copy failed */
    }
  }

  return (
    <>
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg sm:size-8 sm:rounded-xl",
          style.tile,
        )}
      >
        <Icon className="size-3.5 sm:size-4" aria-hidden />
      </span>

      <div className="min-w-0 flex-1 pr-6">
        <div className="flex items-center gap-1.5">
          <ToastTitle className={cn("truncate leading-5", style.title)}>
            {t.title}
          </ToastTitle>
          {t.count > 1 ? (
            <span
              className="inline-flex h-4 shrink-0 items-center rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground tabular-nums"
              title={`Repeated ${t.count} times`}
            >
              ×{t.count}
            </span>
          ) : null}
        </div>
        {t.description ? (
          <ToastDescription
            className={cn(
              "mt-0.5 break-words leading-snug",
              t.variant === "error" && "font-mono text-[11.5px]",
              isLong && !expanded && "line-clamp-2",
              isLong && expanded && "max-h-36 overflow-y-auto",
            )}
          >
            {t.description}
          </ToastDescription>
        ) : null}

        {copyable || isLong ? (
          <div className="mt-1.5 flex items-center gap-1.5">
            {copyable ? (
              <button
                type="button"
                onClick={() => void onCopy()}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-muted px-2 text-[11px] font-medium text-foreground outline-none transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring"
              >
                {copied ? (
                  <Check className="size-3 text-success" aria-hidden />
                ) : (
                  <Copy className="size-3" aria-hidden />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
            ) : null}
            {isLong ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="inline-flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {expanded ? "Less" : "Details"}
                <ChevronDown
                  className={cn("size-3 transition-transform", expanded && "rotate-180")}
                  aria-hidden
                />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <ToastClose />

      <span
        key={t.updatedAt}
        aria-hidden
        className={cn(
          "absolute inset-x-0 bottom-0 h-0.5 origin-left group-hover:[animation-play-state:paused]",
          style.bar,
        )}
        style={{
          animation: `toast-progress ${t.duration}ms linear forwards`,
          opacity: 0.55,
        }}
      />
    </>
  );
}

export function Toaster() {
  const toasts = useSyncExternalStore(
    subscribe,
    getToasts,
    getToastsServerSnapshot,
  );
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const openToasts = toasts.filter((t) => t.open);
  const hiddenMobileCount = Math.max(0, openToasts.length - 1);
  const showClearAll = openToasts.length > 1;

  return (
    <ToastProvider duration={4000} label="Notifications" swipeDirection="right">
      {toasts.map((t, index) => {
        const hideOnMobile = !mobileExpanded && index > 0;
        return (
          <ToastSurface
            key={`${t.id}-${t.updatedAt}`}
            open={t.open}
            duration={t.duration}
            type={t.variant === "error" ? "foreground" : "background"}
            onOpenChange={(open) => {
              if (!open) {
                dismiss(t.id);
                window.setTimeout(() => remove(t.id), 260);
              }
            }}
            className={cn(
              "items-start ring-1 ring-border/70 shadow-lg [animation:toast-in_180ms_ease-out] data-[state=closed]:[animation:toast-out_180ms_ease-in_forwards]",
              hideOnMobile && "max-sm:hidden",
            )}
          >
            <ToastBody t={t} />
          </ToastSurface>
        );
      })}

      {/* Compact stack controls: mobile expand/collapse + universal Clear all */}
      {showClearAll ? (
        <div className="pointer-events-auto fixed bottom-[calc(0.5rem+env(safe-area-inset-bottom))] right-3 z-[101] flex items-center justify-end gap-1.5 max-md:bottom-[calc(4.0rem+env(safe-area-inset-bottom))] sm:bottom-auto sm:right-4 sm:hidden">
          {hiddenMobileCount > 0 ? (
            <button
              type="button"
              onClick={() => setMobileExpanded((v) => !v)}
              className="rounded-full bg-card/95 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-rb-1 ring-1 ring-border backdrop-blur-sm"
            >
              {mobileExpanded ? "Show less" : `+${hiddenMobileCount} more`}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setMobileExpanded(false);
              dismissAll();
            }}
            className="rounded-full bg-card/95 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-rb-1 ring-1 ring-border backdrop-blur-sm hover:text-foreground"
          >
            Clear all
          </button>
        </div>
      ) : null}

      <ToastViewport>
        {showClearAll ? (
          <div className="pointer-events-auto hidden justify-end sm:flex">
            <button
              type="button"
              onClick={() => dismissAll()}
              className="rounded-full bg-card/95 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-rb-1 ring-1 ring-border/70 backdrop-blur-sm transition-colors hover:text-foreground"
            >
              Clear all ({openToasts.length})
            </button>
          </div>
        ) : null}
      </ToastViewport>
    </ToastProvider>
  );
}
