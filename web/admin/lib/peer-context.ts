"use client";

import * as React from "react";

const PEER_UI_PREFIX_RE = /^\/api\/v1\/peers\/([^/]+)\/ui(?:\/|$)/;

export type PeerUIContext = {
  isPeerUI: boolean;
  peerId: string | null;
};

/**
 * Detects whether the Admin UI is currently being served through the gateway's
 * peer reverse-proxy (`/api/v1/peers/<id>/ui/...`).
 */
export function usePeerUIContext(): PeerUIContext {
  const [ctx, setCtx] = React.useState<PeerUIContext>({
    isPeerUI: false,
    peerId: null,
  });

  React.useEffect(() => {
    const match = PEER_UI_PREFIX_RE.exec(window.location.pathname);
    if (match) {
      setCtx({
        isPeerUI: true,
        peerId: decodeURIComponent(match[1]),
      });
    } else {
      setCtx({ isPeerUI: false, peerId: null });
    }
  }, []);

  return ctx;
}
