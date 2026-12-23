/** Stable exposure gateway refs (match pkg/obelisk exposure_members.go). */
export const EXPOSURE_OPENROUTER = "exposure/openrouter";
export const EXPOSURE_MAIL = "exposure/mail";

export const EXPOSURE_MEMBER_REFS = [EXPOSURE_OPENROUTER, EXPOSURE_MAIL] as const;

export function exposureMemberLabel(ref: string): string {
  switch (ref) {
    case EXPOSURE_OPENROUTER:
      return "OpenRouter gateway";
    case EXPOSURE_MAIL:
      return "Mail gateway";
    default:
      return ref;
  }
}

export function isExposureMemberRef(ref: string): boolean {
  return (EXPOSURE_MEMBER_REFS as readonly string[]).includes(ref);
}

/** Stable deployment member ref prefix (matches pkg/obelisk deployment_members.go). */
export const DEPLOYMENT_MEMBER_PREFIX = "deployment/";

export function deploymentMemberRef(name: string, peerID?: string): string {
  const n = name.trim();
  const p = peerID?.trim();
  return p ? `${DEPLOYMENT_MEMBER_PREFIX}${p}/${n}` : `${DEPLOYMENT_MEMBER_PREFIX}${n}`;
}

export function isDeploymentMemberRef(ref: string): boolean {
  if (!ref.startsWith(DEPLOYMENT_MEMBER_PREFIX)) return false;
  const rest = ref.slice(DEPLOYMENT_MEMBER_PREFIX.length);
  return rest.length > 0 && !rest.startsWith("/") && !rest.endsWith("/");
}

export function deploymentMemberLabel(ref: string): string {
  if (!isDeploymentMemberRef(ref)) return ref;
  const rest = ref.slice(DEPLOYMENT_MEMBER_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash >= 0) {
    const peerID = rest.slice(0, slash);
    const name = rest.slice(slash + 1);
    return `${name} (${peerID})`;
  }
  return rest;
}