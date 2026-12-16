"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PeerIdentityGrid } from "@/components/connectivity/peer-identity";
import { Label } from "@/components/ui/label";
import { toast } from "@/lib/toast";
import { relativeTime } from "@/lib/overview-series";
import {
  federationPollOptions,
  rtkErrorMessage,
  useFederationAdvertiseNowMutation,
  useFederationUnregisterMutation,
  useGetFederationQuery,
  usePatchFederationMutation,
} from "@/lib/store/obelisk-api";
import { RefreshCw } from "lucide-react";
import * as React from "react";

export function FederationPeersPanel() {
  const { data, error } = useGetFederationQuery(
    undefined,
    federationPollOptions,
  );
  const [patchFederation, patchState] = usePatchFederationMutation();
  const [advertiseNow, advertiseState] = useFederationAdvertiseNowMutation();
  const [unregister, unregisterState] = useFederationUnregisterMutation();
  const [gatewayURL, setGatewayURL] = React.useState("");
  const [confirmUnregister, setConfirmUnregister] = React.useState(false);

  React.useEffect(() => {
    if (data?.advertise_url != null) {
      setGatewayURL(data.advertise_url);
    }
  }, [data?.advertise_url]);

  const advertise = data?.advertise_status;
  const pairing = advertise?.pairing;
  const approved = pairing === "approved" || (advertise?.ok ?? false);

  async function onSaveGatewayURL() {
    const url = gatewayURL.trim();
    if (!url) {
      toast.error("Paste the gateway advertise URL");
      return;
    }
    try {
      await patchFederation({ advertise_url: url }).unwrap();
      toast.success("Pairing request sent. Waiting for the gateway to approve it.");
      void advertiseNow().unwrap().catch(() => undefined);
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function onAdvertiseNow() {
    try {
      const res = await advertiseNow().unwrap();
      if (res.advertise_status?.pairing === "pending") {
        toast.info("Still waiting for the gateway to approve this request");
      } else {
        toast.success("Catalog sent to gateway");
      }
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  async function onConfirmUnregister() {
    try {
      const res = await unregister().unwrap();
      setGatewayURL("");
      setConfirmUnregister(false);
      toast.success("Unregistered from gateway");
      if (res.gateway_warning) {
        toast.warning(res.gateway_warning);
      }
    } catch (e) {
      toast.error(rtkErrorMessage(e));
    }
  }

  if (error && !data) {
    return (
      <p className="text-sm text-destructive px-6 pb-6">
        {rtkErrorMessage(error)}
      </p>
    );
  }

  return (
    <div className="space-y-4 p-6">
      <div>
        <p className="text-sm font-medium">Register with gateway</p>
        <p className="text-metadata text-muted-foreground">
          Paste your gateway&apos;s advertise URL. The gateway admin approves
          the request, then your enabled services appear there.
        </p>
      </div>

      {!data ? (
        <p className="text-metadata text-muted-foreground">Checking tailnet…</p>
      ) : data.tailnet_host ? (
        <p className="text-metadata text-muted-foreground">
          Tailnet dial host:{" "}
          <span className="font-mono text-foreground">{data.tailnet_host}</span>
        </p>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="gateway-advertise-url">Gateway advertise URL</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="gateway-advertise-url"
            type="url"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm"
            placeholder="http://203.0.113.1:9080/api/v1/peers/advertise"
            value={gatewayURL}
            onChange={(e) => setGatewayURL(e.target.value)}
          />
          <Button
            type="button"
            disabled={patchState.isLoading}
            onClick={() => void onSaveGatewayURL()}
          >
            Send pairing request
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!data?.advertise_configured || !approved || advertiseState.isLoading}
          onClick={() => void onAdvertiseNow()}
        >
          <RefreshCw className="size-3.5" aria-hidden />
          Push catalog now
        </Button>
        {advertise ? (
          pairing === "pending" ? (
            <Badge variant="warning">Awaiting approval</Badge>
          ) : pairing === "denied" ? (
            <Badge className="bg-destructive-tint text-destructive">Denied</Badge>
          ) : (
            <Badge variant={advertise.ok ? "success" : "warning"}>
              {advertise.ok ? "Last push OK" : "Last push failed"}
            </Badge>
          )
        ) : (
          <Badge variant="outline">Not paired</Badge>
        )}
        {advertise?.last_attempt_at && Date.parse(advertise.last_attempt_at) > 0 &&
        new Date(advertise.last_attempt_at).getFullYear() > 2000 ? (
          <span className="text-metadata text-muted-foreground">
            {relativeTime(advertise.last_attempt_at)}
          </span>
        ) : null}
      </div>

      {pairing === "pending" || pairing === "denied" ? (
        <div className="space-y-3 rounded-lg border border-border bg-muted/40 px-3 py-3">
          <p className="text-sm">
            {pairing === "pending"
              ? "The gateway admin has to approve this appliance. This is what they will see:"
              : "The gateway denied this request. Ask its admin to forget it, then send a new request."}
          </p>
          <PeerIdentityGrid identity={data?.identity} />
        </div>
      ) : null}

      {advertise?.last_error && !advertise.ok ? (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {advertise.last_error}
        </p>
      ) : null}

      {data?.advertise_configured ? (
        <div className="border-t border-border/60 pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-destructive border-destructive/30 hover:bg-destructive/10"
            disabled={unregisterState.isLoading}
            onClick={() => setConfirmUnregister(true)}
          >
            {pairing === "pending" ? "Cancel pairing request" : "Unregister from gateway"}
          </Button>
        </div>
      ) : null}

      <AlertDialog open={confirmUnregister} onOpenChange={setConfirmUnregister}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unregister from gateway?</AlertDialogTitle>
            <AlertDialogDescription>
              Stops advertising, removes backhaul routes on this box, and asks
              the gateway to drop this peer. Re-register anytime with a new save.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void onConfirmUnregister()}
            >
              Unregister
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}