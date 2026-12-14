"use client";

import { GatewayPeerView } from "@/components/connectivity/gateway-peer-view";
import { GatewayPeeringPanel } from "@/components/connectivity/gateway-peering-panel";

/** Gateway role & yamux peering setup, then the live peer view on a gateway. */
export function ConnectivityPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <GatewayPeeringPanel />
      <GatewayPeerView />
    </div>
  );
}
