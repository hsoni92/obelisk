#!/usr/bin/env bash
# Obelisk platform bootstrap — idempotent where possible.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$SCRIPT_DIR/obelisk-paths.sh" ]]; then
  # shellcheck source=install/obelisk-paths.sh
  source "$SCRIPT_DIR/obelisk-paths.sh"
fi
if [[ -f "$SCRIPT_DIR/image-tag.sh" ]]; then
  # shellcheck source=install/image-tag.sh
  source "$SCRIPT_DIR/image-tag.sh"
fi
OBELISK_ROOT="${OBELISK_ROOT:-/opt/obelisk}"
CONFIG_PATH="${OBELISK_CONFIG:-/etc/obelisk/obelisk.yaml}"
NAMESPACE="${OBELISK_NAMESPACE:-obelisk}"
PROFILE="${OBELISK_PROFILE:-vps}"
OBELISK_ROLE="${OBELISK_ROLE:-local}"
ENABLE_TAILSCALE="${OBELISK_TAILSCALE:-false}"

log() { printf '[obelisk] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

APT_UPDATED=false

detect_pkg_manager() {
  local pm
  for pm in apt-get dnf yum zypper pacman apk; do
    if command -v "$pm" >/dev/null 2>&1; then
      echo "$pm"
      return 0
    fi
  done
  return 1
}

# pkg_install installs one or more OS packages across supported Linux distros.
pkg_install() {
  local pm
  pm="$(detect_pkg_manager)" || die "no supported package manager found (tried apt-get, dnf, yum, zypper, pacman, apk); install manually: $*"
  case "$pm" in
    apt-get)
      export DEBIAN_FRONTEND=noninteractive
      if [[ "$APT_UPDATED" != "true" ]]; then
        apt-get update -qq
        APT_UPDATED=true
      fi
      apt-get install -y "$@"
      ;;
    dnf) dnf install -y "$@" ;;
    yum) yum install -y "$@" ;;
    zypper) zypper --non-interactive install -y "$@" ;;
    pacman) pacman -Sy --noconfirm "$@" ;;
    apk) apk add --no-cache "$@" ;;
  esac
}

install_docker_packages() {
  local pm
  if pm="$(detect_pkg_manager)"; then
    case "$pm" in
      apt-get)
        pkg_install docker.io || true
        # docker.io ships dockerd only on some Debian/Ubuntu builds; docker-cli is separate.
        if ! command -v docker >/dev/null 2>&1; then
          pkg_install docker-cli || true
        fi
        ;;
      apk)
        pkg_install docker || true
        if ! command -v docker >/dev/null 2>&1; then
          pkg_install docker-cli || true
        fi
        ;;
      *)
        pkg_install docker || true
        ;;
    esac
  fi
  # Do not execute unverified remote scripts as root by default.
  if ! command -v docker >/dev/null 2>&1; then
    if [[ "${OBELISK_ALLOW_GET_DOCKER_SCRIPT:-false}" == "true" ]] && command -v curl >/dev/null 2>&1; then
      log "OBELISK_ALLOW_GET_DOCKER_SCRIPT=true; installing Docker via https://get.docker.com"
      curl -fsSL https://get.docker.com | sh
    else
      die "docker CLI still missing after install; install Docker Engine from https://docs.docker.com/engine/install/ (or re-run with OBELISK_ALLOW_GET_DOCKER_SCRIPT=true)"
    fi
  fi
  command -v docker >/dev/null 2>&1 || die "docker CLI still missing after install; install Docker Engine manually"
}

ensure_basic_deps() {
  local missing=()
  local cmd
  for cmd in curl tar git sha256sum; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      if [[ "$cmd" == "sha256sum" ]]; then
        missing+=("coreutils")
      else
        missing+=("$cmd")
      fi
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    log "installing missing base dependencies: ${missing[*]}"
    pkg_install "${missing[@]}"
  fi
  for cmd in curl tar git sha256sum; do
    command -v "$cmd" >/dev/null 2>&1 || die "$cmd still missing after install"
  done
}

service_is_active() {
  local svc="$1"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl is-active --quiet "$svc" 2>/dev/null
  elif command -v rc-service >/dev/null 2>&1; then
    rc-service "$svc" status >/dev/null 2>&1
  elif command -v service >/dev/null 2>&1; then
    service "$svc" status >/dev/null 2>&1
  else
    return 1
  fi
}

