"use client";

import { GatewayPeerView } from "@/components/connectivity/gateway-peer-view";
import { GatewayPeeringPanel } from "@/components/connectivity/gateway-peering-panel";

/** Peering setup, then the live peer list on a gateway. */
export function ConnectivityPage() {
  return (
    <div className="w-full space-y-4">
      <GatewayPeeringPanel />
      <GatewayPeerView />
    </div>
  );
}
