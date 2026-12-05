"use client";

import * as React from "react";

/** Registers a minimal service worker so install prompts work on Chromium. */
export function PwaRegister() {
  React.useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      /* Offline/admin LAN installs may block SW; manifest still helps iOS. */
    });
  }, []);
  return null;
}