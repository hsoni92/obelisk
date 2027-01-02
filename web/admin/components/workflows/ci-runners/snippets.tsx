"use client";

import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import type { CIRunner } from "./types";

async function copy(text: string) {
  await navigator.clipboard.writeText(text);
  toast.success("Copied to clipboard");
}

export function CIRunnerSnippets({ runner }: { runner: CIRunner }) {
  if (runner.provider === "github") {
    const labels = (runner.labels ?? []).map((l) => `"${l}"`).join(", ");
    const yaml = `runs-on: [${labels}]`;
    return (
      <div className="space-y-2">
        <p className="text-[11px] text-muted-foreground">Workflow snippet</p>
        <pre className="rounded-lg bg-muted/60 p-3 text-[11px]">{yaml}</pre>
        <Button type="button" size="sm" variant="outline" onClick={() => copy(yaml)}>
          Copy runs-on
        </Button>
      </div>
    );
  }
  if (runner.provider === "gitlab") {
    const tags = (runner.tags ?? ["obelisk"]).join(", ");
    const yaml = `tags:\n  - ${(runner.tags ?? ["obelisk"]).join("\n  - ")}`;
    return (
      <div className="space-y-2">
        <p className="text-[11px] text-muted-foreground">Use tags: {tags}</p>
        <pre className="rounded-lg bg-muted/60 p-3 text-[11px]">{yaml}</pre>
        <Button type="button" size="sm" variant="outline" onClick={() => copy(yaml)}>
          Copy tags block
        </Button>
      </div>
    );
  }
  const defaultTags = ["obelisk", "queue=default", "docker=true"];
  const tags = (runner.buildkite_tags?.length ? runner.buildkite_tags : defaultTags).join(" ");
  const yaml = `agents:\n  queue: default\ntags:\n  - "${tags.replace(/ /g, '"\n  - "')}"`;
  return (
    <div className="space-y-2">
      <p className="text-[11px] text-muted-foreground">Agent tags: {tags}</p>
      <pre className="rounded-lg bg-muted/60 p-3 text-[11px]">{`tags: [${(runner.buildkite_tags?.length ? runner.buildkite_tags : defaultTags).map((t) => `"${t}"`).join(", ")}]`}</pre>
      <Button type="button" size="sm" variant="outline" onClick={() => copy(yaml)}>
        Copy pipeline tags
      </Button>
    </div>
  );
}