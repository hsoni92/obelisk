"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock, CopyChip } from "@/components/ui/code-block";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import * as React from "react";
import { ENDPOINT_DOCS, type EndpointDoc } from "./endpoint-docs-data";

const GROUPS: EndpointDoc["group"][] = ["Text", "Media", "Jobs", "Discovery"];

type TestResponse = {
  status: number;
  statusText: string;
  latencyMs: number;
  contentType: string;
  body: string;
  isJson: boolean;
  audioUrl?: string;
  obeliskHeaders: Record<string, string>;
};

function normalizeBearerToken(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.toLowerCase().startsWith("bearer ")
    ? trimmed.slice(7).trim()
    : trimmed;
}

function curlFor(
  doc: EndpointDoc,
  baseURL: string,
  options: {
    apiKey: string;
    pathId?: string;
    queryValue?: string;
    bodyText?: string;
  },
): string {
  const resolvedId = options.pathId?.trim() || "$JOB_ID";
  let path = doc.path.replace("{id}", resolvedId);
  if (doc.id === "models" && options.queryValue?.trim()) {
    path += `?capability=${encodeURIComponent(options.queryValue.trim())}`;
  }
  const token = normalizeBearerToken(options.apiKey) || "$OBELISK_KEY";
  const lines = [
    `curl ${doc.method === "GET" ? `"${baseURL}${path}"` : `${baseURL}${path}`}`,
    `-H "Authorization: Bearer ${token}"`,
  ];
  if (doc.body) {
    lines.push(`-H "Content-Type: application/json"`);
    const payload = options.bodyText?.trim() || JSON.stringify(doc.body, null, 2);
    lines.push(`-d '${payload}'`);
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

function SectionTitle({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h4 className="text-eyebrow text-muted-foreground">{children}</h4>
      {action}
    </div>
  );
}

function statusBadgeVariant(status: number): "success" | "warning" | "live" {
  if (status >= 200 && status < 300) return "success";
  if (status >= 400 && status < 500) return "warning";
  return "live";
}

async function executeEndpointRequest(
  url: string,
  method: EndpointDoc["method"],
  headers: Record<string, string>,
  body: BodyInit | undefined,
): Promise<{ response: Response; latencyMs: number }> {
  const start = performance.now();
  const response = await fetch(url, { method, headers, body });
  return { response, latencyMs: Math.round(performance.now() - start) };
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
  const [apiKey, setApiKey] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);
  const [pathIds, setPathIds] = React.useState<Record<string, string>>({});
  const [queryValues, setQueryValues] = React.useState<Record<string, string>>({});
  const [bodyDrafts, setBodyDrafts] = React.useState<Record<string, string>>({});
  const [formModels, setFormModels] = React.useState<Record<string, string>>({});
  const [formLanguages, setFormLanguages] = React.useState<Record<string, string>>({});
  const [formFiles, setFormFiles] = React.useState<Record<string, File | null>>({});
  const [sendingId, setSendingId] = React.useState<string | null>(null);
  const [responses, setResponses] = React.useState<Record<string, TestResponse>>({});

  const keyInputRef = React.useRef<HTMLInputElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const audioUrlsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    const urls = audioUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const doc = ENDPOINT_DOCS.find((d) => d.id === activeId) ?? ENDPOINT_DOCS[0];
  // Unknown until the provider model lists load; don't call anything unavailable before then.
  const available = (d: EndpointDoc) =>
    !offered.length || !d.capability || offered.includes(d.capability);

  const hasPathId = doc.path.includes("{id}");
  const isMultipart = Boolean(doc.form?.length);
  const isModels = doc.id === "models";

  const currentBody =
    bodyDrafts[doc.id] ?? (doc.body ? JSON.stringify(doc.body, null, 2) : "");
  const currentPathId = pathIds[doc.id] ?? "";
  const currentQuery = queryValues[doc.id] ?? "";
  const currentFormModel = formModels[doc.id] ?? "hear";
  const currentFormLanguage = formLanguages[doc.id] ?? "";
  const currentFile = formFiles[doc.id] ?? null;
  const activeResponse = responses[doc.id];
  const isSending = sendingId === doc.id;
  const normalizedKey = normalizeBearerToken(apiKey);

  function show(id: string) {
    setActiveId(id);
    contentRef.current?.scrollTo({ top: 0 });
  }

  function resetBody(target: EndpointDoc) {
    setBodyDrafts((prev) => {
      const next = { ...prev };
      delete next[target.id];
      return next;
    });
  }

  async function sendTestRequest() {
    if (!normalizedKey) {
      toast.error("API key required", "Paste an access key in the header to test API calls.");
      keyInputRef.current?.focus();
      return;
    }

    if (hasPathId && !currentPathId.trim()) {
      toast.error("Job ID required", "Enter the job id for the {id} path parameter.");
      return;
    }

    if (isMultipart && !currentFile) {
      toast.error("File required", "Choose an audio file to upload for transcription.");
      return;
    }

    let path = doc.path.replace("{id}", encodeURIComponent(currentPathId.trim()));
    if (isModels && currentQuery.trim()) {
      path += `?capability=${encodeURIComponent(currentQuery.trim())}`;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${normalizedKey}`,
    };
    let requestBody: BodyInit | undefined;

    if (isMultipart && currentFile) {
      const fd = new FormData();
      fd.append("model", currentFormModel.trim());
      fd.append("file", currentFile);
      if (currentFormLanguage.trim()) {
        fd.append("language", currentFormLanguage.trim());
      }
      requestBody = fd;
    } else if (doc.method === "POST" && doc.body) {
      if (currentBody.trim()) {
        try {
          JSON.parse(currentBody);
        } catch (err) {
          toast.error(
            "Invalid JSON body",
            err instanceof Error ? err.message : "Check the request JSON syntax.",
          );
          return;
        }
        headers["Content-Type"] = "application/json";
        requestBody = currentBody;
      }
    }

    setSendingId(doc.id);
    try {
      const { response: res, latencyMs } = await executeEndpointRequest(
        `${baseURL}${path}`,
        doc.method,
        headers,
        requestBody,
      );
      const contentType = res.headers.get("content-type") ?? "";
      const obeliskHeaders: Record<string, string> = {};
      for (const h of ["x-obelisk-route", "x-obelisk-target", "x-obelisk-attempts"]) {
        const val = res.headers.get(h);
        if (val) obeliskHeaders[h] = val;
      }

      const previousAudioUrl = responses[doc.id]?.audioUrl;
      if (previousAudioUrl) {
        URL.revokeObjectURL(previousAudioUrl);
        audioUrlsRef.current.delete(previousAudioUrl);
      }

      let formatted = "";
      let isJson = false;
      let audioUrl: string | undefined;

      if (contentType.startsWith("audio/")) {
        const blob = await res.blob();
        audioUrl = URL.createObjectURL(blob);
        audioUrlsRef.current.add(audioUrl);
        formatted = `Received ${blob.size.toLocaleString()} bytes (${contentType}).`;
      } else {
        const raw = await res.text();
        formatted = raw;
        try {
          formatted = JSON.stringify(JSON.parse(raw), null, 2);
          isJson = true;
        } catch {
          // keep raw response text
        }
      }

      setResponses((prev) => ({
        ...prev,
        [doc.id]: {
          status: res.status,
          statusText: res.statusText,
          latencyMs,
          contentType,
          body: formatted,
          isJson,
          audioUrl,
          obeliskHeaders,
        },
      }));
    } catch (err) {
      toast.error(
        "Request failed",
        err instanceof Error ? err.message : "Could not reach the gateway.",
      );
    } finally {
      setSendingId(null);
    }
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
          <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 max-w-md items-center gap-2">
              <code className="min-w-0 truncate rounded-md bg-background px-2 py-1 font-mono text-[12px] ring-1 ring-border/60">
                {baseURL}
              </code>
              <CopyChip value={baseURL} label="Copy base URL" />
            </div>

            <div className="flex w-full max-w-sm items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <KeyRound
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  ref={keyInputRef}
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="API key for testing (not saved)"
                  aria-label="API key for calling and testing APIs"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-8 pl-8 pr-14 font-mono text-[12px]"
                />
                <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                  {apiKey ? (
                    <button
                      type="button"
                      onClick={() => setApiKey("")}
                      aria-label="Clear API key"
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? "Hide API key" : "Show API key"}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>
              </div>
            </div>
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

          <div
            ref={contentRef}
            className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 md:px-6"
          >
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
              <div className="overflow-x-auto rounded-xl ring-1 ring-border/70">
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
                        <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                          {f.type}
                        </td>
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
                code={curlFor(doc, baseURL, {
                  apiKey,
                  pathId: currentPathId,
                  queryValue: currentQuery,
                  bodyText: doc.body ? currentBody : undefined,
                })}
                maxLines={60}
                wrap
              />
            </section>

            <section className="space-y-3 rounded-xl bg-muted/30 p-3.5 ring-1 ring-border/70">
              <SectionTitle
                action={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void sendTestRequest()}
                    disabled={isSending}
                    className="h-7 px-3 text-[12px]"
                  >
                    {isSending ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Play className="size-3.5" aria-hidden />
                    )}
                    {isSending ? "Sending…" : "Send request"}
                  </Button>
                }
              >
                Try it
              </SectionTitle>

              {!normalizedKey && (
                <p className="text-[12px] text-muted-foreground">
                  Add your access key in the header above to send live requests (kept in memory only
                  while this dialog is open).
                </p>
              )}

              {hasPathId && (
                <div className="space-y-1">
                  <label
                    htmlFor={`doc-path-id-${doc.id}`}
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    id <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id={`doc-path-id-${doc.id}`}
                    value={currentPathId}
                    onChange={(e) =>
                      setPathIds((prev) => ({ ...prev, [doc.id]: e.target.value }))
                    }
                    placeholder="obk-job_…"
                    className="h-8 font-mono text-[12px]"
                  />
                </div>
              )}

              {isModels && (
                <div className="space-y-1">
                  <label
                    htmlFor={`doc-query-${doc.id}`}
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    capability (optional query filter)
                  </label>
                  <Input
                    id={`doc-query-${doc.id}`}
                    value={currentQuery}
                    onChange={(e) =>
                      setQueryValues((prev) => ({ ...prev, [doc.id]: e.target.value }))
                    }
                    placeholder="e.g. chat, decisions, embeddings"
                    className="h-8 font-mono text-[12px]"
                  />
                </div>
              )}

              {isMultipart && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor={`doc-form-model-${doc.id}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      model <span className="text-destructive">*</span>
                    </label>
                    <Input
                      id={`doc-form-model-${doc.id}`}
                      value={currentFormModel}
                      onChange={(e) =>
                        setFormModels((prev) => ({ ...prev, [doc.id]: e.target.value }))
                      }
                      placeholder="hear"
                      className="h-8 font-mono text-[12px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor={`doc-form-lang-${doc.id}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      language (optional)
                    </label>
                    <Input
                      id={`doc-form-lang-${doc.id}`}
                      value={currentFormLanguage}
                      onChange={(e) =>
                        setFormLanguages((prev) => ({ ...prev, [doc.id]: e.target.value }))
                      }
                      placeholder="en"
                      className="h-8 font-mono text-[12px]"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label
                      htmlFor={`doc-form-file-${doc.id}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      file <span className="text-destructive">*</span>
                    </label>
                    <Input
                      id={`doc-form-file-${doc.id}`}
                      type="file"
                      accept="audio/*"
                      onChange={(e) =>
                        setFormFiles((prev) => ({
                          ...prev,
                          [doc.id]: e.target.files?.[0] ?? null,
                        }))
                      }
                      className="h-9 py-1.5 text-[12px]"
                    />
                  </div>
                </div>
              )}

              {doc.body && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor={`doc-body-${doc.id}`}
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Request body (JSON)
                    </label>
                    {bodyDrafts[doc.id] !== undefined && (
                      <button
                        type="button"
                        onClick={() => resetBody(doc)}
                        className="inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <RotateCcw className="size-3" aria-hidden />
                        Reset
                      </button>
                    )}
                  </div>
                  <Textarea
                    id={`doc-body-${doc.id}`}
                    rows={Math.min(12, Math.max(4, currentBody.split("\n").length + 1))}
                    value={currentBody}
                    onChange={(e) =>
                      setBodyDrafts((prev) => ({ ...prev, [doc.id]: e.target.value }))
                    }
                    spellCheck={false}
                    className="font-mono text-[12px]"
                  />
                </div>
              )}

              {activeResponse && (
                <div className="space-y-2 border-t border-border/60 pt-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <Badge variant={statusBadgeVariant(activeResponse.status)}>
                      {activeResponse.status} {activeResponse.statusText}
                    </Badge>
                    <span className="font-mono text-muted-foreground">
                      {activeResponse.latencyMs} ms
                    </span>
                    {activeResponse.contentType && (
                      <span className="truncate font-mono text-muted-foreground">
                        {activeResponse.contentType}
                      </span>
                    )}
                  </div>

                  {Object.keys(activeResponse.obeliskHeaders).length > 0 && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                      {Object.entries(activeResponse.obeliskHeaders).map(([k, v]) => (
                        <span key={k}>
                          <span className="text-foreground">{k}:</span> {v}
                        </span>
                      ))}
                    </div>
                  )}

                  {activeResponse.audioUrl ? (
                    <div className="space-y-2 rounded-lg bg-background p-3 ring-1 ring-border/60">
                      <audio controls src={activeResponse.audioUrl} className="w-full" />
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>{activeResponse.body}</span>
                        <a
                          href={activeResponse.audioUrl}
                          download="speech.mp3"
                          className="font-medium text-link hover:underline"
                        >
                          Download
                        </a>
                      </div>
                    </div>
                  ) : (
                    <CodeBlock
                      language={activeResponse.isJson ? "json" : "text"}
                      title="Live response"
                      code={activeResponse.body || "(empty response body)"}
                      maxLines={40}
                      wrap
                    />
                  )}
                </div>
              )}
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
