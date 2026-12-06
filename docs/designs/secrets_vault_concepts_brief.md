# Standalone secrets vault (Infisical-style)

* **Author:** hsoni92
* **Date:** 2026-12-06
* **Issue:** [#34](https://github.com/hsoni92/obelisk/issues/34)

## Overview

Ship a **standalone secrets management service** on the Obelisk appliance—**not** a refactor of Obelisk admin credentials, exposure gateways (mail/MCP/OpenRouter), or the encrypted blueprint `secrets.enc` bundle. Operators create **projects** and **environments**, store name → value secrets, and consume them via **HTTP API** (read keys, list with redaction, **download `.env`**).

Obelisk hosts the service (install, health, mirror sync). **Payload secrets are for user apps and workflows**, not for wiring Obelisk’s control plane.

**Organization scope:** single appliance; no multi-tenant SaaS in v1.

## Analysis

### Problem

Operators want Infisical-style project/env secrets on-box without another SaaS. Obelisk already mirrors **control-plane** secrets to a private GitHub repo via an encrypted blueprint bundle (`manifest.json`, `obelisk.public.yaml`, `secrets.enc`). User-app secrets need the same **durability story** without mixing them into blueprint sidecars or tempting plaintext `.env` in git history.

### Resolved storage and DR (author decisions)

| Layer | Role |
| --- | --- |
| **Primary (source of truth)** | Encrypted **SQLite** under `/var/lib/obelisk/vault/` (dirs/files `0700`/`0600`). **Per-value AEAD** at app level (reuse `internal/blueprint/crypto`: Argon2id + XChaCha20-Poly1305 patterns). Cleartext values only in process memory while crypto is unlocked. WAL enabled for local durability. |
| **Off-appliance mirror** | Fourth file in the **same private appliance repo / branch** as the blueprint: **`vault.snap.enc`** — AEAD over a **consistent SQLite snapshot** (not raw `-wal` copy). Same **user-held passphrase** and **`key_id`** as blueprint unlock. |
| **Optional manual export** | Authenticated API to download encrypted snapshot or `.env` for operator-owned storage (CI/USB). Not required for v1 GA if mirror + local disk suffice. |
| **S3 `data/`** | **Not** the primary vault DR path in v1. Service DB dumps stay under `data/<type>/<id>/`. Vault DR rides the GitHub mirror in the chained-import story operators already learn for blueprint. |
| **Passphrase** | **Same as blueprint** — one unlock (`POST /blueprint/unlock`). **No server escrow.** Lost passphrase = lost vault + blueprint secrets (document loudly). |

**Git is not the database:** no live git-backed editing; GitHub is a **verified write-only mirror** like control-plane settings ([github_encrypted_blueprint.md](./github_encrypted_blueprint.md)).

**Amendment to blueprint NG3:** the appliance repo may hold **ciphertext snapshot blobs** (`vault.snap.enc`). It must never hold plaintext SQLite, `.env`, or cleartext secret fields.

### Mirror push reliability (no silent loss)

Secrets are considered **lost for DR** only when **local disk is gone** and there was **never** a successful verified mirror commit containing a decryptable `vault.snap.enc`. A failed Git push must **never** delete or roll back local vault data.

| Rule | Behavior |
| --- | --- |
| Write path | API commits SQLite transaction; return success only after local durability (`fsync` policy). Bump monotonic **`vault_revision`**. |
| Enqueue | Vault mutations call **`VaultSyncer.Enqueue()`** (same debounce/backoff patterns as `internal/blueprint/sync.go`). Config saves also enqueue; **one push pipeline** commits **all four files** together. |
| Snapshot | `sqlite3_backup` or `VACUUM INTO` to temp file under brief read lock — never copy `-wal` alone. Optional zstd compress before AEAD for large vaults. |
| Pack | Encrypt snapshot → `vault.snap.enc`; AAD binds `machine_id`, `generation`, `vault_revision`. **Self-check decrypt** before HTTP push (mirror blueprint pack self-check). |
| Push | Single Git commit: `manifest.json`, `obelisk.public.yaml`, `secrets.enc`, `vault.snap.enc`. Increment shared **`generation`** when bundle content changes. |
| Verify | After push, `Fetch` by commit SHA and decrypt **both** `secrets.enc` and `vault.snap.enc` before marking `synced` or bumping local generation. |
| Failure | Exponential backoff; stay `pending` / `failed` with sanitized `last_push_error`. Local DB unchanged. Optional ring buffer: last N encrypted export files under `/var/lib/obelisk/vault/export/` for corrupt-export recovery. |
| Locked | Local vault may still accept writes if the vault process holds derived key material; **mirror paused** (`push_paused`) until blueprint unlock — same UX as blueprint. |
| Mid-push edits | If `vault_revision` or blueprint content hash changes during push → `errContentChanged` → re-queue (existing syncer pattern). |

**Debounce / rate:** reuse blueprint defaults (e.g. 5s debounce, 15m `MinInterval` for automatic pushes; manual **Push now** unthrottled). Surface **`vault_revision`**, **`sync_status`**, and **`last_push_error`** in admin UI.

### Manifest extension (v1 sketch)

Add to `manifest.json` (cleartext):

* `vault_revision` (int, monotonic)
* `vault_snap_sha256` (hash of snapshot plaintext before AEAD; skip-push optimization)
* Reuse existing `algorithm`, `kdf_*`, `key_id`, `generation`, `machine_id`

`content_sha256` (or successor hash) covers **public yaml + secrets ciphertext + vault snap ciphertext** for coherent bundle identity.

### Crypto and vault runtime

* **Unlock:** Controller derives blueprint key; vault service receives **derived master key** via narrow IPC or only runs API while `Session.Unlocked()` — passphrase never on disk.
* **At rest:** Per-secret ciphertext in SQLite using master key material; snapshot file on disk is already ciphertext-heavy; `vault.snap.enc` adds transport/repo layer with same blueprint key.
* **In transit:** TLS or tailnet-only per Obelisk exposure policy; fail closed on auth.

### Restore / import

On **bootstrap**, **import**, or **`restore/chain`** (extend existing blueprint flows):

1. Pull bundle → unlock (one passphrase).
2. Decrypt `secrets.enc` → apply control — unchanged.
3. If `vault.snap.enc` present: decrypt → **atomic restore** (write temp DB → rename into `/var/lib/obelisk/vault/`) → set local `vault_revision` from manifest → restart `obelisk-vault`.
4. If absent (pre-vault bundles): **empty vault**; import must not fail.
5. Continue S3 `data/` restore and reconcile.

**Conflict:** remote `generation` ahead → **import required** (same as blueprint); never silently overwrite newer GitHub vault with older local.

### Threat model (v1 design targets)

| Threat | Mitigation |
| --- | --- |
| Stolen disk | Per-value AEAD + restrictive permissions; useless without passphrase. |
| Stolen backup blob (`vault.snap.enc` on GitHub) | AEAD + user passphrase; no escrow. |
| Leaked read-scoped API token | Project/env scope; rotation/revoke; audit without values in logs. |
| XSS on admin UI | Same-origin admin session; CSP hygiene; no secret values in DOM persistence beyond intentional copy flows. |
| Leaked GitHub OAuth token | Repo is private; ciphertext only; OAuth cannot decrypt without passphrase. |

### Suggested architecture (service)

* Component: **`obelisk-vault`** — separate process/deployment, own API port (tailnet or exposure policy).
* Data model: `projects` → `environments` → `secrets` (+ `secret_versions` phased).
* Auth: project/env scoped **read tokens** for CI; admin UI uses Obelisk admin session (or vault admin role).
* `.env` export: deterministic key order, optional prefix, dotenv escaping rules.

### Stress points

| Risk | Mitigation |
| --- | --- |
| Large vault → big Git blobs | zstd before AEAD; daily coalesce policy ([blueprint_github_repo_growth_concepts_brief.md](./blueprint_github_repo_growth_concepts_brief.md)) |
| Vault-only changes not mirrored | Dedicated enqueue on vault mutation (not only `obelisk.yaml` saves) |
| Push succeeds but verify fails | Do not advance local generation; retry; local vault untouched |
| SQLite corruption | Atomic restore; local export ring buffer |
| Mixing with blueprint secrets | Separate SQLite DB and `vault.snap.enc`; do not extend `blueprint.Secrets` JSON for user apps |

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Projects, environments, secrets CRUD via API and minimal admin UI.
  * `.env` download endpoint; list endpoints redact values by default.
  * Encrypted SQLite primary store; per-value AEAD; no secrets in logs.
  * **`vault.snap.enc` in appliance repo**; same passphrase as blueprint; unified verified push pipeline.
  * Import/chain restore of vault from bundle; sync status in UI.
  * Project/env scoped API tokens; audit metadata (actor, time).
  * Threat model + OpenAPI + runbook deliverables from issue #34.
* **Out-of-Scope Non-Goals:**
  * Replacing `mail.credentials.json`, gateway tokens, blueprint `Secrets`, or K8s platform secrets.
  * Injecting vault secrets into Obelisk reconcilers in this epic.
  * Public internet exposure by default.
  * Live git-backed secret editing or plaintext `.env` in GitHub history.
  * Server-side passphrase recovery.
  * Multi-tenant SaaS.

## Alternatives Weighed

* **S3-only vault backup under `data/`** — Rejected for v1 primary DR: splits operator mental model; GitHub mirror already required for settings; optional later redundancy only.
* **Separate passphrase for vault** — Rejected by author: one unlock UX; accept shared blast radius at unlock boundary.
* **Stuff vault into `secrets.enc` JSON** — Rejected: unbounded growth; couples user apps to control-plane pack; harder to snapshot SQLite consistently.
* **Git as primary store** — Rejected: latency, conflict model, and issue explicit non-goal.
* **SQLCipher only (no app-level AEAD)** — Deferred: app-level encrypt aligns with blueprint crypto and allows redacted metadata in SQLite cleartext columns if needed.

## Key Decisions & Staging for Next Steps

**Locked (author, 2026-12-06):**

1. Same **blueprint passphrase** and **`key_id`** for `vault.snap.enc`.
2. **Local encrypted SQLite** is authoritative; GitHub mirror via **four-file bundle** and **extended blueprint syncer** (dual enqueue: config + vault).
3. **Verified push** decrypts vault snap before marking synced; failures never truncate local data.
4. **Restore** via blueprint import/chain; missing `vault.snap.enc` → empty vault.

**Still open for design draft:**

* Exact vault API port, Helm chart layout, and exposure routing.
* Version history schema (`secret_versions`) — phase 1.1 vs v1 GA.
* Hashed vs plain API token storage at rest in SQLite.
* Whether vault accepts writes while blueprint locked (recommend: read-only when locked, or pause writes — pick in draft).
* OpenAPI path prefix and token management UX.

**Suggested slices:**

1. EGM draft → `secrets_vault.md` with OpenAPI and CUJ for backup/restore on fresh appliance.
2. Extend `manifest.json` + `Pack`/`Unpack` for optional `vault.snap.enc`; vault snapshot hook from `obelisk-vault`.
3. `obelisk-vault` service: SQLite schema, CRUD, `.env` export, enqueue on mutation.
4. Extend `Syncer` to include vault snapshot in push + verify path.
5. Import/chain restore step + admin UI (vault pages + sync badge).

**Next deliverable:** `/egm-draft` on this brief → full design in `docs/designs/secrets_vault.md`.