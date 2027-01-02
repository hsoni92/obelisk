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

- **Agent token** from your cluster or agent registration settings.
- **Tags** for pipeline `agents` / `tags` blocks. When you leave tags empty in the UI or API, Obelisk registers **`obelisk`**, **`queue=default`**, **`docker=true`**, plus the host architecture (`arm64` / `amd64`). That matches the mounted Docker socket so steps that need Docker (for example `docker: true` in Buildkite) can schedule on the runner.
- **Hooks** (optional): place executable hook scripts on the host at  
  `/var/lib/obelisk/ci-runners/<runner_id>/hooks/`  
  (same path under `OBELISK_LIB_DIR` if set). They are bind-mounted to `/buildkite/hooks` in the official `buildkite/agent` image and survive container recreates (tag changes, token rotation, config updates).
- **Image**: Obelisk pins a specific `buildkite/agent` release (currently v4.x per [version support policy](https://buildkite.com/docs/agent/version-support-policy)). The stock image does **not** include Node, pnpm, or custom tooling. Run UI/tooling builds inside a job Docker image in the pipeline, or maintain a custom agent image (future: optional `image` on the runner spec). After an Obelisk upgrade bumps the pin, the reconciler recreates the runner container on the next apply.

### Private GitHub over HTTPS

For clones that need `GITHUB_TOKEN` or similar, add an **`environment`** (or **`pre-checkout`**) hook under the hooks directory above. Obelisk does not ship repo-specific hooks; follow your pipeline’s documented hook layout (`chmod +x` on the host).

## Persistence

- Agent state: `/var/lib/obelisk/ci-runners/<runner_id>/` (Buildkite agent data under that tree; hooks in `hooks/`).
- Docker socket is mounted for job containers (`/var/run/docker.sock`).
- CI agents execute **arbitrary code** from your CI platform; use a dedicated peer for untrusted repos when possible.

## CLI / config on appliances

The controller reads the live config under `/var/lib/obelisk/obelisk.yaml` when present (blueprint sync). `obelisk ci runners` uses the same resolution via `config.ResolvePath()` when that file exists. Prefer **Admin UI or API** to change runners; hand-editing yaml alone may not recreate containers until the reconciler applies the new spec.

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