"use client";

import { Box, Globe, Server } from "lucide-react";

/** Inline diagram: outside → host port → container port, with the inputs sitting on the nodes. */
export function PortMap({
  hostPort,
  containerPort,
  onHostPort,
  onContainerPort,
  containerPortFromImage,
}: {
  hostPort: string;
  containerPort: string;
  onHostPort: (v: string) => void;
  onContainerPort: (v: string) => void;
  containerPortFromImage?: boolean;
}) {
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);
  return (
    <div className="space-y-2.5 rounded-xl bg-muted/50 p-4">
      <div className="flex items-stretch gap-0">
        <Node icon={Globe} title="Outside" sub="Browser, other apps">
          <span className="text-xs text-muted-foreground">connects to</span>
        </Node>

        <Link />

        <Node icon={Server} title="This machine" sub="Host port" highlight>
          <PortInput label="Host port" value={hostPort} onChange={(v) => onHostPort(digits(v))} />
        </Node>

        <Link />

        <Node
          icon={Box}
          title="Container"
          sub={containerPortFromImage ? "From image EXPOSE" : "App listens on"}
        >
          <PortInput label="Container port" value={containerPort} onChange={(v) => onContainerPort(digits(v))} />
        </Node>
      </div>
      <p className="text-center text-[11px] text-muted-foreground">
        Traffic to port <b className="font-mono text-foreground">{hostPort || "—"}</b> on this machine is forwarded
        to port <b className="font-mono text-foreground">{containerPort || "—"}</b> inside the container.
      </p>
    </div>
  );
}

function Node({
  icon: Icon,
  title,
  sub,
  highlight,
  children,
}: {
  icon: typeof Globe;
  title: string;
  sub: string;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-xl bg-card p-3 text-center ring-1 ${
        highlight ? "ring-foreground/30" : "ring-border"
      }`}
    >
      <Icon className="size-4 text-muted-foreground" />
      <div className="leading-tight">
        <p className="text-xs font-medium">{title}</p>
        <p className="text-[10px] text-muted-foreground">{sub}</p>
      </div>
      <div className="flex min-h-8 items-center">{children}</div>
    </div>
  );
}

function PortInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center rounded-lg bg-muted px-2 font-mono text-sm focus-within:ring-2 focus-within:ring-ring">
      <span className="text-muted-foreground">:</span>
      <input
        aria-label={label}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-16 bg-transparent text-center outline-none"
      />
    </div>
  );
}

/** Dashed connector with a travelling dot to suggest direction. */
function Link() {
  return (
    <div className="relative flex w-8 shrink-0 items-center self-center" aria-hidden>
      <div className="h-px w-full border-t border-dashed border-muted-foreground/50" />
      <span className="absolute right-0 size-0 border-y-[4px] border-l-[6px] border-y-transparent border-l-muted-foreground/60" />
    </div>
  );
}
