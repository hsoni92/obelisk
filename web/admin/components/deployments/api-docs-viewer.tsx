"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Zap,
} from "lucide-react";
import { CopyButton } from "@/components/services/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";
import { peerQuery, type Deployment } from "./types";

type HttpMethod = "get" | "post" | "put" | "patch" | "delete" | "head" | "options";

interface OpenAPIParam {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required?: boolean;
  description?: string;
  schema?: { type?: string; default?: unknown; enum?: unknown[] };
}

interface OpenAPIOperation {
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: OpenAPIParam[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: Record<string, unknown>; example?: unknown }>;
  };
  responses?: Record<string, { description?: string }>;
}

interface OpenAPISpec {
  openapi?: string;
  swagger?: string;
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Partial<Record<HttpMethod, OpenAPIOperation>>>;
  components?: { schemas?: Record<string, Record<string, unknown>> };
}

interface EndpointItem {
  id: string;
  method: HttpMethod;
  path: string;
  tag: string;
  op: OpenAPIOperation;
}

interface ProxyResponse {
  status: number;
  statusText: string;
  latencyMs: number;
  headers: Record<string, string>;
  body: string;
  isJson: boolean;
}

const METHOD_STYLES: Record<string, string> = {
  get: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  post: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  put: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  patch: "bg-violet-500/15 text-violet-400 border-violet-500/30",
  delete: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  head: "bg-muted text-muted-foreground border-border",
  options: "bg-muted text-muted-foreground border-border",
};

const METHODS_ORDER: HttpMethod[] = ["get", "post", "put", "patch", "delete"];

function resolveSchemaExample(
  schema: Record<string, unknown> | undefined,
  spec: OpenAPISpec,
  depth = 0
): unknown {
  if (!schema || depth > 4) return {};
  if (schema.example !== undefined) return schema.example;
  if (typeof schema.$ref === "string") {
    const refName = schema.$ref.split("/").pop() ?? "";
    const target = spec.components?.schemas?.[refName];
    return resolveSchemaExample(target, spec, depth + 1);
  }
  if (schema.type === "array") {
    return [resolveSchemaExample(schema.items as Record<string, unknown> | undefined, spec, depth + 1)];
  }
  if (schema.type === "object" || schema.properties) {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      out[k] = resolveSchemaExample(v, spec, depth + 1);
    }
    return out;
  }
  if (schema.type === "integer" || schema.type === "number") return 0;
  if (schema.type === "boolean") return false;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  return "string";
}

