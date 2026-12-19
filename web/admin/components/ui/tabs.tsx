"use client";

import * as React from "react";
import * as TabsPrimitive from "radix-ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useIsMobile } from "@/lib/use-mobile";
import { cn } from "@/lib/utils";

type TabsContextValue = {
  value?: string;
  onValueChange: (value: string) => void;
};

const TabsContext = React.createContext<TabsContextValue | null>(null);

const Tabs = ({
  value: controlledValue,
  defaultValue,
  onValueChange,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) => {
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
  const isControlled = controlledValue !== undefined;
  const value = isControlled ? controlledValue : uncontrolledValue;

  const handleValueChange = React.useCallback(
    (next: string) => {
      if (!isControlled) setUncontrolledValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  return (
    <TabsContext.Provider value={{ value, onValueChange: handleValueChange }}>
      <TabsPrimitive.Root
        value={value}
        onValueChange={handleValueChange}
        {...props}
      />
    </TabsContext.Provider>
  );
};

type TriggerMeta = {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
};

function extractTriggers(children: React.ReactNode): TriggerMeta[] {
  const items: TriggerMeta[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as {
      value?: string;
      disabled?: boolean;
      children?: React.ReactNode;
    };
    if (typeof props.value === "string") {
      items.push({
        value: props.value,
        label: props.children,
        disabled: props.disabled,
      });
    } else if (props.children) {
      items.push(...extractTriggers(props.children));
    }
  });
  return items;
}

const TabsList = ({
  className,
  children,
  variant = "pills",
  "aria-label": ariaLabel,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & {
  variant?: "pills" | "plain";
}) => {
  const isMobile = useIsMobile();
  const ctx = React.useContext(TabsContext);
  const triggers = React.useMemo(() => extractTriggers(children), [children]);

  if (isMobile && ctx && triggers.length > 0) {
    return (
      <Select value={ctx.value} onValueChange={ctx.onValueChange}>
        <SelectTrigger
          aria-label={ariaLabel ?? "Select section"}
          className="w-full rounded-2xl bg-card shadow-rb-2"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {triggers.map((t) => (
            <SelectItem key={t.value} value={t.value} disabled={t.disabled}>
              <span className="inline-flex items-center gap-2">{t.label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <TabsPrimitive.List
      aria-label={ariaLabel}
      className={cn(
        variant === "pills"
          ? "inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-card p-1.5 shadow-rb-2 sm:rounded-full"
          : "flex flex-col gap-1",
        className,
      )}
      {...props}
    >
      {children}
    </TabsPrimitive.List>
  );
};

const TabsTrigger = ({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger
    className={cn(
      "shrink-0 rounded-full px-4 py-1.5 text-[13px] font-normal transition-colors",
      "text-muted-foreground bg-transparent hover:text-foreground",
      "data-[state=active]:bg-ink data-[state=active]:text-ink-foreground",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className,
    )}
    {...props}
  />
);

const TabsContent = ({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) => (
  <TabsPrimitive.Content
    className={cn("mt-6 focus:outline-none", className)}
    {...props}
  />
);

export { Tabs, TabsList, TabsTrigger, TabsContent };
