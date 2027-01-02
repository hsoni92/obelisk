#!/usr/bin/env bash
# Asserts DefaultSpec keeps CI runners feature off.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
go test -count=1 "$ROOT/pkg/obelisk" -run TestDefaultSpecCIRunnersDisabled