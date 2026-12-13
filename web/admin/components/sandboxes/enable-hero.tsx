"use client";

import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Loader2,
  ShieldCheck,
  Terminal,
  Timer,
} from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  enabling: boolean;
  onEnable: () => void;
};

const FEATURES = [
  {
    icon: Terminal,
    title: "Agent-ready",
    body: "Run agent CLIs and untrusted code in throwaway containers.",
  },
  {
    icon: Timer,
    title: "Self-cleaning",
    body: "Every sandbox has a TTL and disappears when it expires.",
  },
  {
    icon: ShieldCheck,
    title: "Guard-railed",
    body: "Pool-wide and per-sandbox CPU, memory and concurrency caps.",
  },
];

// Isometric geometry: half-width A, half-height B (30° projection).
const A = 40;
const B = 23;

function IsoCube({
  cx,
  cy,
  h = 44,
  top,
  left,
  right,
}: {
  cx: number;
  cy: number;
  h?: number;
  top: string;
  left: string;
  right: string;
}) {
  return (
    <g strokeLinejoin="round" stroke="var(--card)" strokeWidth={1.5}>
      <path
        d={`M${cx - A} ${cy + B} L${cx} ${cy + 2 * B} L${cx} ${cy + 2 * B + h} L${cx - A} ${cy + B + h}Z`}
        fill={left}
      />
      <path
        d={`M${cx + A} ${cy + B} L${cx} ${cy + 2 * B} L${cx} ${cy + 2 * B + h} L${cx + A} ${cy + B + h}Z`}
        fill={right}
      />
      <path
        d={`M${cx} ${cy} L${cx + A} ${cy + B} L${cx} ${cy + 2 * B} L${cx - A} ${cy + B}Z`}
        fill={top}
      />
    </g>
  );
}

