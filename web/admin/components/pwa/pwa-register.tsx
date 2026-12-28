"use client";

import { getPeerUIContextFromPathname } from "@/lib/peer-context";
import * as React from "react";

/** Registers a minimal service worker so install prompts work on Chromium. */
export function PwaRegister() {
  React.useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    // Proxied peer UIs live under /api/v1/peers/<id>/ui/ and cannot register
    // a service worker scoped to "/".
    if (getPeerUIContextFromPathname(window.location.pathname).isPeerUI) return;
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    const onChange = () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onChange);
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => reg.update())
      .catch(() => {
        /* Offline/admin LAN installs may block SW; manifest still helps iOS. */
      });
    return () => navigator.serviceWorker.removeEventListener("controllerchange", onChange);
  }, []);
  return null;
}