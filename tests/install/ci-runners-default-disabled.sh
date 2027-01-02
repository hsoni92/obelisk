#!/usr/bin/env bash
# Default install config keeps CI runners off; reconciler tests stay hermetic without docker.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

go run "$ROOT/cmd/obelisk" init-config --profile vps --path "$WORK/obelisk.yaml" >/dev/null

python3 - "$WORK/obelisk.yaml" <<'PY'
import sys

path = sys.argv[1]
enabled = False
in_workflows = False
in_ci = False
for line in open(path, encoding="utf-8"):
    stripped = line.strip()
    if stripped.startswith("workflows:"):
        in_workflows = True
        in_ci = False
        continue
    if in_workflows and stripped.startswith("ci_runners:"):
        in_ci = True
        continue
    if in_ci and stripped.startswith("enabled:"):
        val = stripped.split(":", 1)[1].strip().lower()
        enabled = val in ("true", "1", "yes")
        break
    if in_workflows and stripped and not line.startswith(" "):
        break
    if in_ci and stripped and not line.startswith(" "):
        break

if enabled:
    sys.exit("expected workflows.ci_runners.enabled false in init-config output")
PY

go test -count=1 "$ROOT/pkg/obelisk" -run TestDefaultSpecCIRunnersDisabled
go test -count=1 "$ROOT/internal/cirunners" -run TestReconcileTearsDownWhenFeatureDisabled