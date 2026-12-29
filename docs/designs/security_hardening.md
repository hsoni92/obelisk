# Security Hardening & Monitoring

* **Status:** Proposed (2026-12-30)
* **Scope:** Optional, lightweight, layered host security stack + `web/admin` Security page for Ubuntu/Debian Obelisk nodes (baseline: 2 vCPU, 6 GB RAM VPS; supports `profile: vps`, `deployment.role: local`, `deployment.role: gateway`).

## Problem

Obelisk operators run shared data infrastructure on a single Linux host (often a public VPS) without a heavyweight SIEM. Operators need continuous intrusion prevention, file integrity monitoring, security auditing, container image vulnerability scanning, firewall visibility, and automatic security updates—all surfaced in the Obelisk Admin Console without bloating idle RAM or risking SSH/k3s/Kong lockouts.

## Non-goals

* Heavyweight SIEM deployments (no Wazuh, OpenSearch, or ELK).
* Giving the k3s-hosted Go controller unrestricted root or arbitrary shell access on the host.
* Running Nmap or Nuclei from the VPS against itself (external scans belong on a separate trusted host or CI runner).
* Automatically modifying SSH daemon config or destructive firewall rules from a web UI without explicit preview and operator confirmation.
* Replacing Obelisk's existing backup/restore system (`internal/backup`, `internal/restore`) or exposure model (`internal/exposure`).

## Architecture

Host-level security tools run **natively on the Linux host** (systemd services and timers) for proper kernel/filesystem integration and low overhead. The Obelisk **Go controller** reads structured status/reports and invokes a narrow, allow-listed set of safe actions through a lightweight **host helper** (`obelisk-securityd` over a root-owned Unix socket with restricted group permissions, or read-only report mounts for Phase 1).

```mermaid
flowchart LR
  subgraph Host["Linux Host (Ubuntu/Debian)"]
    direction TB
    CS["CrowdSec Engine\n(systemd, 24x7)"] --> Bouncer["nftables Bouncer\n(systemd, 24x7)"]
    FW["UFW / nftables\n(IPv4 + IPv6)"]
    Timers["systemd Timers\nAIDE (daily) · Lynis (weekly)\nTrivy (scheduled) · apt-daily"]
    Reports["/var/lib/obelisk/security/reports/\n(0640 root:obelisk-sec)"]
    Helper["obelisk-securityd\n(Unix socket, allow-listed ops)"]
    Timers --> Reports
    CS --> Helper
    Bouncer --> Helper
    FW --> Helper
  end

  subgraph K3s["k3s Cluster"]
    Controller["obelisk-controller\ninternal/security + adminapi"]
    UI["web/admin\nSecurity Page"]
    Controller <--> UI
  end

  Reports -. read-only hostPath .-> Controller
  Helper -. allow-listed RPC .-> Controller
```

### Resource Budget (2 vCPU / 6 GB RAM)

| Component | Mode | License | Est. RAM | Est. Disk |
| --- | --- | --- | --- | --- |
| CrowdSec Engine | systemd (24x7) | MIT | ~100–200 MB | ~150 MB |
| CrowdSec `nftables` Bouncer | systemd (24x7) | MIT | ~20–30 MB | ~20 MB |
| UFW / `nftables` | kernel rules (24x7) | GPL | negligible | negligible |
| `unattended-upgrades` | systemd timer / apt | GPL | on-demand | negligible |
| AIDE | daily systemd timer | GPL-2.0 | peak during scan | ~50 MB DB |
| Lynis | weekly systemd timer | GPL-3.0 | on-demand | ~10 MB |
| Trivy | scheduled / on-demand | Apache-2.0 | on-demand | ~300–500 MB DB cache |
| Nmap / Nuclei | external trusted host | NPSL / MIT | 0 on VPS | 0 on VPS |

**Always-running security RAM:** ~150–250 MB (< 5% of 6 GB).

## Components

