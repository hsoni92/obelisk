"use client";

import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { cn } from "@/lib/utils";
import { Check, Copy } from "lucide-react";
import * as React from "react";

export type CodeLanguage = "bash" | "json" | "env" | "url" | "text";

type Rule = [source: string, className: string];

const C = {
  comment: "text-muted-foreground italic",
  string: "text-emerald-700 dark:text-emerald-300",
  key: "text-sky-700 dark:text-sky-300",
  number: "text-amber-700 dark:text-amber-300",
  flag: "text-violet-700 dark:text-violet-300",
  variable: "text-rose-700 dark:text-rose-300",
  url: "text-sky-700 dark:text-sky-300",
  command: "font-semibold text-foreground",
  punct: "text-muted-foreground",
};

const STRING = `"(?:[^"\\\\]|\\\\.)*"|'[^']*'`;
const URL_RE = `https?://[^\\s"'\\\\]+`;

const RULES: Record<CodeLanguage, Rule[]> = {
  bash: [
    ["#.*$", C.comment],
    [STRING, C.string],
    [URL_RE, C.url],
    ["\\$\\{?\\w+\\}?", C.variable],
    ["(?<=\\s)--?[A-Za-z][\\w-]*", C.flag],
    ["\\\\$|&&|\\|\\||[|;<>]", C.punct],
  ],
  json: [
    [`"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)`, C.key],
    ['"(?:[^"\\\\]|\\\\.)*"', C.string],
    ["-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b|\\b(?:true|false|null)\\b", C.number],
    ["[{}\\[\\],:]", C.punct],
  ],
  env: [
    ["^\\s*#.*$", C.comment],
    ["^\\s*(?:export\\s+)?[A-Za-z_][\\w.-]*(?==)", C.key],
    ["=", C.punct],
    [STRING, C.string],
  ],
  url: [[URL_RE, C.url]],
  text: [[URL_RE, C.url]],
};

const compiled = new Map<CodeLanguage, RegExp>();
function matcher(lang: CodeLanguage): RegExp {
  let re = compiled.get(lang);
  if (!re) {
    re = new RegExp(RULES[lang].map(([src]) => `(${src})`).join("|"), "gm");
    compiled.set(lang, re);
  }
  return re;
}

/** Highlight one logical line. `commandStart` marks the first word of a shell command. */
function highlightLine(line: string, lang: CodeLanguage, commandStart: boolean): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = new RegExp(matcher(lang).source, "g");
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;

  // bash: colour the leading command word (curl, source, export, …)
  let offset = 0;
  if (lang === "bash" && commandStart) {
    const lead = /^(\s*(?:set\s+[-+]\w+;\s*)?)([A-Za-z_][\w.-]*)/.exec(line);
    if (lead) {
      out.push(lead[1]);
      out.push(
        <span key={k++} className={C.command}>
          {lead[2]}
        </span>,
      );
      offset = lead[0].length;
      last = offset;
    }
  }
  re.lastIndex = offset;
  while ((m = re.exec(line)) !== null) {
    if (m[0] === "") {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) out.push(line.slice(last, m.index));
    const group = m.findIndex((g, i) => i > 0 && g !== undefined) - 1;
    out.push(
      <span key={k++} className={RULES[lang][group]?.[1]}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

export function CopyChip({
  value,
  label = "Copy",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  async function copy(e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await copyToClipboard(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard denied */
    }
  }
  return (
    <button
      type="button"
      onClick={(e) => void copy(e)}
      aria-label={copied ? "Copied" : label}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium transition-colors",
        "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        copied && "text-success hover:text-success",
        className,
      )}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * Syntax-highlighted code readout with an always-visible Copy button.
 * Never scrolls horizontally: every line is truncated with an ellipsis and
 * long snippets are capped at `maxLines` (copy still returns everything).
 */
export function CodeBlock({
  code,
  language = "text",
  title,
  maxLines = 8,
  inline = false,
  flush = false,
  copyValue,
  copyLabel,
  className,
}: {
  code: string;
  language?: CodeLanguage;
  /** Header label; defaults to the language name. */
  title?: string;
  maxLines?: number;
  /** Compact single-row variant (no header) for one-line values like URLs and tokens. */
  inline?: boolean;
  /** Drop the outer border/fill/radius — for use inside a container that already draws a box. */
  flush?: boolean;
  /** Copy this instead of `code` (e.g. a one-line version of a multi-line command). */
  copyValue?: string;
  copyLabel?: string;
  className?: string;
}) {
  const all = React.useMemo(() => code.replace(/\n+$/, "").split("\n"), [code]);
  const lines = all.slice(0, maxLines);
  const hidden = all.length - lines.length;
  const toCopy = copyValue ?? code;

  const rendered = React.useMemo(() => {
    let continuation = false;
    return lines.map((line, i) => {
      const node = (
        <div
          key={i}
          className="block overflow-hidden text-ellipsis whitespace-pre"
          title={line.length > 60 ? line : undefined}
        >
          {line === "" ? " " : highlightLine(line, language, !continuation)}
        </div>
      );
      continuation = language === "bash" && /\\\s*$/.test(line);
      return node;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, language, maxLines]);

  if (inline) {
    return (
      <div
        className={cn(
          "flex min-w-0 items-center gap-2 rounded-lg border border-border/70 bg-muted/50 py-1 pl-3 pr-1",
          className,
        )}
      >
        <code className="min-w-0 flex-1 font-mono text-[12px] leading-5" title={code.length > 48 ? code : undefined}>
          {rendered[0]}
        </code>
        <CopyChip value={toCopy} label={copyLabel ?? "Copy"} />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "min-w-0 overflow-hidden",
        !flush && "rounded-xl border border-border/70 bg-muted/50",
        className,
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border/60 py-1 pl-3 pr-1.5",
          !flush && "bg-muted/60",
        )}
      >
        <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title ?? language}
        </span>
        <CopyChip value={toCopy} label={copyLabel ?? `Copy ${title ?? language}`} />
      </div>
      <code className="block px-3 py-2.5 font-mono text-[12px] leading-5">{rendered}</code>
      {hidden > 0 ? (
        <div className="border-t border-border/60 px-3 py-1 text-[11px] text-muted-foreground">
          +{hidden} more line{hidden === 1 ? "" : "s"} · Copy includes everything
        </div>
      ) : null}
    </div>
  );
}