service_enable_start() {
  local svc="$1"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable --now "$svc"
  elif command -v rc-service >/dev/null 2>&1; then
    if command -v rc-update >/dev/null 2>&1; then
      rc-update add "$svc" default >/dev/null 2>&1 || true
    fi
    rc-service "$svc" start
  elif command -v service >/dev/null 2>&1; then
    service "$svc" start
  else
    log "WARNING: no init manager found; start $svc manually"
    return 1
  fi
}

service_restart() {
  local svc="$1"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart "$svc"
  elif command -v rc-service >/dev/null 2>&1; then
    rc-service "$svc" restart
  elif command -v service >/dev/null 2>&1; then
    service "$svc" restart
  else
    log "WARNING: no init manager found; restart $svc manually"
    return 1
  fi
}

service_status() {
  local svc="$1"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --no-pager status "$svc" 2>&1 | tail -n 15 || true
  elif command -v rc-service >/dev/null 2>&1; then
    rc-service "$svc" status 2>&1 | tail -n 15 || true
  elif command -v service >/dev/null 2>&1; then
    service "$svc" status 2>&1 | tail -n 15 || true
  fi
}

require_root() {
  [[ "$(id -u)" -eq 0 ]] || die "run as root"
}

preflight() {
  require_root
  ensure_basic_deps
  if [[ "$PROFILE" != "vps" && "$PROFILE" != "local" ]]; then
    die "OBELISK_PROFILE must be vps or local"
  fi
  if [[ "$PROFILE" == "vps" && "$ENABLE_TAILSCALE" == "true" && "$OBELISK_ROLE" != "gateway" ]]; then
    die "Tailscale on VPS requires OBELISK_ROLE=gateway"
  fi
  if [[ "$OBELISK_ROLE" == "gateway" ]]; then
    ENABLE_TAILSCALE="true"
  fi
  preflight_host_edge
  log "preflight ok profile=$PROFILE role=$OBELISK_ROLE tailscale=$ENABLE_TAILSCALE"
}

# preflight_host_edge warns when something already owns the host's web edge.
# Obelisk never binds 80/443 itself; this only surfaces a co-located server so the
# operator knows the appliance is sharing the host rather than replacing it.
preflight_host_edge() {
  command -v ss >/dev/null 2>&1 || return 0
  local port label
  for port in 80 443; do
    if ss -tlnH "sport = :$port" 2>/dev/null | grep -q .; then
      case "$port" in
        80) label=HTTP ;;
        443) label=HTTPS ;;
      esac
      log "note: host :$port ($label) is already in use — Obelisk will not bind 80/443 (uses 9080/9443)"
    fi
  done
}

ensure_k3s_resolv_conf() {
  if [[ -f /etc/resolv.conf ]] && grep -qE '^\s*nameserver\s+127\.0\.0\.53\b' /etc/resolv.conf && [[ -f /run/systemd/resolve/resolv.conf ]]; then
    local cfg=/etc/rancher/k3s/config.yaml
    if [[ ! -f "$cfg" ]] || ! grep -qE '^\s*resolv-conf:' "$cfg"; then
      mkdir -p /etc/rancher/k3s
      echo "resolv-conf: /run/systemd/resolve/resolv.conf" >> "$cfg"
      log "configured k3s resolv-conf for systemd-resolved; restarting k3s and coredns"
      service_restart k3s || true
      k3s kubectl rollout restart -n kube-system deploy/coredns >/dev/null 2>&1 || true
    fi
  fi
}

install_k3s() {
  if command -v k3s >/dev/null; then
    log "k3s already installed"
    ensure_k3s_resolv_conf
    return
  fi
  # shellcheck source=/dev/null
  curl -sfL https://get.k3s.io | INSTALL_K3S_EXEC="--disable=traefik" sh -
  export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
  ensure_k3s_resolv_conf
  log "k3s installed"
}

HELM_VERSION="${OBELISK_HELM_VERSION:-v3.14.4}"