### 1. CrowdSec + `nftables` Firewall Bouncer
* Installed natively via the official CrowdSec apt repository (`crowdsec` + `crowdsec-firewall-bouncer-nftables`).
* Local API (LAPI) bound strictly to `127.0.0.1:8080`—never exposed publicly.
* Acquisitions: SSH (`sshd`), system auth logs, and reverse-proxy/edge access logs where present.
* Single IPS rule: do **not** run Fail2ban alongside CrowdSec to avoid duplicate blocking rules.
* Docker/k3s networking: ensure `nftables` rules account for `forward` / `DOCKER-USER` / k3s chains so published ports cannot bypass blocking decisions.

### 2. AIDE (File Integrity Monitoring)
* Native apt install; initial baseline created during opt-in bootstrap.
* Daily `aide-check.timer` writes structured summary to `/var/lib/obelisk/security/reports/aide.json`.
* Database and reports protected (`root:root` for DB, `0600`/`0640` as needed).
* Baseline updates require explicit operator approval (Phase 3) after intentional OS/package upgrades.

### 3. Lynis (Linux Security Auditing)
* Native install; weekly `lynis-audit.timer` runs `lynis audit system --cronjob`.
* Parser extracts hardening index, warnings, and suggestions into `lynis.json` prioritized by severity and practical exploitability.

### 4. Trivy (Container & Filesystem Vulnerability Scanning)
* Native binary (Apache-2.0); no daemon/server process.
* Note on runtime: Obelisk runs **k3s (containerd)**, not plain Docker Compose. Trivy scans k3s/containerd images and selected config/IaC paths on a schedule, outputting JSON (`trivy.json`).
* Avoid `--license-full` in periodic runs (high CPU/IO).

### 5. UFW / `nftables` (Firewall & Port Inventory)
* Default-deny inbound for both IPv4 and IPv6.
* Expected port inventory is derived from the active node profile:
  * `profile: vps`: SSH (detected active port), Kong HTTP edge (`9080` / configured edge), nginx TLS/SNI edge (`9443`).
  * `deployment.role: local`: SSH + LAN/optional Tailscale or Cloudflare Tunnel (no public DB ports).
  * `deployment.role: gateway`: SSH + Tailscale mesh backhaul + configured public edges.
* Never expose internal services (Postgres, Redis, Qdrant, admin APIs, CrowdSec LAPI `:8080`) publicly.

### 6. Automatic Security Updates (`unattended-upgrades`)
* Enabled via standard Ubuntu/Debian `unattended-upgrades` configuration for security origins only.
* Reports pending updates, last run timestamp, failure state, and `/var/run/reboot-required`.
* Auto-reboot is **off by default** (operator controls reboot window).

### 7. External Scans (Nmap & Nuclei)
* Executed from a separate trusted host or CI workflow against explicitly owned/authorized IPs and domains only.
* Nuclei runs with rate limits (`-rl`, `-c`) and safe, non-destructive templates only.
* Obelisk accepts optional uploaded/posted scan reports (`POST /api/admin/security/external-scans`) to diff discovered open ports against the approved inventory and display CVE/misconfiguration findings.

### 8. Recovery Posture (Reuse)
* The Security page surfaces backup health and last successful snapshot by reading existing `internal/backup` and `internal/restore` status. No duplicate backup mechanism is introduced.

## Backend API (`internal/security` + `internal/adminapi`)

All endpoints sit behind existing admin authentication (GitHub OAuth allow-list):

