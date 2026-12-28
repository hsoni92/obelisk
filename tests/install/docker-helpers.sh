#!/usr/bin/env bash
# Unit tests for Docker install/startup helpers in install/bootstrap.sh (no daemon required).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# Source bootstrap.sh without running main().
export OBELISK_BOOTSTRAP_SOURCE_ONLY=1
# shellcheck source=install/bootstrap.sh
source "$ROOT/install/bootstrap.sh"

# 1. Verify distro package selection via mocked apt-get.
MOCK="$WORK/mock-apt"
mkdir -p "$MOCK"
cat >"$MOCK/apt-get" <<'EOF'
#!/usr/bin/env bash
echo "apt-get $*" >>"${CALL_LOG}"
exit 0
EOF
chmod +x "$MOCK/apt-get"
export CALL_LOG="$WORK/calls.log"
: >"$CALL_LOG"
# Mock docker as missing so install_docker_packages runs full path.
out="$(PATH="$MOCK:/usr/bin:/bin" bash -c '
  export OBELISK_BOOTSTRAP_SOURCE_ONLY=1
  source "'"$ROOT"'/install/bootstrap.sh"
  command() {
    if [[ "$1" == "-v" && "$2" == "docker" ]]; then return 1; fi
    if [[ "$1" == "-v" && "$2" == "curl" ]]; then return 0; fi
    builtin command "$@"
  }
  curl() { echo "SHOULD_NOT_CALL_CURL" >&2; return 99; }
  install_docker_packages
' 2>&1)" || true

grep -q 'apt-get install -y docker.io' "$CALL_LOG" || fail "expected apt-get install -y docker.io, got: $(cat "$CALL_LOG")"
if echo "$out" | grep -q 'SHOULD_NOT_CALL_CURL'; then
  fail "get.docker.com must not be executed by default"
fi
echo "$out" | grep -q 'OBELISK_ALLOW_GET_DOCKER_SCRIPT=true' || fail "expected opt-in guidance, got: $out"

# 2. Verify dnf selects `docker` (not `docker.io`).
MOCK_DNF="$WORK/mock-dnf"
mkdir -p "$MOCK_DNF"
cat >"$MOCK_DNF/dnf" <<'EOF'
#!/usr/bin/env bash
echo "dnf $*" >>"${CALL_LOG}"
exit 0
EOF
chmod +x "$MOCK_DNF/dnf"
: >"$CALL_LOG"
PATH="$MOCK_DNF:/usr/bin:/bin" bash -c '
  export OBELISK_BOOTSTRAP_SOURCE_ONLY=1
  source "'"$ROOT"'/install/bootstrap.sh"
  detect_pkg_manager() { echo dnf; }
  command() {
    if [[ "$1" == "-v" && "$2" == "docker" ]]; then return 1; fi
    builtin command "$@"
  }
  install_docker_packages
' >/dev/null 2>&1 || true

grep -q 'dnf install -y docker' "$CALL_LOG" || fail "expected dnf install -y docker, got: $(cat "$CALL_LOG")"

# 3. Verify install_docker_packages honors explicit OBELISK_ALLOW_GET_DOCKER_SCRIPT=true.
curl_log="$WORK/curl.log"
touch "$curl_log"
PATH="$MOCK_DNF:/usr/bin:/bin" OBELISK_ALLOW_GET_DOCKER_SCRIPT=true CURL_LOG="$curl_log" bash -c '
  export OBELISK_BOOTSTRAP_SOURCE_ONLY=1
  source "'"$ROOT"'/install/bootstrap.sh"
  detect_pkg_manager() { return 1; }
  command() {
    if [[ "$1" == "-v" && "$2" == "docker" ]]; then return 1; fi
    if [[ "$1" == "-v" && "$2" == "curl" ]]; then return 0; fi
    builtin command "$@"
  }
  curl() { echo "curl $*" >>"$CURL_LOG"; echo "exit 0"; }
  install_docker_packages
' >/dev/null 2>&1 || true

grep -q 'https://get.docker.com' "$curl_log" || fail "expected opt-in get.docker.com fetch"

echo "DOCKER_HELPERS_TESTS_OK"
