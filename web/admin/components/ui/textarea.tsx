import * as React from "react";
import { cn } from "@/lib/utils";

/** Multi-line twin of <Input>: same fill, focus ring and type size; never resizable. */
const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "field !h-auto w-full resize-none !rounded-2xl !py-2.5 leading-5 placeholder:text-muted-foreground disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Textarea };
