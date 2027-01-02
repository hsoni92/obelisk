# CI Runners

Self-hosted **GitHub Actions**, **GitLab CI**, and **Buildkite** agents managed by Obelisk on the host Docker daemon (or on a **paired peer** from the gateway UI).

## Enable

1. Admin → **Workflows → CI Runners**.
2. Turn **Enable CI Runners** on (writes `workflows.ci_runners.enabled` to `obelisk.yaml` and starts the reconciler).
3. When disabled, all Obelisk-managed agent containers are stopped and no background CI work runs.

## Add a runner

1. **Add runner** → pick provider.
2. On a **gateway**, choose **This machine** or a paired peer (runner desired state lives on the machine that runs Docker).
3. Paste provider credentials (stored in `ci.credentials.json`, included in encrypted blueprint `secrets.enc`).

### GitHub Actions

- **Scope** — repository (`https://github.com/org/repo`) or organization (`https://github.com/org`)
- Set `github_scope: org` in yaml or pick **Organization** in the wizard
- **Registration token** from repo **Settings → Actions → Runners**
- Optional **GitHub PAT** for automatic re-registration after volume loss (DR)

Workflow snippet:

```yaml
runs-on: [self-hosted, obelisk, linux, arm64]
```

### GitLab CI

- **GitLab URL** (default `https://gitlab.com`)
- **Runner registration token** from project/group CI settings
- Docker executor with host socket (for container jobs)

### Buildkite

- **Agent token** from agent registration
- **Tags** for pipeline `agents` blocks

## Persistence

- Agent state: `/var/lib/obelisk/ci-runners/<runner_id>/`
- Docker socket is mounted for job containers (`/var/run/docker.sock`).
- CI agents execute **arbitrary code** from your CI platform; use a dedicated peer for untrusted repos when possible.

## Blueprint

Non-secret fields: `ci_runners[]` in public yaml. Tokens: `ci.credentials.json` → `secrets.enc`. Per-machine branch only (peer runners are not stored on the gateway blueprint).

## API

| Method | Path |
| --- | --- |
| `GET/PATCH` | `/api/v1/workflows/ci-runners` |
| `GET/POST` | `/api/v1/ci-runners` |
| `GET/PATCH/DELETE` | `/api/v1/ci-runners/{id}` |
| `GET` | `/api/v1/ci-runners/{id}/logs` |
| `POST` | `/api/v1/ci-runners/{id}/reauthenticate` |

Gateway peer operations: append `?peer_id=<peer>` (same as Deployments).