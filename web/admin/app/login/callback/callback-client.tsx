"use client";

import { GitHubErrorScreen } from "@/components/blueprint/github-error-screen";
import { AuthSkeleton } from "@/components/skeletons";
import {
  githubHealthFromError,
  rtkErrorMessage,
  useCompleteGitHubCallbackMutation,
  type GitHubHealth,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import {
  consumePendingOAuthPeer,
  getPeerUIContextFromPathname,
} from "@/lib/peer-context";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const inFlight = new Map<string, Promise<void>>();

function finishGitHubOAuth(
  complete: ReturnType<typeof useCompleteGitHubCallbackMutation>[0],
  router: ReturnType<typeof useRouter>,
  code: string,
  state: string,
): Promise<void> {
  let run = inFlight.get(state);
  if (!run) {
    run = complete({ code, state })
      .unwrap()
      .then(() => {
        router.replace("/onboard");
      })
      .finally(() => {
        inFlight.delete(state);
      });
    inFlight.set(state, run);
  }
  return run;
}

export function CallbackClient() {
  const params = useSearchParams();
  const router = useRouter();
  const [complete] = useCompleteGitHubCallbackMutation();
  const [asyncFailed, setAsyncFailed] = useState(false);
  const [githubError, setGithubError] = useState<GitHubHealth | null>(null);
  const toasted = useRef(false);
  const relayTargetRef = useRef<string | null>(null);
  const relayHandledRef = useRef(false);

  const code = params.get("code");
  const state = params.get("state");
  const oauthError = params.get("error_description") || params.get("error");
  const syncFailed =
    Boolean(oauthError) || (!oauthError && (!code || !state));

  // If browser OAuth was initiated from a peered Admin UI, GitHub returns to
  // the gateway's registered /login/callback URL. Perform the relay check inside
  // the effects with a persistent ref so we never race to exchange the peer's
  // single-use code/state on the gateway.
  useEffect(() => {
    if (!relayHandledRef.current) {
      relayHandledRef.current = true;
      const peerCtx = getPeerUIContextFromPathname(window.location.pathname);
      if (!peerCtx.isPeerUI) {
        const pendingPeerId = consumePendingOAuthPeer();
        if (pendingPeerId) {
          const target = `/api/v1/peers/${encodeURIComponent(pendingPeerId)}/ui/login/callback${window.location.search}`;
          relayTargetRef.current = target;
          window.location.replace(target);
          return;
        }
      }
    }
    if (relayTargetRef.current) return;
    if (syncFailed) {
      if (!toasted.current) {
        toasted.current = true;
        toast.error(
          oauthError ?? "GitHub did not return an authorization code",
        );
      }
      return;
    }
    if (!code || !state) return;
    let cancelled = false;
    void finishGitHubOAuth(complete, router, code, state).catch((e) => {
      if (!cancelled) {
        // GitHub refused the sign-in (rate limit, 401/402/403, SSO, outage):
        // show the real reason on a dedicated screen instead of a generic toast.
        const gh = githubHealthFromError(e);
        if (gh?.blocking) {
          setGithubError(gh);
          setAsyncFailed(true);
          return;
        }
        if (!toasted.current) {
          toasted.current = true;
          toast.error(rtkErrorMessage(e));
        }
        setAsyncFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [syncFailed, oauthError, code, state, complete, router]);

  const failed = syncFailed || asyncFailed;

  if (githubError) {
    // The authorization code is single use, so recovery means signing in again.
    return (
      <GitHubErrorScreen
        health={githubError}
        context="callback"
        backHref="/login"
        onRecovered={() => router.replace("/login")}
      />
    );
  }

  if (failed) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-body text-muted-foreground">
          GitHub sign-in could not be completed.
        </p>
        <Link href="/login" className="text-sm font-medium text-link">
          Back to sign in
        </Link>
      </div>
    );
  }

  return <AuthSkeleton caption="Finishing GitHub sign-in" />;
}