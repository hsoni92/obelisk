"use client";

import { Box, Globe, Plus, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PortDraft = { hostPort: string; containerPort: string };

/** Inline diagram for the primary port plus editable rows for any additional exposed ports. */
export function PortMap({
  ports,
  onChange,
  containerPortFromImage,
}: {
  ports: PortDraft[];
  onChange: (next: PortDraft[]) => void;
  containerPortFromImage?: boolean;
}) {
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);
  const primary = ports[0] ?? { hostPort: "", containerPort: "" };

  const updateAt = (index: number, patch: Partial<PortDraft>) => {
    const next = ports.length > 0 ? [...ports] : [{ hostPort: "", containerPort: "" }];
    next[index] = { ...next[index]!, ...patch };
    onChange(next);
  };

  const addPort = () => onChange([...ports, { hostPort: "", containerPort: "" }]);

  const removeAt = (index: number) => {
    if (ports.length <= 1) return;
    onChange(ports.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-2.5 rounded-xl bg-muted/50 p-4">
      <div className="flex items-stretch gap-0">
        <Node icon={Globe} title="Outside" sub="Browser, other apps">
          <span className="text-xs text-muted-foreground">connects to</span>
        </Node>

        <Link />

        <Node icon={Server} title="This machine" sub="Host port (auto if blank)" highlight>
          <PortInput
            label="Host port"
            value={primary.hostPort}
            onChange={(v) => updateAt(0, { hostPort: digits(v) })}
          />
        </Node>

        <Link />

        <Node
          icon={Box}
          title="Container"
          sub={containerPortFromImage ? "From image EXPOSE" : "Primary app port"}
        >
          <PortInput
            label="Container port"
            value={primary.containerPort}
            onChange={(v) => updateAt(0, { containerPort: digits(v) })}
          />
        </Node>
      </div>
      <p className="text-center text-[11px] text-muted-foreground">
        Traffic to port <b className="font-mono text-foreground">{primary.hostPort || "auto"}</b> on this machine is
        forwarded to port <b className="font-mono text-foreground">{primary.containerPort || "—"}</b> inside the
        container.
      </p>

      {ports.length > 1 && (
        <div className="space-y-1.5 border-t border-border/60 pt-2.5">
          <p className="text-[11px] font-medium text-muted-foreground">Additional ports</p>
          {ports.slice(1).map((p, idx) => {
            const actualIndex = idx + 1;
            return (
              <div key={actualIndex} className="flex items-center justify-center gap-2 text-xs">
                <PortInput
                  label={`Host port ${actualIndex + 1}`}
                  value={p.hostPort}
                  onChange={(v) => updateAt(actualIndex, { hostPort: digits(v) })}
                />
                <span className="text-muted-foreground">→</span>
                <PortInput
                  label={`Container port ${actualIndex + 1}`}
                  value={p.containerPort}
                  onChange={(v) => updateAt(actualIndex, { containerPort: digits(v) })}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 px-2 text-muted-foreground hover:text-destructive"
                  onClick={() => removeAt(actualIndex)}
                  aria-label={`Remove port ${actualIndex + 1}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex justify-center pt-1">
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={addPort}>
          <Plus className="size-3.5" /> Add port
        </Button>
      </div>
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
