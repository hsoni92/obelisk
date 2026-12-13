"use client";

import { CardHeading } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Eye, EyeOff, Plug } from "lucide-react";
import { useMemo, useState } from "react";

export function ConnectCard({
  endpoint,
  apiKey,
}: {
  endpoint: string;
  apiKey: string;
}) {
  const [reveal, setReveal] = useState(false);
  const hasKey = apiKey !== "";
  const real = apiKey || "<api-key>";
  const shown =
    reveal || !hasKey ? real : "•".repeat(Math.min(24, real.length));

  const snippets = useMemo(() => {
  const endpointUrl = endpoint.match(/^https?:\/\//)
    ? endpoint
    : endpoint
      ? `http://${endpoint}`
      : "";
  let sdkDomain = "localhost:9080";
  let sdkProtocol = "http";
  if (endpointUrl) {
    try {
      const u = new URL(endpointUrl);
      sdkDomain = u.port ? `${u.hostname}:${u.port}` : u.hostname;
      sdkProtocol = u.protocol.replace(":", "") || "http";
    } catch {
      sdkDomain = endpoint.replace(/^https?:\/\//, "");
    }
  }
    const build = (key: string) => ({
      cli: `osb config set connection.domain ${endpoint}
osb config set connection.api_key ${key}

# launch a throwaway sandbox
osb sandbox create --image python:3.12-slim --timeout 10m`,
      python: `from opensandbox import Sandbox
from opensandbox.config import ConnectionConfig

sandbox = await Sandbox.create(
    "python:3.12-slim",
    connection_config=ConnectionConfig(
        domain="${endpoint}",
        api_key="${key}",
    ),
)`,
      ts: `import { ConnectionConfig, Sandbox } from "@alibaba-group/opensandbox";

const sandbox = await Sandbox.create({
  connectionConfig: new ConnectionConfig({
    domain: "${sdkDomain}",
    apiKey: "${key}",
    protocol: "${sdkProtocol}",
  }),
  image: "python:3.12-slim",
  timeoutSeconds: 10 * 60,
});`,
    });
    return { shown: build(shown), real: build(real) };
  }, [endpoint, shown, real]);

  return (
    <section className="overflow-clip rounded-2xl bg-card shadow-rb-2">
      <CardHeading
        icon={Plug}
        tone="blue"
        title="Connect"
        description="Use the osb CLI or an SDK to create sandboxes programmatically."
      />
      <div className="space-y-4 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-label text-muted-foreground">Endpoint</div>
            <CodeBlock
              inline
              code={endpoint}
              language="url"
              copyLabel="Copy endpoint"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-label text-muted-foreground">API key</span>
              {hasKey ? (
                <button
                  type="button"
                  onClick={() => setReveal((v) => !v)}
                  className="inline-flex items-center gap-1 rounded text-[11px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {reveal ? (
                    <EyeOff className="size-3.5" aria-hidden />
                  ) : (
                    <Eye className="size-3.5" aria-hidden />
                  )}
                  {reveal ? "Hide" : "Reveal"}
                </button>
              ) : null}
            </div>
            <CodeBlock
              inline
              code={shown}
              copyValue={real}
              language="text"
              copyLabel="Copy API key"
            />
          </div>
        </div>

        <Tabs defaultValue="cli">
          <TabsList>
            <TabsTrigger value="cli">osb CLI</TabsTrigger>
            <TabsTrigger value="python">Python SDK</TabsTrigger>
            <TabsTrigger value="ts">TypeScript SDK</TabsTrigger>
          </TabsList>
          <TabsContent value="cli" className="mt-4">
            <CodeBlock
              title="Shell"
              language="bash"
              maxLines={12}
              code={snippets.shown.cli}
              copyValue={snippets.real.cli}
            />
          </TabsContent>
          <TabsContent value="python" className="mt-4">
            <CodeBlock
              title="Python"
              language="python"
              maxLines={12}
              code={snippets.shown.python}
              copyValue={snippets.real.python}
            />
          </TabsContent>
          <TabsContent value="ts" className="mt-4">
            <CodeBlock
              title="TypeScript"
              language="typescript"
              maxLines={12}
              code={snippets.shown.ts}
              copyValue={snippets.real.ts}
            />
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
