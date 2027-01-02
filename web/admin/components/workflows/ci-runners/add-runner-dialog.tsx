"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/lib/toast";
import type { CIRunnerProvider } from "./types";
import { peerQuery } from "./types";

const LOCAL = "__local__";

export function AddCIRunnerDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  peers?: { id: string; name?: string; admitted?: boolean }[];
  onCreated: () => void;
}) {
  const [provider, setProvider] = useState<CIRunnerProvider>("github");
  const [targetPeer, setTargetPeer] = useState(LOCAL);
  const [id, setId] = useState("");
  const [githubURL, setGithubURL] = useState("");
  const [registrationToken, setRegistrationToken] = useState("");
  const [githubPAT, setGithubPAT] = useState("");
  const [githubScope, setGithubScope] = useState<"repo" | "org">("repo");
  const [gitlabURL, setGitlabURL] = useState("https://gitlab.com");
  const [gitlabToken, setGitlabToken] = useState("");
  const [buildkiteToken, setBuildkiteToken] = useState("");
  const [labels, setLabels] = useState("self-hosted, obelisk, linux");
  const [tags, setTags] = useState("obelisk, docker");
  const [bkTags, setBkTags] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    setId("");
    setRegistrationToken("");
    setSubmitting(false);
  }, [props.open]);

  const peerId = targetPeer === LOCAL ? "" : targetPeer;
  const qs = peerQuery(peerId);

  const submit = async () => {
    const runnerId = id.trim().toLowerCase();
    if (!runnerId) {
      toast.error("Runner id required");
      return;
    }
    const secrets: Record<string, string> = {};
    if (provider === "github") {
      if (!githubURL.trim()) {
        toast.error("GitHub repo URL required");
        return;
      }
      secrets.github_url = githubURL.trim();
      if (registrationToken.trim()) secrets.registration_token = registrationToken.trim();
      if (githubPAT.trim()) secrets.github_pat = githubPAT.trim();
      if (!secrets.registration_token && !secrets.github_pat) {
        toast.error("Registration token or GitHub PAT required");
        return;
      }
    } else if (provider === "gitlab") {
      if (!gitlabToken.trim()) {
        toast.error("GitLab runner token required");
        return;
      }
      secrets.gitlab_token = gitlabToken.trim();
    } else {
      if (!buildkiteToken.trim()) {
        toast.error("Buildkite agent token required");
        return;
      }
      secrets.buildkite_agent_token = buildkiteToken.trim();
    }

    const body: Record<string, unknown> = {
      id: runnerId,
      provider,
      enabled: true,
      secrets,
    };
    if (provider === "github") {
      body.labels = labels.split(",").map((s) => s.trim()).filter(Boolean);
      body.github_scope = githubScope;
    }
    if (provider === "gitlab") {
      body.gitlab_url = gitlabURL.trim();
      body.tags = tags.split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (provider === "buildkite") {
      const parsed = bkTags.split(",").map((s) => s.trim()).filter(Boolean);
      if (parsed.length > 0) {
        body.buildkite_tags = parsed;
      }
    }

    setSubmitting(true);
    try {
      if (peerId) {
        const en = await fetch(`/api/v1/workflows/ci-runners${qs}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: true }),
        });
        if (!en.ok) {
          const t = await en.text();
          throw new Error(t || "failed to enable CI runners on peer");
        }
      }
      const res = await fetch(`/api/v1/ci-runners${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(t || res.statusText);
      }
      toast.success("Runner added");
      props.onCreated();
      props.onOpenChange(false);
    } catch (e) {
      toast.error("Failed to add runner", e instanceof Error ? e.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const admittedPeers = (props.peers ?? [])
    .filter((p) => p.admitted !== false)
    .sort((a, b) => {
      const aLabel = a.name || a.id;
      const bLabel = b.name || b.id;
      const cmp = aLabel.localeCompare(bLabel, undefined, { sensitivity: "base" });
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add CI runner</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-2">
            <Label>Provider</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as CIRunnerProvider)}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="github">GitHub Actions</SelectItem>
                <SelectItem value="gitlab">GitLab CI</SelectItem>
                <SelectItem value="buildkite">Buildkite</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {admittedPeers.length > 0 ? (
            <div className="space-y-2">
              <Label>Run on</Label>
              <Select value={targetPeer} onValueChange={setTargetPeer}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={LOCAL}>This machine</SelectItem>
                  {admittedPeers.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name || p.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="ci-id">Runner id</Label>
            <Input id="ci-id" value={id} onChange={(e) => setId(e.target.value)} placeholder="home-gha" className="h-9 text-[13px]" />
          </div>
          {provider === "github" ? (
            <>
              <div className="space-y-2">
                <Label>GitHub scope</Label>
                <Select value={githubScope} onValueChange={(v) => setGithubScope(v as "repo" | "org")}>
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="repo">Repository</SelectItem>
                    <SelectItem value="org">Organization</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>{githubScope === "org" ? "Organization URL" : "Repository URL"}</Label>
                <Input
                  value={githubURL}
                  onChange={(e) => setGithubURL(e.target.value)}
                  placeholder={githubScope === "org" ? "https://github.com/myorg" : "https://github.com/org/repo"}
                  className="h-9 text-[13px]"
                />
              </div>
              <div className="space-y-2">
                <Label>Registration token</Label>
                <Input type="password" value={registrationToken} onChange={(e) => setRegistrationToken(e.target.value)} className="h-9 text-[13px]" />
              </div>
              <div className="space-y-2">
                <Label>GitHub PAT (optional, for DR re-register)</Label>
                <Input type="password" value={githubPAT} onChange={(e) => setGithubPAT(e.target.value)} className="h-9 text-[13px]" />
              </div>
              <div className="space-y-2">
                <Label>Labels (comma-separated)</Label>
                <Input value={labels} onChange={(e) => setLabels(e.target.value)} className="h-9 text-[13px]" />
              </div>
            </>
          ) : null}
          {provider === "gitlab" ? (
            <>
              <div className="space-y-2">
                <Label>GitLab URL</Label>
                <Input value={gitlabURL} onChange={(e) => setGitlabURL(e.target.value)} className="h-9 text-[13px]" />
              </div>
              <div className="space-y-2">
                <Label>Runner registration token</Label>
                <Input type="password" value={gitlabToken} onChange={(e) => setGitlabToken(e.target.value)} className="h-9 text-[13px]" />
              </div>
              <div className="space-y-2">
                <Label>Tags</Label>
                <Input value={tags} onChange={(e) => setTags(e.target.value)} className="h-9 text-[13px]" />
              </div>
            </>
          ) : null}
          {provider === "buildkite" ? (
            <>
              <div className="space-y-2">
                <Label>Agent token</Label>
                <Input type="password" value={buildkiteToken} onChange={(e) => setBuildkiteToken(e.target.value)} className="h-9 text-[13px]" />
              </div>
              <div className="space-y-2">
                <Label>Tags</Label>
                <Input
                  value={bkTags}
                  onChange={(e) => setBkTags(e.target.value)}
                  placeholder="obelisk, queue=default, docker=true (defaults if empty)"
                  className="h-9 text-[13px]"
                />
              </div>
            </>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={submitting} onClick={submit}>
            {submitting ? "Adding…" : "Add runner"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}