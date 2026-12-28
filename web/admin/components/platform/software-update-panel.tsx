"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import {
  rtkErrorMessage,
  useApplyUpdateMutation,
  useGetUpdateStatusQuery,
  useRecheckUpdateMutation,
} from "@/lib/api";
import { relativeTime } from "@/lib/overview-series";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import * as React from "react";

export function SoftwareUpdatePanel() {
  const [optimisticUpdating, setOptimisticUpdating] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState(false);

  const {
    data: update,
    refetch,
    isLoading,
  } = useGetUpdateStatusQuery(undefined, {
    pollingInterval: optimisticUpdating ? 4000 : 5 * 60 * 1000,
  });
  const [applyUpdate, { isLoading: starting }] = useApplyUpdateMutation();
  const [recheck, { isLoading: isFetching }] = useRecheckUpdateMutation();

  const phase = update?.apply?.phase;
  const applying =
    phase === "running" ||
    (optimisticUpdating && phase !== "failed" && phase !== "succeeded");
  const failed = phase === "failed" && !applying;

  async function check() {
    try {
      const res = await recheck().unwrap();
      toast.success(
        res.update_available
          ? `Update available: build-${res.latest_build}`
          : res.error || "You are up to date",
      );
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function install() {
    try {
      await applyUpdate().unwrap();
      setOptimisticUpdating(true);
      toast.success("Update started");
      void refetch();
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  function copyCommand(cmd: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(cmd).then(
      () => {
        setCopiedCmd(true);
        toast.success("Command copied");
        window.setTimeout(() => setCopiedCmd(false), 1800);
      },
      () => toast.error("Failed to copy command"),
    );
  }

  const targetBuild = update?.apply?.target_build ?? update?.latest_build;
  const buildsBehind =
    update?.installed_build && targetBuild && targetBuild > update.installed_build
      ? targetBuild - update.installed_build
      : 0;

  let iconClass = "bg-muted text-muted-foreground";
  let Icon = CheckCircle2;
  let headline = "Obelisk is up to date";
  let sub = update?.installed_build
    ? `Running build-${update.installed_build}, the latest published release.`
    : "This appliance is running the latest published release.";

  if (isLoading) {
    Icon = Loader2;
    headline = "Checking for updates…";
    sub = "Contacting the release channel.";
  } else if (applying) {
    iconClass = "bg-link-tint text-link";
    Icon = Loader2;
    headline = targetBuild
      ? `Updating to build-${targetBuild}…`
      : "Installing update…";
    sub = "The platform restarts briefly and reconnects automatically.";
  } else if (failed) {
    iconClass = "bg-destructive-tint text-destructive";
    Icon = TriangleAlert;
    headline = "Update failed";
    sub = "Nothing was lost. Retry below or run the command on the host.";
  } else if (update?.update_available) {
    iconClass = "bg-warning-tint text-warning";
    Icon = Download;
    headline = `Build ${update.latest_build} is available`;
    sub =
      buildsBehind > 0
        ? `${buildsBehind} ${buildsBehind === 1 ? "build" : "builds"} newer than your install. Restarts briefly; data is kept.`
        : "Restarts the platform briefly. Your services and data are kept.";
  } else if (update && !update.checkable) {
    Icon = TriangleAlert;
    headline = "Updates can't be checked";
    sub =
      update.error || "This install is not managed by releases (source build).";
  } else if (update?.error) {
    Icon = TriangleAlert;
    headline = "Couldn't reach the release server";
    sub = update.error;
  } else {
    iconClass = "bg-success-tint text-success";
  }

  const canInstall = Boolean(update?.update_available) || failed;

  return (
    <section aria-labelledby="software-update-heading" className="space-y-4">
      <div>
        <h2 id="software-update-heading" className="text-page-title">
          Software update
        </h2>
        <p className="mt-0.5 text-body text-muted-foreground">
          Keep this appliance on the latest Obelisk release.
        </p>
      </div>

      <Card className="divide-y divide-border/60 overflow-hidden p-0">
        {/* Main calm status row */}
        <div className="flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
          <div className="flex min-w-0 flex-1 items-start gap-3.5 sm:items-center sm:gap-4">
            <span
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-full",
                iconClass,
              )}
            >
              <Icon
                className={cn("size-4.5", (isLoading || applying) && "animate-spin")}
                aria-hidden
              />
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-medium leading-snug text-foreground">
                {headline}
              </p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{sub}</p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
            {canInstall || applying ? (
              <Button
                type="button"
                variant="ink"
                size="sm"
                disabled={starting || applying}
                onClick={() => void install()}
              >
                {starting || applying ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-3.5" aria-hidden />
                )}
                {applying
                  ? "Updating…"
                  : failed
                    ? "Retry"
                    : "Install update"}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFetching || applying}
              onClick={() => void check()}
            >
              <RefreshCw
                className={cn("size-3.5", isFetching && "animate-spin")}
                aria-hidden
              />
              Check
            </Button>
          </div>
        </div>

        {/* Hairline progress rail while updating */}
        {applying ? (
          <div className="h-0.5 w-full overflow-hidden bg-muted" aria-hidden>
            <div className="h-full w-1/3 animate-pulse rounded-full bg-link" />
          </div>
        ) : null}

        {/* Error log tail (only when failed) */}
        {failed && update?.apply?.log_tail ? (
          <div className="bg-muted/15 px-4 py-4 sm:px-6">
            <CodeBlock
              language="text"
              title="Update log"
              maxLines={10}
              code={update.apply.log_tail}
            />
          </div>
        ) : null}

        {/* Clean horizontal metadata footer */}
        {update ? (
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 bg-muted/20 px-4 py-3 text-[12px] sm:px-6">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
              <span className="text-muted-foreground">
                Installed{" "}
                <span className="ml-1 font-mono text-foreground tabular-nums">
                  {update.installed_build ? `build-${update.installed_build}` : "—"}
                </span>
              </span>
              <span className="text-muted-foreground">
                Channel{" "}
                <span className="ml-1 text-foreground">
                  {update.source === "dev" ? "Dev" : "Stable"}
                </span>
              </span>
              <span
                className="text-muted-foreground"
                title={new Date(update.checked_at).toLocaleString()}
              >
                Checked{" "}
                <span className="ml-1 text-foreground tabular-nums">
                  {relativeTime(update.checked_at)}
                </span>
              </span>
            </div>

            {update.command ? (
              <button
                type="button"
                onClick={() => copyCommand(update.command)}
                className="inline-flex max-w-full min-w-0 items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
                title="Copy manual update command"
              >
                <Terminal className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{update.command}</span>
                {copiedCmd ? (
                  <Check className="size-3 text-success" aria-hidden />
                ) : (
                  <Copy className="size-3 opacity-60" aria-hidden />
                )}
              </button>
            ) : null}
          </div>
        ) : null}
      </Card>
    </section>
  );
}
