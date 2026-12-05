"use client";

import * as React from "react";

/** Matches Tailwind `md` — sidebar layout vs mobile shell. */
export const MOBILE_BREAKPOINT_PX = 768;

export function useIsMobile() {
  const [mobile, setMobile] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return mobile;
}