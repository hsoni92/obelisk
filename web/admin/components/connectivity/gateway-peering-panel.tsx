"use client";

import { useState } from "react";
import { FederationPeersPanel } from "@/components/platform/federation-peers-panel";
import { GatewayAdvertiseUrlCopy } from "@/components/platform/gateway-advertise-url-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  rtkErrorMessage,
  useGetStatusQuery,
  usePatchDeploymentMutation,
} from "@/lib/store/obelisk-api";

export function GatewayPeeringPanel() {
  const { data: status, isLoading, error, refetch } = useGetStatusQuery();
  const [patchDeployment, patchState] = usePatchDeploymentMutation();
  const [actionError, setActionError] = useState<string | null>(null);

  const role = status?.deployment_role ?? status?.role;
  const isGateway = role === "gateway";
  // A local-profile appliance can only pair with a gateway, never be one.
  const canBeGateway = status?.profile !== "local";
  const advertiseEndpoint =
    status?.gateway_advertise_endpoint?.trim() || undefined;

  async function toggleGatewayRole(checked: boolean) {
    setActionError(null);
    try {
      await patchDeployment({
        role: checked ? "gateway" : "local",
      }).unwrap();
    } catch (e) {
      setActionError(rtkErrorMessage(e));
    }
  }

  return (
    <section aria-labelledby="peering-heading" className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 id="peering-heading" className="text-page-title">
            Peering
          </h2>
          <p className="text-metadata text-muted-foreground">
            {canBeGateway
              ? "Connect this Obelisk to a gateway, or make it one."
              : "Connect this Obelisk to a gateway."}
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
      ) : error && !status ? (
        <div className="flex items-center gap-3">
          <p className="text-metadata text-destructive">
            Failed to load deployment status.
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <div className="space-y-4 rounded-lg border border-border bg-card p-4">
          {canBeGateway ? (
            <>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Gateway Role</div>
                  <p className="text-metadata text-muted-foreground">
                    Let other Obelisks connect to this one.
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
            </>
          ) : null}

          {canBeGateway && isGateway ? (
            <GatewayAdvertiseUrlCopy endpoint={advertiseEndpoint} />
          ) : null}

          {isGateway ? null : <FederationPeersPanel />}
        </div>
      )}
    </section>
  );
}
