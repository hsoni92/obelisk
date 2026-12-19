"use client";

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

type ObeliskMarkProps = {
  className?: string;
  alt?: string;
};

/**
 * Neutral, theme-adaptive Obelisk mark. Uses `currentColor` with layered facet
 * opacities so it stays balanced on light, dark, and custom accent themes.
 */
export function ObeliskMark({ className, alt = "Obelisk" }: ObeliskMarkProps) {
  const decorative = !alt;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 248 270"
      width={248}
      height={270}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : alt}
      aria-hidden={decorative || undefined}
      className={cn(
        "size-8 shrink-0 text-foreground select-none",
        className,
      )}
    >
      {/* Left tower */}
      <path d="M31 128 L67 106 L67 227 L31 207 Z" fill="currentColor" fillOpacity="0.45" />
      <path d="M67 106 L78 113 L68 227 L67 227 Z" fill="currentColor" fillOpacity="0.72" />

      {/* Central obelisk */}
      <path d="M124.5 11.5 L93 48 L81 184 L125 158 Z" fill="currentColor" fillOpacity="0.52" />
      <path d="M124.5 11.5 L156.5 48 L168 184 L125 158 Z" fill="currentColor" fillOpacity="0.92" />
      {/* Wrap-around L/chevron highlight on central obelisk */}
      <path d="M124.5 11.5 L156.5 48 L158.5 74 L137 54 L137 127 L125 135 L125 11.5 Z" fill="currentColor" fillOpacity="1" />
      <path d="M125 120 L125 135 L84.5 159.5 L86 144 Z" fill="currentColor" fillOpacity="0.95" />

      {/* Right tower: top block */}
      <path d="M169.5 89 L182 81 L182 108 L171.5 112.5 Z" fill="currentColor" fillOpacity="0.42" />
      <path d="M182 81 L218 103 L218 128 L182 108 Z" fill="currentColor" fillOpacity="0.95" />

      {/* Right tower: middle block */}
      <path d="M172.5 121 L182 116 L182 140 L174 143 Z" fill="currentColor" fillOpacity="0.42" />
      <path d="M182 116 L218 136 L218 160.5 L182 140 Z" fill="currentColor" fillOpacity="0.8" />

      {/* Right tower: lower block with transparent cutout notch */}
      <path
        d="M175 152 L182 148 L218 169 L218 207 L182 226.5 L177 174 L182 171 L200 179 L200 173 L182 163 L175.5 164 Z"
        fill="currentColor"
        fillOpacity="0.58"
      />
      <path d="M175 152 L182 148 L182 163 L175.5 164 Z" fill="currentColor" fillOpacity="0.4" />
      <path d="M177 174 L182 171 L182 226.5 Z" fill="currentColor" fillOpacity="0.4" />

      {/* Front base */}
      <path d="M125 169 L80 195.5 L77 231 L125 257 Z" fill="currentColor" fillOpacity="0.42" />
      <path d="M125 169 L170 195.5 L173 231 L125 257 Z" fill="currentColor" fillOpacity="0.88" />
    </svg>
  );
}

export function ObeliskWordmark({
  compact = false,
  subtitle = "Admin console",
  indicatorClassName,
}: {
  compact?: boolean;
  subtitle?: string;
  indicatorClassName?: string;
}) {
  return (
    <div className="flex items-center overflow-clip">
      <ObeliskMark className="size-8" alt={compact ? "Obelisk" : ""} />
      <motion.div
        initial={false}
        animate={{
          opacity: compact ? 0 : 1,
          width: compact ? 0 : "auto",
          marginLeft: compact ? 0 : 10,
        }}
        transition={{
          opacity: { duration: 0.12, delay: compact ? 0 : 0.14 },
          width: { duration: 0.22, ease: [0.32, 0.72, 0, 1] },
          marginLeft: { duration: 0.22, ease: [0.32, 0.72, 0, 1] },
        }}
        aria-hidden={compact}
        className="whitespace-nowrap leading-tight"
      >
        <p className="text-base font-medium tracking-tight text-foreground">
          Obelisk
        </p>
        {subtitle && (
          <p className="text-eyebrow flex items-center gap-1.5 text-[10px] text-muted-foreground">
            {indicatorClassName ? (
              <span
                aria-hidden
                className={cn("size-1.5 shrink-0 rounded-full", indicatorClassName)}
              />
            ) : null}
            <span className="truncate">{subtitle}</span>
          </p>
        )}
      </motion.div>
    </div>
  );
}
