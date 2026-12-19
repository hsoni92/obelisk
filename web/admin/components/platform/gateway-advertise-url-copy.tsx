"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";
import { Check, Copy } from "lucide-react";

export function GatewayAdvertiseUrlCopy({
  endpoint,
  tailnetEndpoint,
}: {
  endpoint: string | undefined;
  tailnetEndpoint?: string;
}) {
  if (!endpoint) {
    return (
      <p className="text-metadata text-muted-foreground">
        Set a public host or connect Tailscale to show an advertise URL.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-metadata font-medium text-foreground">
          Advertise URL
        </span>
        <span className="text-[11px] text-muted-foreground">
          {tailnetEndpoint
            ? "Paste on local peers · prefer tailnet"
            : "Paste on local peers to pair"}
        </span>
      </div>
      <div className="space-y-1.5">
        <UrlRow
          label={tailnetEndpoint ? "Public" : undefined}
          url={endpoint}
          primary
        />
        {tailnetEndpoint ? (
          <UrlRow label="Tailnet" url={tailnetEndpoint} />
        ) : null}
      </div>
    </div>
  );
}

function UrlRow({
  label,
  url,
  primary = false,
}: {
  label?: string;
  url: string;
  primary?: boolean;
}) {
  const [copied, setCopied] = React.useState(false);

  async function onCopy() {
    try {
      await copyToClipboard(url);
      setCopied(true);
      toast.success(label ? `${label} URL copied` : "Advertise URL copied");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  return (
    <div className="flex items-center gap-2">
      {label ? (
        <span className="w-14 shrink-0 text-[11px] font-medium text-muted-foreground">
          {label}
        </span>
      ) : null}
      <code
        title={url}
        className="min-w-0 flex-1 select-all truncate rounded-lg bg-muted/60 px-3 py-1.5 font-mono text-[12px] text-foreground"
      >
        {url}
      </code>
      <Button
        type="button"
        variant={primary ? "default" : "outline"}
        size="sm"
        className="shrink-0"
        onClick={() => void onCopy()}
      >
        {copied ? (
          <Check className="size-3.5" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}