function Illustration() {
  const reduce = useReducedMotion();
  const float = (delay: number, dist = 8) =>
    reduce
      ? {}
      : {
          animate: { y: [0, -dist, 0] },
          transition: {
            duration: 3.6,
            delay,
            repeat: Infinity,
            ease: "easeInOut" as const,
          },
        };

  // Slab: a large flat isometric tile the sandboxes sit on.
  const SA = 150;
  const SB = 86;
  const sx = 210;
  const sy = 150;
  const sd = 16;
  const lines = [1, 2, 3].map((i) => i / 4);

  return (
    <svg
      viewBox="0 0 420 340"
      className="h-auto w-full max-w-[460px]"
      role="img"
      aria-label="Isometric illustration of isolated sandbox containers on a platform"
    >
      <defs>
        <linearGradient id="sbx-glow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#34d399" stopOpacity="0.35" />
          <stop offset="1" stopColor="#34d399" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* soft glow under the platform */}
      <ellipse
        cx={sx}
        cy={sy + SB + sd + 8}
        rx={SA * 0.9}
        ry={26}
        fill="url(#sbx-glow)"
      />

      {/* platform */}
      <g strokeLinejoin="round" stroke="var(--card)" strokeWidth={1.5}>
        <path
          d={`M${sx - SA} ${sy + SB} L${sx} ${sy + 2 * SB} L${sx} ${sy + 2 * SB + sd} L${sx - SA} ${sy + SB + sd}Z`}
          fill="var(--muted-foreground)"
          fillOpacity={0.35}
        />
        <path
          d={`M${sx + SA} ${sy + SB} L${sx} ${sy + 2 * SB} L${sx} ${sy + 2 * SB + sd} L${sx + SA} ${sy + SB + sd}Z`}
          fill="var(--muted-foreground)"
          fillOpacity={0.22}
        />
        <path
          d={`M${sx} ${sy} L${sx + SA} ${sy + SB} L${sx} ${sy + 2 * SB} L${sx - SA} ${sy + SB}Z`}
          fill="var(--muted)"
        />
      </g>
      {/* grid on platform */}
      <g stroke="var(--muted-foreground)" strokeOpacity={0.25} strokeWidth={1}>
        {lines.map((t) => (
          <g key={t}>
            <line
              x1={sx - SA * t}
              y1={sy + SB * t}
              x2={sx + SA - SA * t}
              y2={sy + SB + SB * t}
            />
            <line
              x1={sx + SA * t}
              y1={sy + SB * t}
              x2={sx - SA + SA * t}
              y2={sy + SB + SB * t}
            />
          </g>
        ))}
      </g>

      {/* connector lines from cubes to the platform centre */}
      <g
        stroke="#34d399"
        strokeOpacity={0.5}
        strokeDasharray="3 5"
        strokeWidth={1.5}
        fill="none"
      >
        <path
          d={`M${sx - 80} ${sy + 62} L${sx} ${sy + SB} L${sx + 80} ${sy + 62}`}
        />
        <path d={`M${sx} ${sy + SB} L${sx} ${sy + 30}`} />
      </g>

      {/* sandboxes */}
      <motion.g {...float(0)}>
        <IsoCube
          cx={sx - 80}
          cy={sy - 6}
          h={40}
          top="#6ee7b7"
          left="#10b981"
          right="#059669"
        />
      </motion.g>
      <motion.g {...float(0.6, 10)}>
        <IsoCube
          cx={sx + 80}
          cy={sy - 6}
          h={40}
          top="#a7f3d0"
          left="#34d399"
          right="#10b981"
        />
      </motion.g>
      <motion.g {...float(1.2, 12)}>
        <IsoCube
          cx={sx}
          cy={sy - 70}
          h={52}
          top="var(--primary)"
          left="var(--primary)"
          right="var(--primary)"
        />
        {/* shading overlays for the hero cube */}
        <g strokeLinejoin="round" stroke="var(--card)" strokeWidth={1.5}>
          <path
            d={`M${sx} ${sy - 70} L${sx + A} ${sy - 70 + B} L${sx} ${sy - 70 + 2 * B} L${sx - A} ${sy - 70 + B}Z`}
            fill="var(--card)"
            fillOpacity={0.35}
          />
          <path
            d={`M${sx - A} ${sy - 70 + B} L${sx} ${sy - 70 + 2 * B} L${sx} ${sy - 70 + 2 * B + 52} L${sx - A} ${sy - 70 + B + 52}Z`}
            fill="var(--card)"
            fillOpacity={0.12}
          />
        </g>
        {/* terminal prompt on the right face */}
        <g
          stroke="#34d399"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          transform={`translate(${sx + 8} ${sy - 70 + 2 * B + 6}) skewY(-30)`}
        >
          <path d="M4 8 L12 14 L4 20" />
          <path d="M16 21 H26" />
        </g>
      </motion.g>
    </svg>
  );
}

export function SandboxEnableHero({ enabling, onEnable }: Props) {
  return (
    <div>
      <div className="relative mx-auto max-w-5xl overflow-hidden rounded-2xl border bg-card shadow-sm">
        {/* ambient glow */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-emerald-400/15 blur-3xl"
        />
        <div className="relative grid items-center gap-8 p-8 md:grid-cols-[1.1fr_1fr] md:p-12">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="space-y-6"
          >
            <div className="space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                OpenSandbox · Off
              </span>
              <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
                Instant, isolated sandboxes.
              </h1>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground md:text-base">
                Spin up ephemeral containers on your own cluster in seconds. One
                click to turn it on, and you can turn it off any time.
              </p>
            </div>

            <ul className="space-y-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="text-sm">
                    <div className="font-medium">{title}</div>
                    <div className="text-muted-foreground">{body}</div>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-3">
              <Button
                size="lg"
                onClick={onEnable}
                disabled={enabling}
                className="gap-2"
              >
                {enabling ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Deploying OpenSandbox…
                  </>
                ) : (
                  <>
                    Enable OpenSandbox
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
              <p className="text-xs text-muted-foreground">
                {enabling
                  ? "Installing opensandbox-server on k3s. This usually takes under a minute."
                  : "Deploys opensandbox-server on k3s. Disable any time from this page."}
              </p>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, ease: "easeOut", delay: 0.1 }}
            className="flex justify-center"
          >
            <Illustration />
          </motion.div>
        </div>
      </div>
    </div>
  );
}