install_helm() {
  # Pinned release with checksum, not the install script from helm's main branch.
  local arch
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) die "unsupported architecture $(uname -m) for helm" ;;
  esac
  local tmp url
  tmp="$(mktemp -d)"
  url="https://get.helm.sh/helm-${HELM_VERSION}-linux-${arch}.tar.gz"
  log "installing helm ${HELM_VERSION} (${arch})"
  curl -fsSL "$url" -o "$tmp/helm.tgz"
  echo "$(curl -fsSL "${url}.sha256sum" | cut -d' ' -f1)  $tmp/helm.tgz" | sha256sum -c - >/dev/null \
    || die "helm checksum mismatch"
  tar -xzf "$tmp/helm.tgz" -C "$tmp" "linux-${arch}/helm"
  install -m 0755 "$tmp/linux-${arch}/helm" /usr/local/bin/helm
  rm -rf "$tmp"
}

# platform_image prints the image reference for helm. With OBELISK_IMAGE_REGISTRY set
# (release installs) it is registry/name:tag; otherwise the local name used by source builds.
platform_image() {
  local name="$1"
  if [[ -n "${OBELISK_IMAGE_REGISTRY:-}" ]]; then
    printf '%s/%s:%s' "${OBELISK_IMAGE_REGISTRY%/}" "$name" "$OBELISK_IMAGE_TAG"
  else
    printf '%s:%s' "$name" "$OBELISK_IMAGE_TAG"
  fi
}

prepull_release_images() {
  # Fresh install: k3s was just installed. Pull the release images now so the rollout does not
  # wait on first-pull time. (Upgrades pre-pull earlier, in install.sh, before the tree changes.)
  [[ -n "${OBELISK_IMAGE_REGISTRY:-}" && "${OBELISK_BUILD_IMAGES:-false}" != "true" ]] || return 0
  command -v k3s >/dev/null 2>&1 || return 0
  ensure_image_tag
  local name ref attempt
  for name in obelisk-controller obelisk-admin-ui; do
    ref="$(platform_image "$name")"
    for attempt in 1 2 3 4 5 6; do
      if k3s ctr images pull "$ref" >/dev/null 2>&1; then
        log "pulled $ref"
        continue 2
      fi
      log "waiting for containerd to pull $ref (attempt $attempt)"
      sleep 5
    done
    die "could not pull $ref. Is the package public? (ghcr.io packages start private)"
  done
}

ensure_image_tag() {
  if [[ -n "${OBELISK_IMAGE_TAG:-}" ]]; then
    return
  fi
  if declare -F obelisk_resolve_image_tag >/dev/null; then
    export OBELISK_IMAGE_TAG="$(obelisk_resolve_image_tag)"
  else
    export OBELISK_IMAGE_TAG="0.1.0-$(date -u +%Y%m%dT%H%M%SZ)"
  fi
  log "platform image tag: $OBELISK_IMAGE_TAG"
}

ensure_docker_running() {
  if docker info >/dev/null 2>&1 && [[ -S /var/run/docker.sock ]]; then
    log "docker running (/var/run/docker.sock ready)"
    return
  fi
  if ! command -v docker >/dev/null 2>&1; then
    log "docker CLI missing; installing docker"
    install_docker_packages
  fi
  log "starting docker daemon"
  service_enable_start docker >/dev/null 2>&1 || service_restart docker >/dev/null 2>&1 || true
  local i
  for i in $(seq 1 30); do
    if docker info >/dev/null 2>&1 && [[ -S /var/run/docker.sock ]]; then
      log "docker running (/var/run/docker.sock ready)"
      return
    fi
    sleep 2
  done
  log "docker daemon status:"
  service_status docker
  [[ -S /var/run/docker.sock ]] || log "ERROR: /var/run/docker.sock does not exist (required by obelisk-controller)"
  die "Docker daemon is not running or /var/run/docker.sock is missing. Check: journalctl -u docker -n 50"
}

build_images() {
  if [[ "${OBELISK_BUILD_IMAGES:-false}" != "true" ]]; then
    log "skipping image build (set OBELISK_BUILD_IMAGES=true to build and import)"
    return
  fi
  ensure_docker_running
  if [[ ! -x "$OBELISK_ROOT/install/build-images.sh" ]]; then
    die "OBELISK_BUILD_IMAGES set but $OBELISK_ROOT/install/build-images.sh missing or not executable"
  fi
  ensure_image_tag
  OBELISK_IMAGE_TAG="$OBELISK_IMAGE_TAG" "$OBELISK_ROOT/install/build-images.sh"
}

