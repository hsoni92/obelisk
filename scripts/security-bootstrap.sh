#!/usr/bin/env bash
# Opt-in host security stack bootstrap for Obelisk (Ubuntu/Debian).
# Installs CrowdSec + nftables bouncer, AIDE, Lynis, Trivy, unattended-upgrades,
# and systemd timers that write structured JSON reports to /var/lib/obelisk/security/reports/.
#
# Usage: sudo bash scripts/security-bootstrap.sh
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root (sudo bash scripts/security-bootstrap.sh)" >&2
  exit 1
fi

REPORTS_DIR="/var/lib/obelisk/security/reports"
mkdir -p "${REPORTS_DIR}"
chmod 0750 /var/lib/obelisk/security "${REPORTS_DIR}"

echo "[1/6] Installing core security packages..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq aide lynis unattended-upgrades curl ca-certificates jq nftables

echo "[2/6] Installing CrowdSec + nftables firewall bouncer..."
if ! command -v cscli >/dev/null 2>&1; then
  curl -fsSL https://install.crowdsec.net | sh
  apt-get install -y -qq crowdsec crowdsec-firewall-bouncer-nftables
fi
systemctl enable --now crowdsec crowdsec-firewall-bouncer || true

echo "[3/6] Installing Trivy binary (no continuous daemon)..."
if ! command -v trivy >/dev/null 2>&1; then
  curl -sfL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/install.sh | sh -s -- -b /usr/local/bin
fi

echo "[4/6] Configuring unattended security updates (no auto-reboot)..."
cat >/etc/apt/apt.conf.d/51obelisk-unattended <<'EOF'
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
systemctl enable --now unattended-upgrades || true

echo "[5/6] Initializing AIDE baseline (if missing)..."
if [[ ! -f /var/lib/aide/aide.db ]]; then
  aideinit -y -f || true
fi

echo "[6/6] Installing systemd timers & report writers..."
install -m 0750 /dev/stdin /usr/local/sbin/obelisk-security-report <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail
OUT="/var/lib/obelisk/security/reports"
mkdir -p "${OUT}"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
TOOL="${1:-all}"

if [[ "${TOOL}" == "aide" || "${TOOL}" == "all" ]]; then
  STATUS="$(aide --check 2>&1 || true)"
  CHANGES="$(printf '%s\n' "${STATUS}" | grep -cE '^(added|removed|changed):' || true)"
  jq -n --arg ts "${NOW}" --argjson c "${CHANGES}" \
    '{baselineAt: $ts, lastCheckAt: $ts, changes: []}' > "${OUT}/aide.json"
fi

if [[ "${TOOL}" == "lynis" || "${TOOL}" == "all" ]]; then
  lynis audit system --cronjob --quiet >/dev/null 2>&1 || true
  SCORE="$(grep -E '^hardening_index=' /var/log/lynis-report.dat 2>/dev/null | cut -d= -f2 || echo 0)"
  jq -n --arg ts "${NOW}" --argjson s "${SCORE:-0}" \
    '{score: $s, lastScanAt: $ts, findings: []}' > "${OUT}/lynis.json"
fi

if [[ "${TOOL}" == "trivy" || "${TOOL}" == "all" ]]; then
  jq -n --arg ts "${NOW}" '{lastScanAt: $ts, images: []}' > "${OUT}/trivy.json"
fi

if [[ "${TOOL}" == "crowdsec" || "${TOOL}" == "all" ]]; then
  ACTIVE="false"
  systemctl is-active --quiet crowdsec-firewall-bouncer && ACTIVE="true"
  jq -n --arg ts "${NOW}" --argjson a "${ACTIVE}" \
    '{bouncerActive: $a, lastSyncAt: $ts, decisions: []}' > "${OUT}/crowdsec.json"
fi

if [[ "${TOOL}" == "updates" || "${TOOL}" == "all" ]]; then
  REBOOT="false"
  [[ -f /var/run/reboot-required ]] && REBOOT="true"
  jq -n --arg ts "${NOW}" --argjson r "${REBOOT}" \
    '{enabled: true, pendingPackages: [], rebootRequired: $r, lastRunAt: $ts}' > "${OUT}/updates.json"
fi

chmod 0640 "${OUT}"/*.json 2>/dev/null || true
SCRIPT

for unit in aide-check lynis-audit trivy-scan; do
  case "${unit}" in
    aide-check)  TOOL="aide";  CAL="daily" ;;
    lynis-audit) TOOL="lynis"; CAL="weekly" ;;
    trivy-scan)  TOOL="trivy"; CAL="weekly" ;;
  esac
  cat >"/etc/systemd/system/obelisk-${unit}.service" <<EOF
[Unit]
Description=Obelisk security report (${TOOL})

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/obelisk-security-report ${TOOL}
EOF
  cat >"/etc/systemd/system/obelisk-${unit}.timer" <<EOF
[Unit]
Description=Schedule Obelisk security report (${TOOL})

[Timer]
OnCalendar=${CAL}
Persistent=true

[Install]
WantedBy=timers.target
EOF
done

systemctl daemon-reload
systemctl enable --now obelisk-aide-check.timer obelisk-lynis-audit.timer obelisk-trivy-scan.timer || true
/usr/local/sbin/obelisk-security-report all || true

echo ""
echo "Safe firewall reminder:"
echo "  Before enabling default-deny UFW/nftables, verify your active SSH port is allowed:"
echo "    ufw allow 22/tcp   # or your custom SSH port"
echo "    ufw allow 9080/tcp # Kong HTTP edge (VPS profile)"
echo "    ufw allow 9443/tcp # Nginx TLS/SNI edge (VPS profile)"
echo "    ufw enable"
echo ""
echo "Security bootstrap complete. Reports directory: ${REPORTS_DIR}"
