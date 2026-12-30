# Machine Naming & Safe Blueprint Reclaim

- **Status:** Proposed
- **Date:** 2026-12-30
- **Related:** [multi_machine_blueprint.md](./multi_machine_blueprint.md), [github_encrypted_blueprint.md](./github_encrypted_blueprint.md), [peer_gateway.md](./peer_gateway.md)

## 1. Problem Statement

Today, Obelisk machines are identified almost exclusively by their generated `machine_id` (and occasionally OS hostname on the gateway). Two operator pain points follow:

1. **No human-readable machine name in the blueprint.** On a gateway with multiple paired peers, operators have to map opaque `machine_id` strings or generic VPS hostnames (`ubuntu-s-2vcpu-4gb-nyc1`) back to which appliance is which.
2. **Fresh installs can only mint a new `machine_id`.** When a VPS dies or is replaced, bringing up a new machine against the *same* existing blueprint branch (`machine-<id>`) should be a fast dropdown selection during onboarding—without accidentally hijacking a blueprint that is still actively used by another live machine (which would cause double pushes and split-brain history).

## 2. Goals & Non-Goals

### Goals
- Add a mutable, human-readable `machine_name` stored in the blueprint spec (`obelisk.yaml`), visible everywhere (local admin UI, gateway peers UI, pairing requests, exposure targets, blueprint selector).
- Keep `machine_id` immutable as the primary key (branch name `machine-<id>`, peer key, S3/bucket identity).
- Use `machine_name || machine_id` consistently as the display label everywhere.
- Allow fresh installs to select and reclaim an existing `machine-<id>` blueprint from a dropdown (showing `<machine_name> · <machine_id>` and claim status).
- Prevent accidental double-pushes and split-brain using a **Git-backed lease + monotonic fencing epoch** (no external coordination server required).
- Provide a deliberate, audited **Force Takeover** escape hatch for dead VPSs whose lease has not yet expired.

### Non-Goals
- Renaming `machine-<id>` Git branches when `machine_name` changes.
- Replacing S3/volume data backup & restore (blueprint reclaim restores control-plane config/spec; data volumes remain separate).
- Running an external lock service (etcd/Redis/hosted control plane).

---

## 3. Architecture & Data Model

### 3.1 Machine Name in `obelisk.yaml`

Extend `spec.Machine` in `pkg/obelisk/machine.go` (and `pkg/obelisk/spec.go` if applicable):

```yaml
machine:
  id: "a1b2c3d4..."      # immutable, branch key: machine-<id>
  name: "prod-eu-1"      # optional, mutable human-readable display name
```

- **Validation:** Trim whitespace; allow UTF-8 printable chars or conservative `[a-zA-Z0-9 ._-]{1,64}` (no newlines/control chars). Empty string is valid and triggers fallback to `machine_id`.
- **Helper:** Add `DisplayName() string` on `Machine` (or `obelisk.MachineDisplayName(spec)`):
  ```go
  func MachineDisplayName(s Spec) string {
      if n := strings.TrimSpace(s.Machine.Name); n != "" {
          return n
      }
      return strings.TrimSpace(s.Machine.ID)
  }
  ```
- **Uniqueness:** Duplicate `machine.name` across different `machine_id`s is allowed (with a soft warning in UI). Dropdowns and tables disambiguate using a short `machine_id` suffix (e.g. `prod-eu-1 · a1b2c3`).
- **Backups unchanged:** `Spec.BackupBucketName()` stays bound to `machine.id` (`pkg/obelisk/machine.go`). Renaming `machine.name` never renames or orphans backup buckets.
- **Visibility before decryption:** `machine.name` is treated as **non-secret metadata** and mirrored unencrypted in the machine's lease record (and/or unencrypted `manifest.json` on `machine-<id>`) so the onboarding dropdown can show human-readable names *before* the user enters the blueprint passphrase.

### 3.2 Propagation to Gateway (`PeerIdentity` & `PeerRecord`)

- In `internal/peer/types.go`:
  - Add `MachineName string \`json:"machine_name,omitempty"\`` to `PeerIdentity`.
  - Add `InstanceID string \`json:"instance_id,omitempty"\`` to `PeerIdentity` (used for takeover detection/continuity).
- In `internal/peer/identity.go`:
  - Populate `id.MachineName = strings.TrimSpace(spec.Machine.Name)` in `CollectIdentity(spec)`.
  - Populate `id.InstanceID` from the local installation-scoped state file (never stored in the Git blueprint).