maybe_tailscale() {
  if [[ "$ENABLE_TAILSCALE" != "true" ]]; then
    log "skipping tailscale (profile=$PROFILE role=$OBELISK_ROLE)"
    return
  fi
  if command -v tailscale >/dev/null; then
    if service_is_active tailscaled; then
      log "tailscaled running — join the tailnet from Platform → Tailscale or: obelisk gateway enable"
    else
      log "tailscale CLI present — start tailscaled or run: sudo obelisk tailscale install"
    fi
  else
    if command -v apt-get >/dev/null 2>&1; then
      curl -fsSL https://pkgs.tailscale.com/stable/debian/"$(. /etc/os-release && echo "$VERSION_CODENAME")".noarmor.gpg | tee /usr/share/keyrings/tailscale-archive-keyring.gpg >/dev/null
      curl -fsSL https://pkgs.tailscale.com/stable/debian/"$(. /etc/os-release && echo "$VERSION_CODENAME")".tailscale-keyring.list | tee /etc/apt/sources.list.d/tailscale.list
      pkg_install tailscale
      service_enable_start tailscaled || true
      log "installed tailscale; join from admin UI Platform → Tailscale"
    else
      curl -fsSL https://tailscale.com/install.sh | sh
      service_enable_start tailscaled >/dev/null 2>&1 || true
      log "installed tailscale; join from admin UI Platform → Tailscale"
    fi
  fi
}

ensure_lib_paths() {
  mkdir -p /var/lib/obelisk/credentials
  chmod 700 /var/lib/obelisk /var/lib/obelisk/credentials 2>/dev/null || true
  # appliance-id (mode 0600) is written on first machine.id mint; keep /var/lib/obelisk on reinstall when possible.
}

ADMIN_ALLOWLIST_FILE="admin-github-allowlist.json"

init_admin_allowlist() {
  # Fresh install: start with NO GitHub user allowed to sign in to the admin UI. Without this
  # file the controller lets any GitHub account in. The operator adds themselves with
  # `obelisk admin allow add`. Same directory the controller reads (OBELISK_CREDENTIALS_DIR).
  local cred_dir="${OBELISK_LIB_DIR:-/var/lib/obelisk}/credentials"
  mkdir -p "$cred_dir"
  chmod 750 "$cred_dir" 2>/dev/null || true
  if [[ -x "$OBELISK_ROOT/obelisk" ]]; then
    OBELISK_CREDENTIALS_DIR="$cred_dir" "$OBELISK_ROOT/obelisk" admin allow init --config "$CONFIG_PATH" \
      || die "could not create the admin allowlist"
  elif [[ ! -f "$cred_dir/$ADMIN_ALLOWLIST_FILE" ]]; then
    umask 077
    printf '{"logins":[]}\n' >"$cred_dir/$ADMIN_ALLOWLIST_FILE"
    log "created empty admin allowlist: no GitHub user can sign in until you run: sudo obelisk admin allow add --login YOUR_GITHUB_USER"
  fi
}

warn_open_admin_allowlist() {
  # Machines installed before the closed default have no allowlist file: any GitHub user may sign in.
  local f="${OBELISK_LIB_DIR:-/var/lib/obelisk}/credentials/$ADMIN_ALLOWLIST_FILE"
  if [[ ! -f "$f" ]]; then
    log "WARNING: no admin allowlist: ANY GitHub user can sign in to this admin UI."
    log "         Close it with: sudo obelisk admin allow add --login YOUR_GITHUB_USER"
  fi
}

