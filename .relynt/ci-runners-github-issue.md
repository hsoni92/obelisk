## Summary

Implement **CI Runners** as a new **Workflows → CI Runners** admin surface: self-hosted agents for **GitHub Actions**, **GitLab CI**, and **Buildkite** on the local Obelisk host or on a **paired peer**, with desired state in **per-machine** `obelisk.yaml`, secrets in **`ci.credentials.json`** (encrypted blueprint), and **zero runtime footprint** when the feature is disabled.

**Design brief (source of truth):** [`docs/designs/ci_runners_concepts_brief.md`](https://github.com/hsoni92/obelisk/blob/main/docs/designs/ci_runners_concepts_brief.md)

**Author decisions (locked):**
- Blueprint / desired state **per machine** that runs Docker (not on gateway for peers).
- Host Docker socket is always available; **`workflows.ci_runners.enabled`** gates the feature (no reconciler, no containers when off).
- GitHub: registration token UX + **volume persistence** + optional **PAT** for DR re-register.
- **Single delivery** — all providers, peer proxy, blueprint, UI, tests in one PR (no phased rollout).

---

## Acceptance criteria

- [ ] Fresh install: `workflows.ci_runners.enabled` defaults **false**; no CI containers or background CI goroutines.
- [ ] Enabling the feature starts reconciler; disabling **stops and removes** all Obelisk-managed CI containers (volumes under `/var/lib/obelisk/ci-runners/<id>/` retained).
- [ ] Operator can add/edit/delete runners for **github**, **gitlab**, **buildkite** on **local** host.
- [ ] **Gateway** can list aggregated runners (local + admitted peers) and CRUD on peer via `?peer_id=` proxy (same semantics as Deployments).
- [ ] Runner config + non-secret fields survive blueprint push/import; tokens in `secrets.enc` via extended `Secrets.CI`.
- [ ] Each runner mounts **`/var/run/docker.sock`** for containerized jobs.
- [ ] UI shows copy-paste snippets (`runs-on`, GitLab tags, Buildkite tags) and human-readable status.
- [ ] `make ci` passes; new Go tests for validation, reconciler (fake docker), admin API; install smoke for default-disabled gate.

---

## Architecture

```text
obelisk.yaml (ci_runners[], workflows.ci_runners.enabled)
        +
ci.credentials.json → secrets.enc (blueprint)
        ↓
internal/ci/reconciler.go  →  Docker (obelisk-ci-<id> containers)
        ↓
admin API + web/admin Workflows UI
        ↓ (gateway)
peer admin proxy (?peer_id=)  →  peer machine reconciler
```

**Do not** store CI runners in `deployments.json` or the Deployments UI. Reuse `deployments.DockerRunner` / `CLIDockerRunner` only as a library.

**Container conventions:**
- Name: `obelisk-ci-<runner_id>` (runner id validated `[a-z][a-z0-9-]{0,62}`)
- Labels: `obelisk.managed=ci-runner`, `obelisk.ci_runner.id=<id>`, `obelisk.ci_runner.provider=<provider>`
- Volumes:
  - Host `/var/lib/obelisk/ci-runners/<id>` → provider-specific work/config path
  - Host `/var/run/docker.sock` → `/var/run/docker.sock`
- Restart policy: `unless-stopped` while feature enabled and runner `enabled: true`

---

## Detailed implementation plan

### 1. Schema & public types

| File | Action | Details |
| --- | --- | --- |
| `pkg/obelisk/workflows.go` | **Create** | `Workflows{CIRunners CIRunnersFeature}`, `CIRunnersFeature{Enabled bool}`, `CIRunner` struct (id, provider, enabled, labels, gitlab_url, tags, buildkite_tags, resources, vault_env, extra_env). Constants for providers and status strings. |
| `pkg/obelisk/spec.go` | **Modify** | Add `Workflows Workflows`, `CIRunners []CIRunner` fields. `DefaultSpec()`: `Workflows.CIRunners.Enabled=false`, empty slice. |
| `pkg/obelisk/workflows.go` | | `NormalizeWorkflows`, `NormalizeCIRunners`, `ValidateCIRunner`, `ValidateCIRunners` (unique ids, provider enum, label/tag rules). |
| `pkg/obelisk/workflows_test.go` | **Create** | Validation cases: duplicate id, invalid provider, empty id, GitLab without URL, etc. |
| `schemas/obelisk.yaml.schema.json` | **Modify** | `workflows.ci_runners.enabled`, `ci_runners[]` items with conditional required fields per provider. |
| `install/obelisk.yaml.example` | **Modify** | Commented example for `workflows` + `ci_runners`. |

### 2. Blueprint secrets

| File | Action | Details |
| --- | --- | --- |
| `internal/ci/credentials.go` | **Create** | `credentialsFile = "ci.credentials.json"`. Struct: per-runner `registration_token`, `github_url`, `github_pat`, `gitlab_token`, `buildkite_agent_token`. Load/Save beside config (mode 0600), atomic write. |
| `internal/blueprint/bundle.go` | **Modify** | Add `CI json.RawMessage` to `Secrets`. |
| `internal/blueprint/sidecars.go` | **Modify** | `CollectSecrets`: marshal CI creds; `WriteSidecars`: restore. |
| `internal/adminapi/access_key_delete_test.go` or blueprint tests | **Modify** | Extend fixtures if integration tests enumerate sidecars. |

### 3. Provider logic & GitHub PAT

| File | Action | Details |
| --- | --- | --- |
| `internal/ci/templates.go` | **Create** | Pinned image digests per provider/arch (amd64/arm64); construct env slice, volume mounts, entrypoint/cmd. |
| `internal/ci/github.go` | **Create** | `CreateRegistrationToken(ctx, pat, repoURL)` via GitHub REST (`POST /repos/{owner}/{repo}/actions/runners/registration-token` or org equivalent). Used when volume missing but PAT present. |
| `internal/ci/gitlab.go` | **Create** | Render `config.toml` fragment (docker executor, socket path). One-shot register via `gitlab-runner register` in container bootstrap or host `docker run` init container pattern (implement as reconciler-driven exec). |
| `internal/ci/buildkite.go` | **Create** | Env: `BUILDKITE_AGENT_TOKEN`, tags from spec. |
| `internal/ci/env.go` | **Create** | Merge `vault_env` + `extra_env` using same `secret_ref` format as deployments (`project/env/name`). |

### 4. Reconciler (core)

| File | Action | Details |
| --- | --- | --- |
| `internal/ci/reconciler.go` | **Create** | `Reconciler{ConfigPath, Docker, Resolver, Log}`. `Run(ctx, spec, creds)` on interval from controller. Per runner: pull image, create/recreate container on drift, teardown on delete/disable. `TeardownAll(ctx)` on feature disable. |
| `internal/ci/status.go` | **Create** | Map docker state + provider probes to API status (`connected`, `registering`, `authentication_required`, etc.). |
| `internal/deployments/docker.go` | **Modify** (if needed) | Support docker.sock bind via `VolumeMount` or `Binds`. |
| `internal/deployments/reaper.go` | **Modify** | Ignore containers with label `obelisk.managed=ci-runner`. |
| `cmd/obelisk-controller/main.go` | **Modify** | Start CI reconciler only when `spec.Workflows.CIRunners.Enabled`; teardown when disabled. |

### 5. Admin API

| File | Action | Details |
| --- | --- | --- |
| `internal/adminapi/ci_runners.go` | **Create** | CRUD + feature endpoints (see below). |
| `internal/adminapi/server.go` | **Modify** | Register routes. |

**Routes:**

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/v1/ci-runners` | List local + merged peer runners (gateway). |
| `GET` | `/api/v1/ci-runners/{id}` | Detail + runtime status. |
| `POST` | `/api/v1/ci-runners` | Create runner (spec fields + secrets). |
| `PATCH` | `/api/v1/ci-runners/{id}` | Update labels/tags/enabled/resources; rotate secrets. |
| `DELETE` | `/api/v1/ci-runners/{id}` | Remove from spec, stop container; optional `purge_volume`. |
| `GET` | `/api/v1/ci-runners/{id}/logs` | Docker logs (redact tokens). |
| `POST` | `/api/v1/ci-runners/{id}/reauthenticate` | New token; re-register. |
| `GET` | `/api/v1/workflows/ci-runners` | Feature flag + summary. |
| `PATCH` | `/api/v1/workflows/ci-runners` | `{ "enabled": true/false }`. |

**Peer proxy:** `proxyCIRunnerToPeerIfRequested` mirroring `internal/adminapi/deployments.go` (`?peer_id=` on all routes).

### 6. Admin UI

| File | Action | Details |
| --- | --- | --- |
| `web/admin/lib/nav.ts` | **Modify** | `ci-runners` nav id, `/workflows/ci-runners`. |
| `web/admin/lib/console-nav.ts` | **Modify** | New **Workflows** group with **CI Runners** item. |
| `web/admin/app/(console)/workflows/ci-runners/page.tsx` | **Create** | List, enable banner, peer/local labels. |
| `web/admin/components/workflows/ci-runners/*` | **Create** | `enable-panel`, `add-runner-dialog`, `runner-sheet`, `snippets`, `types`. Radix Select only. |
| Peer patterns | | From `new-deployment-dialog.tsx` (`peer_id` query). |

### 7. CLI (recommended)

| File | Action | Details |
| --- | --- | --- |
| `cmd/obelisk/ci_cmd.go` | **Create** | `obelisk ci runners list|enable|disable` for parity/debug. |

### 8. Docs & tests

| File | Action | Details |
| --- | --- | --- |
| `docs/runbooks/ci-runners.md` | **Create** | Operator runbook. |
| `internal/ci/reconciler_test.go` | **Create** | Fake docker runner. |
| `internal/adminapi/ci_runners_test.go` | **Create** | API + feature gate. |
| `tests/install/ci-runners-default-disabled.sh` | **Create** | Default spec assertion. |

### 9. Migration

- Missing `workflows` → normalize to `enabled: false`.
- No secrets on `CIRunner` struct in yaml (sidecar only).

---

## Provider-specific notes

### GitHub Actions
- v1: **repo-level** runners (document org-level follow-up if PAT scopes insufficient).
- Labels → runner labels; optional PAT for DR token minting.

### GitLab CI
- `gitlab_url` required; docker executor with socket in `config.toml` on persistent volume.

### Buildkite
- Agent token in sidecar; tags from `buildkite_tags`.

---

## Out of scope

OAuth login, k8s executors, autoscaling, inbound routes, MCP proxies, gateway-stored peer runner spec.

---

## Manual test plan

1. Local GitHub runner → workflow runs.
2. Disable feature → container removed → re-enable.
3. Gateway manages peer runner; list + logs via proxy.
4. Blueprint restore without volume → re-auth / PAT path.
5. GitLab + Buildkite smoke job.