- On the gateway (`internal/peer/registry.go`):
  - Store the latest `Identity.MachineName` on `PeerRecord` upon every `AdvertiseRequest`.
  - Preserve `Hostname` as secondary metadata (OS hostname).
  - Admin UI displays `peer.identity.machine_name || peer.machine_id || peer.id`.

### 3.3 Installation Identity (`instance_id`)

Each Obelisk installation generates a random UUID `instance_id` on first boot and persists it **locally only** (e.g. alongside local runtime state, outside `obelisk.yaml` and outside blueprint bundles):
- Two machines sharing the same `machine_id` (e.g., an old VPS that came back online after failover and a new replacement VPS) **always** have distinct `instance_id`s.

### 3.4 Git-Backed Lease & Fencing Epoch

To avoid polluting `machine-<id>` commit history **and** avoid cross-machine push contention between unrelated appliances, store **one lease ref/branch per machine** in the same blueprint repository:

- **Branch/ref:** `lease-<machine_id>` (single-file orphan branch) containing `lease.json`.
  *(Never share a single `obelisk-leases` branch across all machines — two unrelated machines heartbeating concurrently would cause non-fast-forward Git push collisions.)*
- **Schema (`lease.json` on `lease-<machine_id>`):**
  ```json
  {
    "machine_id": "a1b2c3d4",
    "machine_name": "prod-eu-1",
    "instance_id": "9f8e7d6c-5b4a-4321-8765-0123456789ab",
    "epoch": 4,
    "hostname": "vps-eu-new",
    "last_seen": "2026-12-30T06:55:00Z",
    "ttl_seconds": 900,
    "released": false
  }
  ```

#### Lease States
| State | Condition | Onboarding UI |
|---|---|---|
| **Active** | Lease exists, `released != true`, `now - last_seen < ttl_seconds`, `instance_id != local` | Disabled by default (`Active on <hostname>, seen <ago>`) |
| **Idle / Available** | Lease exists and (`released == true` or `now - last_seen >= ttl_seconds`) | Selectable (`Released` or `Last seen <ago>`) |
| **Unclaimed / Legacy** | No `lease-<machine_id>` branch exists for `machine-<id>` | Selectable with info badge (`No active lease`) |

#### Fencing Protocol
1. **Heartbeat (running machine):**
   - Periodically (default every **300s / 5 min**, with jitter; `ttl_seconds: 900` / 15 min) refresh `lease.json` on `lease-<machine_id>` with updated `last_seen` and `machine_name`. This keeps GitHub API/commit churn low (~288 commits/day vs 720 at 120s).
   - Before writing, check remote `epoch` and `instance_id`. If `remote.epoch > local.epoch` (or `remote.instance_id != local.instance_id` with `>= epoch`), **this machine is fenced**.
2. **Pre-push check (every blueprint push):**
   - Fetch `lease.json` from `lease-<machine_id>` before pushing to `machine-<id>`.
   - If fenced (`remote.epoch > local.epoch` or different `instance_id`), **abort the push immediately**, set local blueprint sync status to `fenced`, and show an admin banner:
     > *"This blueprint was taken over by another machine (`<hostname>`, epoch `<N>`). Blueprint sync is paused to prevent conflicts."*
   - Never auto-resume without explicit operator action (either **Re-claim**, which calls `ClaimLease(..., force: true)` to bump `epoch`, or switching to a new `machine_id`).
3. **Claiming an existing blueprint (fresh install):**
   - Check remote lease:
     - If **Active** and not `force_takeover`: reject with `ErrBlueprintLeaseActive`.
     - If **Idle**, **Legacy**, or `force_takeover == true`: set `newEpoch = remote.epoch + 1`, set `released = false`, write `lease.json` with our `instance_id`, and push **non-force** (`--force` is forbidden so GitHub rejects concurrent races).
   - If the push is rejected (non-fast-forward race), re-read the lease and return `ErrBlueprintLeaseConflict`.
4. **Voluntary release (`ReleaseLease`):**
   - On graceful uninstall (`obelisk uninstall`) or an explicit "Release blueprint" action in settings, write `released: true` to `lease-<machine_id>` so a replacement VPS can claim it immediately without waiting for TTL or using Force Takeover.