write_config() {
  ensure_lib_paths
  mkdir -p "$(dirname "$CONFIG_PATH")"
  # The live appliance config is /var/lib/obelisk/obelisk.yaml (writes from the CLI and
  # controller land there); /etc/obelisk/obelisk.yaml is only a seed. Never re-init when
  # either exists, or an upgrade resets profile/role and drops gateway registration.
  local live_config="${OBELISK_LIB_DIR:-/var/lib/obelisk}/obelisk.yaml"
  if [[ -f "$live_config" ]]; then
    log "live config exists: $live_config (keeping profile/role/gateway settings)"
    return
  fi
  if [[ -f "$CONFIG_PATH" ]]; then
    log "config exists: $CONFIG_PATH"
    return
  fi
  if [[ -x "$OBELISK_ROOT/obelisk" ]]; then
  "$OBELISK_ROOT/obelisk" init-config --profile "$PROFILE" --role "$OBELISK_ROLE" --path "$CONFIG_PATH" \
    $([[ "$ENABLE_TAILSCALE" == "true" ]] && echo --tailscale)
  elif [[ -f "$OBELISK_ROOT/install/obelisk.yaml.example" ]]; then
    sed "s/profile: vps/profile: $PROFILE/" "$OBELISK_ROOT/install/obelisk.yaml.example" >"$CONFIG_PATH"
  else
    die "no obelisk CLI or example config under $OBELISK_ROOT"
  fi
  log "wrote $CONFIG_PATH"
  # Reached only when neither the live nor the seed config existed: a fresh install. Close the
  # admin UI until a user is allowed. Upgrades never get here, so open installs stay as they are.
  init_admin_allowlist
}

adopt_unmanaged_helm_resources() {
  # Hot-patched or kubectl-apply'd native edge must be adoptable before helm upgrade.
  export KUBECONFIG="${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}"
  command -v kubectl >/dev/null 2>&1 || return 0
  local rel="obelisk-platform"
  local adopt=(
    "deployment/obelisk-native-edge"
    "service/obelisk-native-edge"
  )
  for obj in "${adopt[@]}"; do
    if ! kubectl get -n "$NAMESPACE" "$obj" >/dev/null 2>&1; then
      continue
    fi
    if kubectl get -n "$NAMESPACE" "$obj" \
      -o jsonpath='{.metadata.labels.app\.kubernetes\.io/managed-by}' 2>/dev/null | grep -qx Helm; then
      continue
    fi
    log "adopting $obj for helm release $rel"
    kubectl annotate -n "$NAMESPACE" "$obj" \
      "meta.helm.sh/release-name=$rel" \
      "meta.helm.sh/release-namespace=$NAMESPACE" \
      --overwrite
    kubectl label -n "$NAMESPACE" "$obj" \
      "app.kubernetes.io/managed-by=Helm" \
      --overwrite
  done
}

deploy_platform() {
  export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
  command -v helm >/dev/null || install_helm
  ensure_image_tag
  adopt_unmanaged_helm_resources
  local helm_extra="${OBELISK_HELM_EXTRA_ARGS:-}"
  if [[ -z "$helm_extra" ]]; then
    helm_extra='--set kong.service.type=LoadBalancer --set nativeEdge.service.type=LoadBalancer'
    log "default ($PROFILE): LoadBalancer on 9080 (Kong) + 9443 (native edge); never 80/443"
  fi
  # Obelisk must never claim the host's HTTP/HTTPS edge (80/443): a co-located app
  # (e.g. an existing k3s Ingress/Kong) already owns those. Non-invasive by default.
  local edge_tls_port="${OBELISK_TLS_PORT:-9443}"
  local edge_http_port="${OBELISK_HTTP_PORT:-9080}"
  case "$edge_tls_port" in
    80|443) die "OBELISK_TLS_PORT=$edge_tls_port collides with the host web edge; use 9443" ;;
  esac
  case "$edge_http_port" in
    80|443) die "OBELISK_HTTP_PORT=$edge_http_port collides with the host web edge; use 9080" ;;
  esac
  local public_host="${OBELISK_PUBLIC_HOST:-}"
  if [[ -z "$public_host" && "$PROFILE" == "vps" && -f "$SCRIPT_DIR/resolve-admin-url.sh" ]]; then
    # shellcheck source=install/resolve-admin-url.sh
    source "$SCRIPT_DIR/resolve-admin-url.sh"
    local kong_base
    kong_base="$(obelisk_resolve_kong_base)"
    public_host="${kong_base#*://}"
    public_host="${public_host%%/*}"
    public_host="${public_host%%:*}"
    if [[ -n "$public_host" ]]; then
      log "VPS public host for connection hints: $public_host"
    fi
  fi
  # shellcheck disable=SC2086
  local helm_history_max="${OBELISK_HELM_HISTORY_MAX:-10}"
  # Upgrades roll the chart back on failure; --wait makes "applied" mean "pods ready".
  local helm_safety=()
  if [[ "${OBELISK_INSTALL_UPGRADE:-false}" == "true" ]]; then
    helm_safety=(--atomic --wait --timeout "${OBELISK_HELM_TIMEOUT:-10m}")
  fi
  log "applying helm release obelisk-platform (images ${OBELISK_IMAGE_TAG}); waiting for rollouts next"
  helm upgrade --install obelisk-platform "$OBELISK_ROOT/deploy/helm/platform" \
    --namespace "$NAMESPACE" --create-namespace \
    --history-max "$helm_history_max" \
    --set obelisk.configHostPath="$CONFIG_PATH" \
    --set obelisk.helmRoot="$OBELISK_ROOT" \
    --set "obelisk.imageController=$(platform_image obelisk-controller)" \
    --set "obelisk.imageAdminUI=$(platform_image obelisk-admin-ui)" \
    "${helm_safety[@]}" \
    $([[ -n "$public_host" ]] && echo --set "obelisk.publicHost=$public_host") \
    --set "kong.service.httpPort=$edge_http_port" \
    --set "nativeEdge.service.tlsPort=$edge_tls_port" \
    ${helm_extra}
  log "platform helm release applied (images ${OBELISK_IMAGE_TAG})"
}

