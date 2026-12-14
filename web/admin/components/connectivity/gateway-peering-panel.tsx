"use client";

import { useState } from "react";
import { FederationPeersPanel } from "@/components/platform/federation-peers-panel";
import { GatewayAdvertiseUrlCopy } from "@/components/platform/gateway-advertise-url-copy";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  useGetStatusQuery,
  usePatchDeploymentMutation,
} from "@/lib/store/obelisk-api";

export function GatewayPeeringPanel() {
  const { data: status, isLoading, error } = useGetStatusQuery();
  const [patchDeployment, patchState] = usePatchDeploymentMutation();
  const [actionError, setActionError] = useState<string | null>(null);

  const role = (status as { deployment_role?: string } | undefined)?.deployment_role;
  const isGateway = role === "gateway";
  const publicHost = (status as { public_host?: string } | undefined)?.public_host?.trim();
  const advertiseEndpoint = publicHost
    ? `https://${publicHost}/api/v1/peers/advertise`
    : undefined;

  async function toggleGatewayRole(checked: boolean) {
    setActionError(null);
    try {
      await patchDeployment({
        role: checked ? "gateway" : "local",
      }).unwrap();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to update role");
    }
  }

  return (
    <section aria-labelledby="peering-heading" className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 id="peering-heading" className="text-page-title">
            Gateway &amp; Yamux Peering
          </h2>
          <p className="text-metadata text-muted-foreground">
            Configure this Obelisk as a gateway hub or pair it as a local peer
            over the yamux tunnel.
          </p>
        </div>
        {role ? (
          <Badge variant={isGateway ? "success" : "default"}>{role}</Badge>
        ) : null}
      </div>

      {isLoading ? (
        <p className="text-metadata text-muted-foreground">
          Loading deployment status…
        </p>
      ) : error ? (
        <p className="text-metadata text-destructive">
          Failed to load deployment status.
        </p>
      ) : (
        <div className="space-y-4 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Gateway Role</div>
              <p className="text-metadata text-muted-foreground">
                Accept inbound yamux peer tunnels on port 7443 and proxy remote
                Admin UIs.
              </p>
            </div>
            <Switch
              checked={isGateway}
              disabled={patchState.isLoading}
              onCheckedChange={toggleGatewayRole}
              aria-label="Toggle gateway role"
            />
          </div>

          {actionError ? (
            <p className="text-metadata text-destructive">{actionError}</p>
          ) : null}

          {isGateway ? (
            <GatewayAdvertiseUrlCopy endpoint={advertiseEndpoint} />
          ) : null}

          <FederationPeersPanel isGateway={isGateway} />
        </div>
      )}
    </section>
  );
}