5. **Gateway Cross-Check (optional secondary signal):**
   - When the new machine knows or pairs with a gateway that reports `machine_id` as `Reachable: true` / `TunnelConnected: true`, surface a warning even if the Git lease looks stale.

---

## 4. Onboarding Flow (Reclaim Existing Blueprint)

Once the user connects their GitHub blueprint repo during onboarding:

1. **Mode selection:**
   - **Create new machine** (default): Mint new `machine_id`, optional `machine_name` input → push new `machine-<id>` branch + initial lease (`epoch: 1`).
   - **Use existing blueprint**: Load `machine-*` branches + corresponding `lease-<machine_id>` metadata.
2. **Blueprint dropdown (`web/admin`):**
   - Use design-system Radix `Select` from `@/components/ui/select` (never native `<select>`).
   - Display each item as: `<machine_name || machine_id>` + short ID + lease status badge (`Available` / `Active` / `Legacy`).
   - Disable `Active` items by default.
3. **Force Takeover (explicit escape hatch):**
   - Behind a secondary action on an `Active` item for dead-VPS scenarios where the operator cannot wait for TTL expiration.
   - Opens a Radix `Dialog` requiring the operator to type the `machine_name` (or `machine_id`) to confirm.
   - Bumps `epoch`, writes lease, and warns that the previous machine will be fenced if it ever reconnects.
4. **Hydration:**
   - Pull the selected `machine-<id>` branch, decrypt with the user's blueprint passphrase, persist `machine.id` + `machine.name`, acquire lease, and proceed through standard apply/bring-up.

---

## 5. Edge Cases & Mitigations

| Edge Case | Risk | Mitigation |
|---|---|---|
| **Old VPS wakes up after failover** | Double-push / corrupted `machine-<id>` history | Fencing epoch: old VPS sees `remote.epoch > local.epoch`, pauses pushes, shows fenced banner. |
| **Two fresh installs claim at the exact same second** | Both think lease is idle | Non-force push to `obelisk-leases`; Git rejects the loser cleanly with `ErrBlueprintLeaseConflict`. |
| **Clock skew between VPSs** | Premature expiry or stuck active state | Modest TTL (default `300s`, heartbeat every `120s`); conflict safety relies on Git push ordering + monotonic `epoch`, not wall clock alone. |
| **Gateway route hijacking** | Attacker knowing `machine_id` steals live peer routes | Gateway compares `instance_id` on `AdvertiseRequest`; a changed `instance_id` requires re-approval (or explicit takeover approval) before issuing a new peer token. |
| **Blueprint has no `machine_name` (legacy)** | Blank labels in UI | Fallback `machine_name || machine_id` everywhere; allow setting `machine_name` anytime in Settings. |
| **GitHub API unreachable during heartbeat** | False fencing | Transient network errors never trigger `fenced` state — only a successfully fetched lease with a different `instance_id` / higher `epoch` fences a node. |
| **Local state not in Git** | Tailscale identity / DB volumes missing after reclaim | Onboarding summary clearly states what was restored (blueprint spec/config) vs what must be re-bound or restored from backups. |

---

## 6. Complete Implementation Plan

### Phase 1: Machine Name in Spec & Gateway Peers
1. **`pkg/obelisk/machine.go` (and `spec.go`):**
   - Add `Name string \`yaml:"name,omitempty" json:"name,omitempty"\`` to `Machine`.
   - Add `ValidateMachineName(name string) error` and `MachineDisplayName(spec Spec) string`.
   - Unit tests for validation and fallback behavior.
2. **`internal/peer/types.go` & `internal/peer/identity.go`:**
   - Add `MachineName` and `InstanceID` to `PeerIdentity`.
   - Populate `MachineName` from `spec.Machine.Name` in `CollectIdentity`.
   - Add local `instance_id` generator/loader (persisted outside blueprint spec).
3. **`internal/peer/registry.go`:**
   - Ensure `PeerRecord.Identity.MachineName` is updated on every `AdvertiseRequest`.
   - Expose `machine_name` in gateway peer list/detail API responses.
   - Add soft handling when `instance_id` changes for an already-admitted `machine_id` (mark pending re-approval or record takeover event).
