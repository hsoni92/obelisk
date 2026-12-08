"use client";

import { CodeBlock } from "@/components/ui/code-block";
import type { ConnectionAudience } from "@/lib/types";
import { resolveConnection, type InstanceConnection } from "@/lib/service-rows";
import { cn } from "@/lib/utils";
import { useState } from "react";

function AudienceToggle({
  audience,
  onChange,
  inClusterAvailable,
}: {
  audience: ConnectionAudience;
  onChange: (a: ConnectionAudience) => void;
  inClusterAvailable: boolean;
}) {
  if (!inClusterAvailable) return null;
  const opts: { id: ConnectionAudience; label: string; hint: string }[] = [
    { id: "edge", label: "Remote", hint: "your laptop / IDE" },
    { id: "in_cluster", label: "In-cluster", hint: "pods on k8s" },
  ];
  return (
    <div
      role="tablist"
      aria-label="MCP reachability"
      className="grid grid-cols-2 gap-1 rounded-full bg-card p-1 shadow-rb-1"
    >
      {opts.map((o) => {
        const on = audience === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.id)}
            className={cn(
              "flex items-baseline justify-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              on
                ? "bg-ink font-medium text-ink-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
            <span className={cn("text-[11px]", on ? "opacity-70" : "opacity-60")}>
              {o.hint}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Copy-ready HTTP MCP blocks for MemPalace (and similar streamable HTTP services). */
export function McpClientConfigPanel({
  connection,
  enabled,
  running,
}: {
  connection?: InstanceConnection;
  enabled?: boolean;
  running?: boolean;
}) {
  const [audience, setAudience] = useState<ConnectionAudience>("edge");
  const inClusterAvailable = !!connection?.in_cluster?.host;
  const activeAudience = inClusterAvailable ? audience : "edge";
  const view = resolveConnection(connection, activeAudience);

  if (!enabled) {
    return (
      <p className="text-metadata text-muted-foreground">
        Enable this instance to generate MCP connection snippets.
      </p>
    );
  }

  const servers = view?.mcp_servers_config?.trim();
  const claude = view?.mcp_claude_code?.trim();
  const endpoint = view?.mempalace_mcp_http?.trim();

  if (!servers && !claude && !endpoint) {
    return (
      <p className="text-metadata text-muted-foreground">
        Waiting for MCP endpoint details…
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <AudienceToggle
        audience={activeAudience}
        onChange={setAudience}
        inClusterAvailable={inClusterAvailable}
      />
      {!running ? (
        <p className="text-metadata text-amber-800 dark:text-amber-200">
          Instance is not running yet — URLs are from desired config; start the
          pod before connecting clients.
        </p>
      ) : null}
      {endpoint ? (
        <CodeBlock
          inline
          language="url"
          code={endpoint}
          copyLabel="Copy MCP URL"
        />
      ) : null}
      {servers ? (
        <CodeBlock
          language="json"
          title="MCP servers (Cursor, Cline, Windsurf, …)"
          code={servers}
          copyLabel="Copy mcpServers JSON"
          maxLines={16}
        />
      ) : null}
      {claude ? (
        <CodeBlock
          language="bash"
          title="Claude Code"
          code={claude}
          copyLabel="Copy claude mcp add"
          maxLines={4}
        />
      ) : null}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Paste the JSON into your editor&apos;s MCP settings, or run the Claude
        Code command in a terminal. Other agents that support Streamable HTTP
        MCP use the same URL and{" "}
        <span className="font-mono">Authorization: Bearer …</span> header.
      </p>
    </div>
  );
}