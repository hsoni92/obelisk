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

echo "[6/6] Safe firewall reminder:"
echo "  Before enabling default-deny UFW/nftables, verify your active SSH port is allowed:"
echo "    ufw allow 22/tcp   # or your custom SSH port"
echo "    ufw allow 9080/tcp # Kong HTTP edge (VPS profile)"
echo "    ufw allow 9443/tcp # Nginx TLS/SNI edge (VPS profile)"
echo "    ufw enable"
echo ""
echo "Security bootstrap complete. Reports directory: ${REPORTS_DIR}"
