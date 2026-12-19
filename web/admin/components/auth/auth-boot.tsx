"use client";

import { AuthSkeleton } from "@/components/skeletons";
import { useGetBlueprintStatusQuery } from "@/lib/api";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Routes "/" once the session state is known. Until then it shows a neutral
 * screen, so a signed-in user never sees the sign-in page first.
 */
export function AuthBoot() {
  const router = useRouter();
  const { data, error, isError } = useGetBlueprintStatusQuery(undefined, {
    pollingInterval: 5000,
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reset-pwa") === "1") {
      void (async () => {
        try {
          if ("serviceWorker" in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
          }
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
        } finally {
          window.location.replace("/");
        }
      })();
      return;
    }

    const peerMatch = /^(\/api\/v1\/peers\/[^/]+\/ui)(?:\/|$)/.exec(
      window.location.pathname,
    );
    const navigate = (path: string) => {
      if (peerMatch) {
        window.location.replace(`${peerMatch[1]}${path}`);
      } else {
        router.replace(path);
      }
    };

    if (!data) {
      if (isError) navigate("/login");
      return;
    }
    if (!data.authenticated) {
      navigate("/login");
      return;
    }
    const onboard =
      data.needs_onboarding ||
      (!data.repository && (data.bundle_present || data.import_required));
    navigate(onboard ? "/onboard" : "/overview");
  }, [data, error, isError, router]);

  return <AuthSkeleton caption="Checking session" />;
}