export function ApiDocsViewer({
  deployment,
  onSpecPathSaved,
}: {
  deployment: Deployment;
  onSpecPathSaved?: (updated: Deployment) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [spec, setSpec] = useState<OpenAPISpec | null>(null);
  const [specPath, setSpecPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [customPath, setCustomPath] = useState(deployment.openapi_path ?? "/openapi.json");
  const [savingPath, setSavingPath] = useState(false);
  const [waking, setWaking] = useState(false);

  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState<string>("all");
  const [bearerToken, setBearerToken] = useState("");
  const [showAuth, setShowAuth] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [collapsedTags, setCollapsedTags] = useState<Record<string, boolean>>({});

  const [paramValues, setParamValues] = useState<Record<string, Record<string, string>>>({});
  const [bodyValues, setBodyValues] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [responses, setResponses] = useState<Record<string, ProxyResponse>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadSpec = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}/openapi${peerQuery(deployment)}`);
      const data = await res.json();
      if (!res.ok) {
        setSpec(null);
        setError(data.error ?? "No OpenAPI specification found");
        return;
      }
      setSpec(data.spec);
      setSpecPath(data.spec_path ?? "");
    } catch (e) {
      setSpec(null);
      setError(e instanceof Error ? e.message : "Failed to load OpenAPI spec");
    } finally {
      setLoading(false);
    }
  }, [deployment.id, deployment.peer_id]);

  useEffect(() => {
    void loadSpec();
  }, [loadSpec]);

  const endpoints = useMemo<EndpointItem[]>(() => {
    if (!spec?.paths) return [];
    const items: EndpointItem[] = [];
    for (const [path, pathItem] of Object.entries(spec.paths)) {
      if (!pathItem) continue;
      for (const method of METHODS_ORDER) {
        const op = pathItem[method];
        if (!op) continue;
        items.push({
          id: `${method}:${path}`,
          method,
          path,
          tag: op.tags?.[0] ?? "Default",
          op,
        });
      }
    }
    return items;
  }, [spec]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return endpoints.filter((e) => {
      if (methodFilter !== "all" && e.method !== methodFilter) return false;
      if (!q) return true;
      return (
        e.path.toLowerCase().includes(q) ||
        (e.op.summary ?? "").toLowerCase().includes(q) ||
        e.tag.toLowerCase().includes(q)
      );
    });
  }, [endpoints, search, methodFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, EndpointItem[]>();
    for (const item of filtered) {
      const list = map.get(item.tag) ?? [];
      list.push(item);
      map.set(item.tag, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const toggleEndpoint = (item: EndpointItem) => {
    if (expandedId === item.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.id);
    if (item.op.requestBody && bodyValues[item.id] === undefined && spec) {
      const jsonContent = item.op.requestBody.content?.["application/json"];
      const initial =
        jsonContent?.example !== undefined
          ? jsonContent.example
          : resolveSchemaExample(jsonContent?.schema, spec);
      setBodyValues((prev) => ({
        ...prev,
        [item.id]: JSON.stringify(initial, null, 2),
      }));
    }
  };

  const sendRequest = async (item: EndpointItem) => {
    setSendingId(item.id);
    const params = paramValues[item.id] ?? {};
    let resolvedPath = item.path;
    const query = new URLSearchParams();

    for (const p of item.op.parameters ?? []) {
      const val = params[p.name] ?? "";
      if (p.in === "path") {
        resolvedPath = resolvedPath.replace(`{${p.name}}`, encodeURIComponent(val));
      } else if (p.in === "query" && val !== "") {
        query.set(p.name, val);
      }
    }

    const qs = query.toString();
    const pq = deployment.peer_id ? `peer_id=${encodeURIComponent(deployment.peer_id)}` : "";
    const combinedQs = [qs, pq].filter(Boolean).join("&");
    const proxyUrl = `/api/v1/deployments/${deployment.id}/proxy${resolvedPath}${combinedQs ? `?${combinedQs}` : ""}`;
    const headers: Record<string, string> = {};
    if (bearerToken.trim()) {
      headers["Authorization"] = bearerToken.trim().startsWith("Bearer ")
        ? bearerToken.trim()
        : `Bearer ${bearerToken.trim()}`;
    }
    const hasBody = ["post", "put", "patch"].includes(item.method) && (bodyValues[item.id] ?? "").trim() !== "";
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }

    const start = performance.now();
    try {
      const res = await fetch(proxyUrl, {
        method: item.method.toUpperCase(),
        headers,
        body: hasBody ? bodyValues[item.id] : undefined,
      });
      const latencyMs = Math.round(performance.now() - start);
      const raw = await res.text();
      let formatted = raw;
      let isJson = false;
      try {
        formatted = JSON.stringify(JSON.parse(raw), null, 2);
        isJson = true;
      } catch {
        // keep raw text
      }
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      setResponses((prev) => ({
        ...prev,
        [item.id]: {
          status: res.status,
          statusText: res.statusText,
          latencyMs,
          headers: respHeaders,
          body: formatted,
          isJson,
        },
      }));
    } catch (e) {
      toast.error("Request failed", e instanceof Error ? e.message : undefined);
    } finally {
      setSendingId(null);
    }
  };

  const saveCustomSpecPath = async () => {
    setSavingPath(true);
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}${peerQuery(deployment)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ openapi_path: customPath.trim() }),
      });
      if (!res.ok) {
        toast.error("Failed to save OpenAPI path");
        return;
      }
      const updated = (await res.json()) as Deployment;
      onSpecPathSaved?.(updated);
      await loadSpec();
    } finally {
      setSavingPath(false);
    }
  };

  const copyBody = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const wakeAndLoad = async () => {
    setWaking(true);
    try {
      const res = await fetch(`/api/v1/deployments/${deployment.id}/wake${peerQuery(deployment)}`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error("Failed to wake container", data.error ?? "Please try again.");
        return;
      }
      toast.success("Container waking", "Loading API documentation…");
      await loadSpec();
    } finally {
      setWaking(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin text-primary" />
        <p>Discovering OpenAPI specification…</p>
      </div>
    );
  }

  if (!spec && deployment.status === "hibernated") {
    return (
      <div className="space-y-4 rounded-2xl border border-dashed border-border bg-muted/20 p-6 text-center">
        <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-muted">
          <Zap className="size-5 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium">Container is hibernated</p>
          <p className="mx-auto max-w-sm text-xs text-muted-foreground">
            API documentation cannot be discovered while the container is frozen. Wake it up to load the live
            OpenAPI specification.
          </p>
        </div>
        <Button size="sm" onClick={wakeAndLoad} disabled={waking}>
          {waking ? <Loader2 className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />}
          {waking ? "Waking container…" : "Wake & load API docs"}
        </Button>
      </div>
    );
  }

  if (!spec) {
    return (
      <div className="space-y-4 rounded-2xl border border-dashed border-border bg-muted/20 p-6 text-center">
        <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-muted">
          <FileCode2 className="size-5 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium">No OpenAPI spec detected</p>
          <p className="mx-auto max-w-sm text-xs text-muted-foreground">
            {error ?? "We probed common paths like /openapi.json and /swagger.json."} If your service exposes it
            elsewhere, specify the path below.
          </p>
        </div>
        <div className="mx-auto flex max-w-sm items-center gap-2">
          <Input
            value={customPath}
            onChange={(e) => setCustomPath(e.target.value)}
            placeholder="/api/v1/openapi.json"
            className="h-8 font-mono text-xs"
          />
          <Button size="sm" onClick={saveCustomSpecPath} disabled={savingPath}>
            {savingPath ? <Loader2 className="size-3.5 animate-spin" /> : "Probe"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card/60 p-3.5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <span className="text-sm font-semibold">{spec.info?.title ?? deployment.name}</span>
            {spec.info?.version && (
              <Badge variant="default" className="font-mono text-[10px]">
                v{spec.info.version}
              </Badge>
            )}
          </div>
          {spec.info?.description && (
            <p className="line-clamp-2 text-xs text-muted-foreground">{spec.info.description}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {specPath && (
            <Badge variant="outline" className="font-mono text-[10px] text-muted-foreground">
              {specPath}
            </Badge>
          )}
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setShowAuth((v) => !v)}>
            <KeyRound className="size-3.5" /> Auth
          </Button>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={loadSpec}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
        {(deployment.public_url || (deployment.ports?.[0]?.host_port ?? 0) > 0) && (
          <div className="grid w-full grid-cols-1 gap-2 border-t border-border/60 pt-2.5 sm:grid-cols-2">
            {deployment.public_url && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">External URL</p>
                  <p className="truncate font-mono text-xs">{deployment.public_url}</p>
                </div>
                <CopyButton value={deployment.public_url} label="Copy external URL" />
              </div>
            )}
            {(deployment.ports?.[0]?.host_port ?? 0) > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Internal URL</p>
                  <p className="truncate font-mono text-xs">{`http://127.0.0.1:${deployment.ports![0].host_port}`}</p>
                </div>
                <CopyButton
                  value={`http://127.0.0.1:${deployment.ports![0].host_port}`}
                  label="Copy internal URL"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {showAuth && (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 p-2.5">
          <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            type="password"
            value={bearerToken}
            onChange={(e) => setBearerToken(e.target.value)}
            placeholder="Bearer token (applied to Try It Out requests)"
            className="h-7 border-0 bg-transparent px-1 font-mono text-xs shadow-none focus-visible:ring-0"
          />
        </div>
      )}

      {/* Search & method filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter endpoints…"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="flex items-center gap-1">
          {["all", ...METHODS_ORDER].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethodFilter(m)}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                methodFilter === m
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Endpoints list */}
      {grouped.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">No endpoints match your filter.</p>
      ) : (
        <div className="space-y-3">
          {grouped.map(([tag, items]) => {
            const isCollapsed = !!collapsedTags[tag];
            return (
              <div key={tag} className="overflow-hidden rounded-xl border border-border bg-card/40">
                <button
                  type="button"
                  onClick={() => setCollapsedTags((prev) => ({ ...prev, [tag]: !prev[tag] }))}
                  className="flex w-full items-center justify-between bg-muted/30 px-3.5 py-2 text-left text-xs font-medium hover:bg-muted/50"
                >
                  <span className="flex items-center gap-1.5">
                    {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                    {tag}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{items.length}</span>
                </button>

                {!isCollapsed && (
                  <div className="divide-y divide-border">
                    {items.map((item) => {
                      const isOpen = expandedId === item.id;
                      const resp = responses[item.id];
                      const isSending = sendingId === item.id;
                      return (
                        <div key={item.id} className="text-xs">
                          <button
                            type="button"
                            onClick={() => toggleEndpoint(item)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/30"
                          >
                            <span
                              className={`w-14 shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-[10px] font-bold uppercase ${
                                METHOD_STYLES[item.method] ?? METHOD_STYLES.head
                              }`}
                            >
                              {item.method}
                            </span>
                            <span className="truncate font-mono text-[12px] font-medium">{item.path}</span>
                            {item.op.summary && (
                              <span className="ml-auto truncate text-[11px] text-muted-foreground">
                                {item.op.summary}
                              </span>
                            )}
                          </button>

                          {isOpen && (
                            <div className="space-y-3 border-t border-border bg-muted/15 px-3.5 py-3">
                              {item.op.description && (
                                <p className="text-xs leading-relaxed text-muted-foreground">{item.op.description}</p>
                              )}

                              {(item.op.parameters?.length ?? 0) > 0 && (
                                <div className="space-y-2">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Parameters
                                  </p>
                                  <div className="space-y-1.5">
                                    {item.op.parameters!.map((p) => (
                                      <div key={`${p.in}:${p.name}`} className="flex items-center gap-2">
                                        <div className="w-36 shrink-0">
                                          <span className="font-mono text-[11px] font-medium">{p.name}</span>
                                          <span className="ml-1 text-[10px] text-muted-foreground">({p.in})</span>
                                          {p.required && <span className="ml-0.5 text-rose-400">*</span>}
                                        </div>
                                        <Input
                                          value={paramValues[item.id]?.[p.name] ?? ""}
                                          onChange={(e) =>
                                            setParamValues((prev) => ({
                                              ...prev,
                                              [item.id]: { ...(prev[item.id] ?? {}), [p.name]: e.target.value },
                                            }))
                                          }
                                          placeholder={p.schema?.type ?? "string"}
                                          className="h-7 font-mono text-xs"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {["post", "put", "patch"].includes(item.method) && (
                                <div className="space-y-1.5">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Request Body (JSON)
                                  </p>
                                  <textarea
                                    value={bodyValues[item.id] ?? ""}
                                    onChange={(e) =>
                                      setBodyValues((prev) => ({ ...prev, [item.id]: e.target.value }))
                                    }
                                    rows={5}
                                    className="w-full rounded-lg border border-border bg-background p-2.5 font-mono text-[11px] leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary"
                                  />
                                </div>
                              )}

                              <div className="flex items-center justify-end">
                                <Button size="sm" onClick={() => sendRequest(item)} disabled={isSending}>
                                  {isSending ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                  ) : (
                                    <Play className="size-3.5" />
                                  )}
                                  Send Request
                                </Button>
                              </div>

                              {resp && (
                                <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                                  <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                      <Badge
                                        variant={resp.status < 400 ? "success" : "warning"}
                                        className="font-mono text-[10px]"
                                      >
                                        {resp.status} {resp.statusText}
                                      </Badge>
                                      <span className="font-mono text-[10px] text-muted-foreground">
                                        {resp.latencyMs} ms
                                      </span>
                                    </div>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-6 px-2 text-[11px]"
                                      onClick={() => copyBody(item.id, resp.body)}
                                    >
                                      {copiedId === item.id ? (
                                        <Check className="size-3 text-emerald-400" />
                                      ) : (
                                        <Copy className="size-3" />
                                      )}
                                      Copy
                                    </Button>
                                  </div>
                                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-foreground/90">
                                    {resp.body || "(empty response)"}
                                  </pre>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
