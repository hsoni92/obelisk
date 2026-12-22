"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CAPABILITIES } from "@/lib/capabilities";

/** Which kinds of calls a key may make. Nothing selected means all of them. */
export function CapabilityPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="space-y-1.5">
      <ToggleGroup
        type="multiple"
        aria-label="Allowed capabilities"
        value={value}
        onValueChange={onChange}
        className="flex flex-wrap gap-1"
      >
        {CAPABILITIES.map((c) => (
          <ToggleGroupItem key={c.id} value={c.id} className="px-2.5 py-0.5 text-[11px]">
            {c.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="text-[11px] text-muted-foreground">
        {value.length === 0
          ? "No selection: this key can make every kind of call."
          : "Other kinds of calls are refused."}
      </p>
    </div>
  );
}