4. **Admin API & `web/admin` UI:**
   - Update `FederationPeerRecord` in `web/admin/lib/types.ts` and add a shared `formatPeerLabel(peer)` helper returning `machine_name || machine_id || id`.
   - Allow viewing/editing `machine.name` in local machine settings (saves to `obelisk.yaml`, triggers blueprint push, and refreshes `lease-<machine_id>`).
   - Update gateway peer views, pairing requests, and exposure upstream labels to use `formatPeerLabel(peer)` with OS hostname as secondary text.

### Phase 2: Lease & Fencing Engine (`internal/blueprint/`)
1. **`internal/blueprint/lease.go` (new):**
   - Define `Lease` struct (including `Released bool`), `LeaseState` (`active`, `idle`, `legacy`), `ErrBlueprintLeaseActive`, `ErrBlueprintLeaseConflict`, `ErrBlueprintFenced`.
   - Implement `ReadLease(ctx, machineID)`, `ListLeases(ctx)`, `ClaimLease(ctx, machineID, instanceID, name, force)`, `RefreshLease(ctx, ...)`, and `ReleaseLease(ctx, machineID, instanceID)`.
   - Operate on per-machine orphan branches `lease-<machine_id>` with non-force pushes.
2. **`internal/blueprint/sync.go` & `internal/blueprint/runtime.go`:**
   - Integrate with existing `machineIDClobber` / `machine_id_choice: "adopt" | "keep"` / `duplicate_machine_id` guards rather than duplicating them.
   - Call `checkNotFenced` before pushing to `machine-<id>`.
   - Persist local `lease_epoch` and `fenced` state (with fenced metadata: `taken_over_by`, `taken_over_at`, `remote_epoch`).
   - Run periodic heartbeat refresh on a background ticker (`300s` interval, jittered; `ttl_seconds: 900`; transient errors log warnings and retry).
   - Call `ReleaseLease` during graceful uninstall / explicit release flow.
3. **Unit tests (`internal/blueprint/lease_test.go`):**
   - Active vs idle vs released vs legacy lease classification.
   - Concurrent claim non-force push rejection.
   - Pre-push fencing stops push when `remote.epoch > local.epoch`.
   - Transient fetch error does **not** fence the node.
   - Force takeover increments epoch.
   - Unrelated machines use independent `lease-<machine_id>` refs with zero contention.

### Phase 3: Existing Blueprint Discovery & Claim API
1. **`internal/blueprint/github.go`:**
   - Add `ListMachineBranches(ctx)` to enumerate `machine-*` branches.
   - Extract lightweight metadata (`machine_id`, `machine_name` if available in manifest/lease, `last_commit_at`, `Lease`).
2. **`internal/adminapi/`:**
   - `GET /api/blueprint/machines` — returns available blueprints with lease status.
   - `POST /api/blueprint/claim` — body: `{ machine_id, passphrase, force_takeover }`; verifies lease, claims with incremented epoch, pulls & decrypts branch, hydrates `obelisk.yaml`.
   - Expose `fenced` status in blueprint health/status endpoint so UI can render the warning banner.

### Phase 4: Onboarding & Fenced Banner UI (`web/admin`)
1. **Onboarding step:**
   - Mode toggle: **Create new machine** vs **Use existing blueprint**.
   - Radix `Select` (`@/components/ui/select`) listing `<machine_name> · <short_id>` with status badge (`Available`, `Active`, `Legacy`).
   - Disable `Active` options by default; provide **Force takeover** Radix `Dialog` requiring typed confirmation.
   - Optional `Machine name` input in the **Create new machine** flow.
2. **Global fenced banner:**
   - When blueprint status reports `fenced: true`, render a clear warning banner explaining sync is paused because another machine took over, with links to inspect/re-claim or switch `machine_id`.
3. **Verify:**
   - Confirm zero native `<select>` / `<option>` usage in `web/admin`.
   - Run Go tests (`go test ./pkg/obelisk/... ./internal/blueprint/... ./internal/peer/...`) and `web/admin` typecheck/build.

---

## 7. Open Decisions
1. **Branch vs custom ref for leases:** Per-machine orphan branches `lease-<machine_id>` are recommended for zero cross-machine contention, GitHub API simplicity, and human inspectability.
2. **Default TTL:** `900s` (15 min) TTL with `300s` (5 min) heartbeat balances recovery speed against GitHub API/commit churn; can be configurable later if needed.
3. **Gateway re-approval on takeover:** Recommended to require re-approval when `instance_id` changes for an already-admitted `machine_id` so takeover is explicit and secure.