wait_platform_rollout() {
  export KUBECONFIG="${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}"
  command -v kubectl >/dev/null 2>&1 || return 0
  kubectl cluster-info >/dev/null 2>&1 || return 0
  local timeout="${OBELISK_PLATFORM_WAIT_SEC:-300}"
  for dep in obelisk-kong obelisk-controller obelisk-admin-ui obelisk-native-edge; do
    if ! kubectl get deployment -n "$NAMESPACE" "$dep" >/dev/null 2>&1; then
      continue
    fi
    log "waiting for $dep rollout (up to ${timeout}s)"
    if ! kubectl rollout status "deployment/$dep" -n "$NAMESPACE" --timeout="${timeout}s"; then
      die "deployment $dep did not become ready"
    fi
  done
  if [[ -f "$SCRIPT_DIR/resolve-admin-url.sh" ]]; then
    # shellcheck source=install/resolve-admin-url.sh
    source "$SCRIPT_DIR/resolve-admin-url.sh"
    if ! obelisk_wait_kong_health; then
      die "Kong did not serve /api/v1/health — use port 9080 (not :3000) and check obelisk-kong + obelisk-controller pods"
    fi
  fi
}

install_cli() {
  if [[ -f "$OBELISK_ROOT/obelisk" ]]; then
    # Copy beside the target then rename: replacing a running binary in place can fail (ETXTBSY).
    install -m 0755 "$OBELISK_ROOT/obelisk" /usr/local/bin/obelisk.new
    mv -f /usr/local/bin/obelisk.new /usr/local/bin/obelisk
    log "installed /usr/local/bin/obelisk"
  fi
  local envdrop="/etc/profile.d/obelisk.sh"
  if [[ -w "$(dirname "$envdrop")" ]]; then
    cat >"$envdrop" <<'EOF'
# Obelisk CLI: live config is under /var/lib (not /etc seed on k3s).
export OBELISK_CONFIG="${OBELISK_CONFIG:-/var/lib/obelisk/obelisk.yaml}"
EOF
    chmod 644 "$envdrop"
    log "wrote $envdrop (OBELISK_CONFIG)"
  fi
}

post_install_cleanup() {
  local script="$OBELISK_ROOT/install/cleanup.sh"
  if [[ ! -f "$script" ]]; then
    return 0
  fi
  chmod +x "$script" 2>/dev/null || true
  export OBELISK_IMAGE_TAG="${OBELISK_IMAGE_TAG:-}"
  OBELISK_NAMESPACE="$NAMESPACE" OBELISK_ROOT="$OBELISK_ROOT" bash "$script"
}

main() {
  preflight
  # obelisk-controller mounts /var/run/docker.sock unconditionally (for deployments/sandboxes).
  ensure_docker_running
  install_k3s
  build_images
  prepull_release_images
  maybe_tailscale
  write_config
  deploy_platform
  wait_platform_rollout
  install_cli
  warn_open_admin_allowlist
  post_install_cleanup
  log "platform-ready — open admin UI via Kong route on this host"
}

if [[ -z "${OBELISK_BOOTSTRAP_SOURCE_ONLY:-}" ]]; then
  main "$@"
fi