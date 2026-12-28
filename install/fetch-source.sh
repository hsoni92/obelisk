#!/usr/bin/env bash
# GitHub source archive helpers (sourced by install.sh or tests).
set -euo pipefail

obelisk_default_ref() {
  echo "${OBELISK_REF:-main}"
}

obelisk_github_archive_url() {
  local repo="${1:-hsoni92/obelisk}"
  local ref="${2:-main}"
  echo "https://codeload.github.com/${repo}/tar.gz/${ref}"
}

# Extract GitHub tarball into OBELISK_ROOT (single top-level directory).
obelisk_extract_archive() {
  local archive="$1"
  local dest="$2"
  local tmp
  tmp="$(mktemp -d)"

  tar -xzf "$archive" -C "$tmp"
  local top
  top="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -1)"
  [[ -n "$top" && -d "$top" ]] || {
    echo "obelisk: archive has no top-level directory" >&2
    return 1
  }

  if [[ "${OBELISK_INSTALL_UPGRADE:-false}" == "true" ]]; then
    mkdir -p "$dest"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a --delete \
        --exclude node_modules --exclude .next --exclude bin --exclude dev \
        "$top/" "$dest/"
    else
      # Match `rsync -a --delete` semantics while preserving excluded runtime directories.
      while IFS= read -r -d '' rel; do
        if [[ ! -e "$top/$rel" && ! -L "$top/$rel" ]]; then
          rm -rf "$dest/$rel"
        fi
      done < <(
        cd "$dest" && find . -mindepth 1 \
          \( -name node_modules -o -name .next -o -name bin -o -name dev \) -prune -o \
          -print0
      )
      tar -cf - -C "$top" \
        --exclude=node_modules --exclude=.next --exclude=bin --exclude=dev . \
        | tar -xf - -C "$dest"
    fi
  else
    rm -rf "$dest"
    mkdir -p "$dest"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a \
        --exclude node_modules --exclude .next --exclude bin --exclude dev \
        "$top/" "$dest/"
    else
      tar -cf - -C "$top" \
        --exclude=node_modules --exclude=.next --exclude=bin --exclude=dev . \
        | tar -xf - -C "$dest"
    fi
  fi
  rm -rf "$tmp"
}