"use client";

import * as React from "react";

const PEER_UI_PREFIX_RE = /^\/api\/v1\/peers\/([^/]+)\/ui(?:\/|$)/;
const OAUTH_PEER_COOKIE = "obelisk_oauth_peer";
const SAFE_PEER_ID_RE = /^[A-Za-z0-9._-]+$/;

export type PeerUIContext = {
  isPeerUI: boolean;
  peerId: string | null;
};

export function getPeerUIContextFromPathname(pathname: string): PeerUIContext {
  const match = PEER_UI_PREFIX_RE.exec(pathname);
  if (!match) {
    return { isPeerUI: false, peerId: null };
  }
  try {
    return { isPeerUI: true, peerId: decodeURIComponent(match[1]) };
  } catch {
    return { isPeerUI: true, peerId: match[1] };
  }
}

export function isValidPeerId(peerId: string): boolean {
  return SAFE_PEER_ID_RE.test(peerId) && peerId !== "." && peerId !== "..";
}

function cookieSecurityAttr(): string {
  return typeof window !== "undefined" && window.location.protocol === "https:"
    ? "; Secure"
    : "";
}

/**
 * Records the peer whose GitHub browser OAuth flow is starting so the
 * gateway's single registered `/login/callback` can relay code+state back to
 * `/api/v1/peers/<peerId>/ui/login/callback`.
 */
export function setPendingOAuthPeer(peerId: string): void {
  if (typeof document === "undefined" || !isValidPeerId(peerId)) return;
  document.cookie = `${OAUTH_PEER_COOKIE}=${encodeURIComponent(peerId)}; Path=/login/callback; Max-Age=600; SameSite=Lax${cookieSecurityAttr()}`;
}

export function clearPendingOAuthPeer(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${OAUTH_PEER_COOKIE}=; Path=/login/callback; Max-Age=0; SameSite=Lax${cookieSecurityAttr()}`;
}

export function consumePendingOAuthPeer(): string | null {
  if (typeof document === "undefined") return null;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const prefix = `${OAUTH_PEER_COOKIE}=`;
    if (!trimmed.startsWith(prefix)) continue;
    clearPendingOAuthPeer();
    try {
      const peerId = decodeURIComponent(trimmed.slice(prefix.length));
      return isValidPeerId(peerId) ? peerId : null;
    } catch {
      return null;
    }
  }
  return null;
}

const SERVER_SNAPSHOT: PeerUIContext = { isPeerUI: false, peerId: null };
const EMPTY_SUBSCRIBE = () => () => {};

/**
 * Detects whether the Admin UI is currently being served through the gateway's
 * peer reverse-proxy (`/api/v1/peers/<id>/ui/...`).
 */
export function usePeerUIContext(): PeerUIContext {
  const pathname = React.useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => window.location.pathname,
    () => "",
  );
  return React.useMemo(
    () => (pathname ? getPeerUIContextFromPathname(pathname) : SERVER_SNAPSHOT),
    [pathname],
  );
}
