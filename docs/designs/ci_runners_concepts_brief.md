# CI Runners (GitHub Actions, GitLab CI, Buildkite)

* **Author:** hsoni92
* **Date:** 2026-01-02
* **Status:** Proposed (single delivery — full end-to-end)
* **Issue:** [#166](https://github.com/hsoni92/obelisk/issues/166)

--------------------------------------------------------------------------------

## Overview

Obelisk operators want **self-hosted CI agents** on the appliance they already trust: same encrypted blueprint, same admin UI, optional **gateway-managed peers** on the tailnet. Today they must hand-install `actions-runner`, `gitlab-runner`, or `buildkite-agent`, wire Docker, and keep tokens outside the DR story.

**CI Runners** adds a **Workflows** area in admin: enable the feature once, add runners for **GitHub Actions**, **GitLab CI**, or **Buildkite**, pick **this machine** or a **paired peer**, paste credentials once. Desired state lives in **`obelisk.yaml`** (per machine); registration tokens and optional GitHub PATs live in **`ci.credentials.json`** inside the encrypted blueprint bundle (`secrets.enc`).

Runners are **long-lived Docker containers** on the host (not k3s workloads). They use the host **Docker socket** for job containers (always available on the appliance; not a separate operator toggle). When **`workflows.ci_runners.enabled`** is `false`, Obelisk allocates **no** CI reconciler goroutines, polls, or containers.

### Glossary

| Term | Definition |
| --- | --- |
| **Workflows** | New top-level admin nav group; v1 contains **CI Runners** only. |
| **CI runner** | One declared agent (`ci_runners[]` entry) backed by one managed container on the machine that owns the blueprint branch. |
| **Per-machine blueprint** | Runner spec and secrets sync on the **`machine-<id>`** branch of the appliance that runs Docker; the gateway does not store peer runner secrets in its own blueprint. |
| **Gateway proxy** | Gateway admin UI calls peer APIs with `?peer_id=` (same pattern as Deployments). |

## The Problem

1. **Friction:** Each CI platform has different install, register, and upgrade steps; nothing is unified on Obelisk.
2. **DR gap:** Runner tokens and config often live only on disk outside `secrets.enc`.
3. **Fleet placement:** Operators want heavy jobs on a home peer and light jobs on the VPS, but one admin surface (typically the gateway).
4. **Resource hygiene:** CI must not consume CPU/RAM when the operator is not using it.

## Goals

* **G1 — Feature gate:** `workflows.ci_runners.enabled` defaults `false`; when off, zero CI containers and no background CI work.
* **G2 — Three providers in one wizard:** GitHub Actions, GitLab CI, Buildkite — same UX shape (provider → credentials → labels/tags → host).
* **G3 — Per-machine declarative state:** `ci_runners[]` in `obelisk.yaml`; secrets in `ci.credentials.json`; blueprint pack/unpack like mail/MCP/OpenRouter.
* **G4 — Docker job isolation:** Mount host `/var/run/docker.sock` into agent containers (documented risk); v1 executors: GitHub container jobs, GitLab **docker** executor, Buildkite agent with Docker hook support.
* **G5 — Peer placement:** From gateway UI, create/edit/delete runners on an admitted peer via existing peer admin proxy; list aggregates local + reachable peers.
* **G6 — Convenient GitHub DR:** Persist runner identity under `/var/lib/obelisk/ci-runners/<id>/`; optional **PAT** in sidecar to mint registration tokens after volume loss.
* **G7 — Vault env injection:** Optional `vault_env` + extra env vars with `secret_ref` (same `project/env/name` format as Deployments).
* **G8 — Operator copy-paste:** UI snippets for `runs-on`, GitLab tags, Buildkite `tags:` after save.
* **G9 — Health plain language:** States such as `connected`, `registering`, `waiting_for_jobs`, `authentication_required`, `peer_unreachable`, `docker_unavailable`.

## Non-Goals

* **NG1 — CI “gateway” HTTP proxy** (unlike mail/OpenRouter).
* **NG2 — Kubernetes / shell / custom executors** in v1.
* **NG3 — Runner autoscaling pools or queue depth management.
* **NG4 — OAuth “Sign in with GitHub/GitLab”** in v1 (paste token / PAT optional).
* **NG5 — Storing peer runner desired state on the gateway blueprint** (peer machine branch only).
* **NG6 — Surfacing CI runners as generic Deployments rows** (separate Workflows UI; internal Docker only).
* **NG7 — Inbound ports** for CI (agents are outbound-only).

## Resolved decisions (author)

| ID | Decision |
| --- | --- |
| **D1 — Blueprint ownership** | **Per machine** that runs the agent container. |
| **D2 — Docker socket** | Capability always present; **feature** gated by `workflows.ci_runners.enabled`. |
| **D3 — GitHub tokens** | Registration token for first setup; **volume persistence** for restarts; optional **PAT** for automatic re-registration after DR; clear UI when re-auth is needed. |
| **D4 — Navigation** | New top-level **Workflows → CI Runners** (not under Deployments). |
| **D5 — Delivery** | **Single end-to-end release** (all providers + peer + blueprint + UI + tests); no phased GA. |

## Critical User Journeys (CUJs)

### CUJ 1: Enable CI Runners on a local machine

* **Given:** Obelisk running with Docker available; feature disabled.
* **When:** Operator opens **Workflows → CI Runners**, toggles **Enable CI Runners**.
* **Then:** `workflows.ci_runners.enabled: true` saved, blueprint push enqueued, CI reconciler starts; page shows empty list and **Add runner**.

### CUJ 2: Add GitHub Actions runner on a peer from gateway

* **Given:** Gateway admitted local peer `kitchen`; feature enabled on peer (operator enabled on peer first, or gateway prompts to enable on peer when adding remote runner).
* **When:** On gateway, **Add runner** → GitHub → target **kitchen** → paste repo registration token → labels `self-hosted, obelisk, linux, arm64`.
* **Then:** Peer writes peer yaml/sidecar; peer starts container; gateway list shows **Remote · kitchen** with healthy status; snippet shows `runs-on: [self-hosted, obelisk, linux, arm64]`.

### CUJ 3: Disable feature reclaims resources

* **Given:** Two runners running.
* **When:** Operator disables **CI Runners** globally.
* **Then:** Reconciler stops and removes managed CI containers; keeps `/var/lib/obelisk/ci-runners/*` volumes by default; no CI poll loop until re-enabled.

### CUJ 4: Blueprint restore on new disk

* **Given:** Machine reclaimed from blueprint; CI volumes empty.
* **When:** Operator unlocks blueprint; runners show `authentication_required`.
* **Then:** Operator pastes new registration token **or** relies on optional PAT to auto-register; runners return to `connected` without editing yaml labels.

### CUJ 5: GitLab docker executor on VPS

* **Given:** Feature enabled on VPS.
* **When:** Operator adds GitLab runner with instance URL and auth token, tags `obelisk,docker`.
* **Then:** Container runs `gitlab-runner` with generated `config.toml` on persisted volume; jobs use Docker via mounted socket.

## Technical Plan (Architecture)

### Design principles

1. **Declarative + sidecar** (mail gateway pattern): public fields in `obelisk.yaml`; tokens in `ci.credentials.json` (mode `0600`); `CollectSecrets` / `WriteSidecars` extend blueprint `Secrets.CI`.
2. **Dedicated reconciler** (`internal/cirunners/`): not stored in `deployments.json`; deterministic container names `obelisk-ci-<runner_id>`; labels `obelisk.managed=ci-runner`, `obelisk.ci_runner.id=<id>`.
3. **Shared Docker runner**: reuse `deployments.CLIDockerRunner` (or interface) for pull/run/logs; extend `Run()` usage with socket bind mount constant `ObeliskDockerSocketMount`.
4. **Zero cost when disabled**: `cmd/obelisk-controller` starts `cirunners.Reconciler` only when `spec.Workflows.CIRunners.Enabled`; disabling triggers one-shot teardown.
5. **Peer control plane**: mirror `internal/adminapi/deployments.go` — `proxyCIRunnerToPeerIfRequested`, aggregated `GET /api/v1/ci-runners`.

### Logical components

| Component | Responsibility |
| --- | --- |
| **`pkg/obelisk/workflows.go`** | `Workflows`, `CIRunnersFeature`, `CIRunner` types; normalize, validate, redact |
| **`internal/ci/credentials.go`** | Load/save `ci.credentials.json` |
| **`internal/ci/github.go`** | Optional PAT → registration token via GitHub REST |
| **`internal/ci/templates.go`** | Pinned image refs, env vars, entrypoints per provider |
| **`internal/ci/reconciler.go`** | Diff spec vs actual containers; register/configure; status |
| **`internal/adminapi/ci_runners.go`** | CRUD, enable feature, logs, reauth, peer aggregation |
| **`web/admin/app/(console)/workflows/ci-runners/`** | List, enable banner, add/edit dialogs |
| **`web/admin/lib/nav.ts`**, **`console-nav.ts`** | Workflows group + `ci-runners` route |
| **`schemas/obelisk.yaml.schema.json`** | `workflows`, `ci_runners` |
| **`docs/runbooks/ci-runners.md`** | Operator runbook |

### Spec shape (sketch)

```yaml
workflows:
  ci_runners:
    enabled: true

ci_runners:
  - id: gha-main
    provider: github   # github | gitlab | buildkite
    enabled: true
    labels: [self-hosted, obelisk, linux, arm64]
  - id: gl-docker
    provider: gitlab
    enabled: true
    gitlab_url: https://gitlab.com
    tags: [obelisk, docker]
  - id: bk-agent
    provider: buildkite
    enabled: true
    buildkite_tags: [obelisk, queue=default, docker=true]
    resources:
      memory_mb: 4096
      cpus: 2
    vault_env:
      project: myapp
      environment: ci
    extra_env:
      - key: FOO
        value: bar
      - key: SECRET
        secret_ref: myapp/ci/api_key
```

### Provider implementation notes

| Provider | Image (pinned digest in code, updated by maintainer releases) | Registration |
| --- | --- | --- |
| **GitHub** | e.g. `ghcr.io/actions/actions-runner` or maintained `myoung34/github-runner` with documented tag pin | `RUNNER_TOKEN` / `config.sh` flow; labels from spec |
| **GitLab** | `gitlab/gitlab-runner:<pin>` | `gitlab-runner register` non-interactive once; `config.toml` on volume |
| **Buildkite** | `buildkite/agent:<pin>` | `BUILDKITE_AGENT_TOKEN`; default tags include `queue=default` and `docker=true`; host `hooks/` → `/buildkite/hooks` |

All mounts:

* `/var/lib/obelisk/ci-runners/<id>/` → provider workdir (GitHub `/runner`, GitLab `/etc/gitlab-runner`, Buildkite `/var/lib/buildkite-agent`)
* Buildkite only: `.../hooks/` → `/buildkite/hooks` (operator-managed hook scripts)
* `/var/run/docker.sock` → `/var/run/docker.sock` (read-write)

### GitHub token convenience (D3)

| Event | Behavior |
| --- | --- |
| First create | Require registration token in API/UI; store in sidecar until register succeeds |
| Container restart | Use files on work volume; do not re-prompt |
| Spec label change | Update runner labels without full re-register when provider API allows |
| Volume lost + PAT set | Call GitHub API to create registration token; register; clear one-time token from memory |
| Volume lost + no PAT | Status `authentication_required`; operator pastes token in UI |

### Gateway / peer

* **List:** `GET /api/v1/ci-runners` returns `{ runners: [{ ...CIRunnerView, remote, peer_id, peer_name }] }`.
* **Mutations:** `POST/PATCH/DELETE /api/v1/ci-runners[...]?peer_id=` proxied like deployments.
* **Enable on peer:** `PATCH /api/v1/workflows/ci-runners` with `peer_id` or nested route `PATCH /api/v1/ci-runners/feature`.
* Peer secrets never copied to gateway `secrets.enc`.

### Security

* Document that CI runners execute **arbitrary code** from the CI platform; recommend dedicated peer for untrusted repos.
* Docker socket mount is high privilege; expected for containerized jobs.
* Logs API must redact tokens (same rules as deployment logs).
* Peer proxy requires admitted peer + token hash header (existing peer auth).

## Alternatives considered

| Alternative | Rejected because |
| --- | --- |
| **Generic Deployments templates only** | Does not meet “saved in blueprint like other flows” or dedicated simple UX. |
| **k3s Job per CI job** | Wrong operational model for persistent agents; heavy. |
| **Gateway-stored peer runner spec** | Violates per-machine blueprint and fencing story. |
| **Separate socket enable flag** | Author: socket always available; feature flag is enough. |

## Testing & acceptance

* **Unit:** `pkg/obelisk` validation; `internal/ci` reconciler with fake `DockerRunner`; GitHub token helper with httptest.
* **Integration:** `internal/adminapi/ci_runners_test.go` — CRUD, feature disable tears down, peer proxy mock.
* **Install smoke:** `tests/install/ci-runners-feature-gate.sh` — disabled by default; enable does not break `make ci`.
* **Manual:** Register runner against test repo/org; run minimal workflow; verify from gateway UI on peer.

## References

* [peer_gateway.md](./peer_gateway.md) — peer proxy, no peer secrets on gateway blueprint
* [github_encrypted_blueprint.md](./github_encrypted_blueprint.md) — `secrets.enc` bundle
* [secrets_vault_openbao_compat.md](./secrets_vault_openbao_compat.md) — `secret_ref` env resolution
* [mail_gateway.md](./mail_gateway.md) — three-layer metadata / sidecar / reconciler pattern
* Deployments peer proxy — `internal/adminapi/deployments.go`