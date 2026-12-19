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
