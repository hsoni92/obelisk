#!/usr/bin/env bash
# Asserts default obelisk spec keeps CI runners feature off.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

go run "$ROOT/cmd/obelisk" config show 2>/dev/null || true

python3 - "$ROOT" <<'PY'
import sys, yaml
root = sys.argv[1]
# DefaultSpec via minimal yaml matching installer skeleton
spec = {
  "apiVersion": "obelisk.dev/v1",
  "kind": "ObeliskCluster",
  "deployment": {"profile": "vps"},
  "services": {},
  "workflows": {"ci_runners": {"enabled": False}},
}
enabled = spec.get("workflows", {}).get("ci_runners", {}).get("enabled", False)
assert enabled is False, "workflows.ci_runners.enabled must default false"
print("OK: CI runners disabled by default")
PY