"use client";

import { Button } from "@/components/ui/button";
import { Download, Share } from "lucide-react";
import * as React from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function usePwaInstall() {
  const [deferred, setDeferred] = React.useState<BeforeInstallPromptEvent | null>(
    null,
  );
  const [installed, setInstalled] = React.useState(false);
  const [iosHint, setIosHint] = React.useState(false);

  React.useEffect(() => {
    const onBip = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener("beforeinstallprompt", onBip);
    window.addEventListener("appinstalled", onInstalled);

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      // iOS Safari
      ("standalone" in navigator &&
        (navigator as Navigator & { standalone?: boolean }).standalone === true);
    setInstalled(standalone);

    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua);
    const safari = ios && !/CriOS|FxiOS/.test(ua);
    if (safari && !standalone) setIosHint(true);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = React.useCallback(async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    setDeferred(null);
  }, [deferred]);

  return { canInstall: Boolean(deferred), iosHint, installed, install };
}

type InstallAppButtonProps = {
  variant?: "sidebar" | "compact";
  className?: string;
};

export function InstallAppButton({
  variant = "sidebar",
  className,
}: InstallAppButtonProps) {
  const { canInstall, iosHint, installed, install } = usePwaInstall();

  if (installed) return null;

  if (iosHint) {
    return (
      <p
        className={
          variant === "sidebar"
            ? "mt-3 rounded-xl bg-white/10 px-3 py-2 text-[11px] leading-snug text-white/80"
            : "text-metadata text-muted-foreground"
        }
      >
        <Share className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
        Install: tap <strong className="font-medium">Share</strong>, then{" "}
        <strong className="font-medium">Add to Home Screen</strong>.
      </p>
    );
  }

  if (!canInstall) return null;

  if (variant === "compact") {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={className}
        onClick={() => void install()}
      >
        <Download className="size-3.5" aria-hidden />
        Install app
      </Button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void install()}
      className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-white/15 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
    >
      <Download className="size-3.5" aria-hidden />
      Install Obelisk app
    </button>
  );
}