| Method & Path | Purpose | Phase |
| --- | --- | --- |
| `GET /api/admin/security/overview` | Aggregated posture summary (enabled state, CrowdSec, AIDE, Lynis, Trivy, firewall, updates, backup link) | 1 |
| `GET /api/admin/security/crowdsec/decisions` | Active bans / alerts | 1 |
| `POST /api/admin/security/crowdsec/decisions/delete` | Unban an IP (audited) | 3 |
| `GET /api/admin/security/aide` | Latest integrity diff summary & baseline timestamp | 1 |
| `POST /api/admin/security/aide/baseline` | Guarded baseline update (requires confirmation token) | 3 |
| `GET /api/admin/security/lynis` | Hardening index & prioritized findings | 1 |
| `GET /api/admin/security/trivy` | Container/image vulnerability summary (filterable by severity) | 1 |
| `GET /api/admin/security/firewall` | Active rules + expected vs. unexpected open ports | 1 |
| `GET /api/admin/security/updates` | Unattended-upgrades status, pending count, reboot flag | 1 |
| `POST /api/admin/security/scans/run` | Trigger on-demand `aide`, `lynis`, or `trivy` run (rate-limited) | 3 |
| `POST /api/admin/security/external-scans` | Import Nmap/Nuclei JSON report from external runner | 3 |

## Admin UI (`web/admin`)

* New **Security** route under the main navigation (clearly labeled for Admin console vs. Peer console, matching `PRODUCT.md`).
* **Design-system requirement:** use existing primitives from `web/admin/components/ui/` (e.g., `Card`, `Badge`, `Dialog`, and Radix `Select` from `@/components/ui/select`—never native `<select>`).
* **Layout:**
  * Top posture strip: Overall status, CrowdSec active bans, Lynis score, Trivy Critical/High count, pending security updates, reboot-required badge.
  * Tabbed/card sections for CrowdSec, File Integrity (AIDE), Audits (Lynis), Images (Trivy), Firewall & Ports (UFW/`nftables`), Updates, External Scans (Nmap/Nuclei imports), and Recovery (link to Backups).
  * Empty/not-installed state clearly shows how to opt in (`obelisk security enable` / installer flag) without fabricating healthy metrics.

## Security & Safety Guardrails

* **Zero SSH lockout:** Before enabling or modifying firewall rules, detect and explicitly allow the active SSH port; keep an existing session open during verification.
* **Narrow host privilege:** `obelisk-securityd` exposes only fixed, parameterized operations—no arbitrary command execution.
* **Secret hygiene:** Never store API keys, backup credentials, or passphrases in reports or UI responses.
* **Action auditing:** Every state-changing action (unban, baseline accept, manual scan) is logged with timestamp and authenticated actor.
* **Alerting:** Phase 1 surfaces issues in the UI; Phase 2/3 can dispatch summaries via configurable webhook (Slack/generic) on critical events (CrowdSec ban spike, AIDE drift, update failure, Trivy critical).

## Rollout Plan

1. **Phase 1 — Read-only Security Page:**
   * Implement `internal/security` report readers + `GET /api/admin/security/*` endpoints.
   * Build `web/admin` Security page with graceful "not installed / disabled" states.
2. **Phase 2 — Opt-in Host Bootstrap:**
   * Add optional `--enable-security` / `obelisk security enable` setup installing CrowdSec + `nftables` bouncer, AIDE, Lynis, Trivy, `unattended-upgrades`, and systemd timers + report writers.
   * Verify on a test Ubuntu 24.04 VPS with SSH, Kong `9080`, and nginx `9443`.
3. **Phase 3 — Guarded Actions & External Scan Import:**
   * Introduce `obelisk-securityd` Unix-socket helper for unban IP, manual scan trigger, and guarded AIDE baseline refresh.
   * Add external Nmap/Nuclei JSON import endpoint + port-inventory diff UI.
   * Add optional webhook alerting.

## Open Questions

1. Should external Nmap/Nuclei imports be pushed via a scoped bearer token (similar to `projects_discovery.md`) or uploaded manually in the UI first?
2. Which alerting sink should Phase 2/3 prioritize first (Slack webhook, generic HTTP webhook, or email via `mail_gateway`)?
3. Should CrowdSec LAPI integration use a dedicated read-only bouncer/console credential generated at bootstrap?
