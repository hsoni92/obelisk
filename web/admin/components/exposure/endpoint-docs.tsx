"use client";

import { CodeBlock, CopyChip } from "@/components/ui/code-block";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { BookOpen } from "lucide-react";
import * as React from "react";
import { ENDPOINT_DOCS, type EndpointDoc } from "./endpoint-docs-data";

const GROUPS: EndpointDoc["group"][] = ["Text", "Media", "Jobs", "Discovery"];

function curlFor(doc: EndpointDoc, baseURL: string): string {
  const path = doc.method === "GET" ? doc.path.replace("{id}", "$JOB_ID") : doc.path;
  const lines = [
    `curl ${doc.method === "GET" ? `"${baseURL}${path}"` : `${baseURL}${path}`}`,
    `-H "Authorization: Bearer $OBELISK_KEY"`,
  ];
  if (doc.body) {
    lines.push(`-H "Content-Type: application/json"`);
    lines.push(`-d '${JSON.stringify(doc.body, null, 2)}'`);
  }
  for (const field of doc.form ?? []) lines.push(`-F ${field}`);
  if (doc.id === "speech") lines.push("--output speech.mp3");
  return lines.join(" \\\n  ");
}

function Method({ method }: { method: EndpointDoc["method"] }) {
  return (
    <span
      className={cn(
        "w-9 shrink-0 rounded px-1 py-px text-center font-mono text-[9px] font-semibold",
        method === "GET" ? "bg-success/10 text-success" : "bg-link/10 text-link",
      )}
    >
      {method}
    </span>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="text-eyebrow mb-2 text-muted-foreground">{children}</h4>;
}

/** "Docs" link that opens the API reference for every endpoint under the base URL. */
export function EndpointDocs({
  baseURL,
  offered,
}: {
  baseURL: string;
  /** Capabilities at least one enabled provider offers. */
  offered: string[];
}) {
  const [activeId, setActiveId] = React.useState(ENDPOINT_DOCS[0].id);
  const doc = ENDPOINT_DOCS.find((d) => d.id === activeId) ?? ENDPOINT_DOCS[0];
  const contentRef = React.useRef<HTMLDivElement>(null);
  // Unknown until the provider model lists load; don't call anything unavailable before then.
  const available = (d: EndpointDoc) => !offered.length || !d.capability || offered.includes(d.capability);

  function show(id: string) {
    setActiveId(id);
    contentRef.current?.scrollTo({ top: 0 });
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded text-[11px] font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <BookOpen className="size-3" aria-hidden />
          Docs
        </button>
      </DialogTrigger>
      <DialogContent className="h-[min(90dvh,780px)] max-w-5xl">
        <DialogHeader>
          <DialogTitle>API reference</DialogTitle>
          <DialogDescription>
            One base URL and one access key. <span className="font-mono">model</span> is always a
            route name or a model id.
          </DialogDescription>
          <div className="flex max-w-md items-center gap-2 pt-1">
            <code className="min-w-0 truncate rounded-md bg-background px-2 py-1 font-mono text-[12px] ring-1 ring-border/60">
              {baseURL}
            </code>
            <CopyChip value={baseURL} label="Copy base URL" />
          </div>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Endpoints"
            className="flex shrink-0 gap-1 overflow-auto border-b border-border bg-muted/30 p-2 md:w-60 md:flex-col md:border-b-0 md:border-r md:p-3"
          >
            {GROUPS.map((group) => (
              <React.Fragment key={group}>
                <p className="text-eyebrow hidden px-2 pb-1 pt-2 text-muted-foreground md:block">
                  {group}
                </p>
                {ENDPOINT_DOCS.filter((d) => d.group === group).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    aria-current={d.id === doc.id ? "page" : undefined}
                    onClick={() => show(d.id)}
                    title={available(d) ? d.title : `${d.title}: no enabled provider offers this`}
                    className={cn(
                      "flex shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-[11px] transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      d.id === doc.id
                        ? "bg-card font-semibold shadow-sm ring-1 ring-border"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      !available(d) && "opacity-50",
                    )}
                  >
                    <Method method={d.method} />
                    <span className="whitespace-nowrap">{d.path}</span>
                  </button>
                ))}
              </React.Fragment>
            ))}
          </nav>

          <div ref={contentRef} className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 md:px-6">
            <header className="space-y-1.5">
              <h3 className="text-section-title">{doc.title}</h3>
              <p className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
                <Method method={doc.method} />
                {doc.path}
              </p>
              <p className="text-[13px] text-muted-foreground">{doc.summary}</p>
              {!available(doc) && (
                <p className="rounded-lg bg-warning/10 px-3 py-1.5 text-[12px] ring-1 ring-warning/30">
                  None of your enabled providers lists a model for this yet.
                </p>
              )}
            </header>

            <section>
              <SectionTitle>Input</SectionTitle>
              <div className="overflow-hidden rounded-xl ring-1 ring-border/70">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="bg-muted/60 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Field</th>
                      <th className="px-3 py-1.5 font-medium">Type</th>
                      <th className="px-3 py-1.5 font-medium">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {doc.fields.map((f) => (
                      <tr key={f.name} className="align-top">
                        <td className="whitespace-nowrap px-3 py-2 font-mono">
                          {f.name}
                          {f.required && (
                            <span className="ml-1.5 font-sans text-[10px] font-semibold text-destructive">
                              required
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{f.type}</td>
                        <td className="px-3 py-2 text-muted-foreground">{f.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <SectionTitle>Example request</SectionTitle>
              <CodeBlock
                key={doc.id}
                language="bash"
                title="cURL"
                code={curlFor(doc, baseURL)}
                maxLines={60}
                wrap
              />
            </section>

            <section>
              <SectionTitle>Output</SectionTitle>
              {typeof doc.response === "string" ? (
                <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-[12px] ring-1 ring-border/70">
                  {doc.response}
                </p>
              ) : (
                <CodeBlock
                  key={doc.id}
                  language="json"
                  title="Response"
                  code={JSON.stringify(doc.response, null, 2)}
                  maxLines={60}
                  wrap
                />
              )}
            </section>

            {doc.notes && (
              <ul className="list-disc space-y-1 pl-4 text-[12px] text-muted-foreground">
                {doc.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}

            <section className="rounded-xl bg-muted/30 p-3 text-[12px] text-muted-foreground ring-1 ring-border/60">
              <SectionTitle>Every endpoint</SectionTitle>
              <p>
                Errors look like{" "}
                <code className="font-mono text-foreground">
                  {'{"error":{"message","type","code"}}'}
                </code>
                . A provider&apos;s own error is passed through. Routed calls add the headers{" "}
                <code className="font-mono text-foreground">X-Obelisk-Route</code>,{" "}
                <code className="font-mono text-foreground">X-Obelisk-Target</code> and{" "}
                <code className="font-mono text-foreground">X-Obelisk-Attempts</code>.
              </p>
            </section>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
