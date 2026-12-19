"use client";

import { useState } from "react";
import { FederationPeersPanel } from "@/components/platform/federation-peers-panel";
import { GatewayAdvertiseUrlCopy } from "@/components/platform/gateway-advertise-url-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
    <section aria-label="Gateway peering">
      {isLoading ? (
        <Card className="px-5 py-4">
          <p className="text-metadata text-muted-foreground">Loading status…</p>
        </Card>
      ) : error && !status ? (
        <Card className="flex items-center justify-between gap-3 px-5 py-4">
          <p className="text-metadata text-destructive">
            Failed to load deployment status.
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </Card>
      ) : (
        <Card className="divide-y divide-border/60 p-0">
          {canBeGateway ? (
            <div className="px-5 py-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="text-sm font-medium text-foreground">
                    Gateway role
                  </span>
                  {role ? (
                    <Badge variant={isGateway ? "success" : "outline"}>
                      {role}
                    </Badge>
                  ) : null}
                  <span className="hidden text-metadata text-muted-foreground sm:inline">
                    Accept peer connections
                  </span>
                </div>
                <Switch
                  checked={isGateway}
                  disabled={patchState.isLoading}
                  onCheckedChange={toggleGatewayRole}
                  aria-label="Toggle gateway role"
                />
              </div>
              {actionError ? (
                <p className="mt-2 text-metadata text-destructive">
                  {actionError}
                </p>
              ) : null}
            </div>
          ) : null}

          {canBeGateway && isGateway ? (
            <div className="px-5 py-3.5">
              <GatewayAdvertiseUrlCopy endpoint={advertiseEndpoint} />
            </div>
          ) : null}

          {isGateway ? null : (
            <div className="px-5 py-4">
              <FederationPeersPanel />
            </div>
          )}
        </Card>
      )}
    </section>
  );
}
