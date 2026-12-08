/** Vault secret pointer stored in deployment `secret_ref` fields. */
export function formatVaultSecretRef(project: string, env: string, name: string): string {
  return `${project}/${env}/${name}`;
}

export function parseVaultSecretRef(ref: string): { project: string; env: string; name: string } | null {
  const trimmed = ref.trim().replace(/^secret:/, "").replace(/^vault:/, "");
  const parts = trimmed.split("/");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { project: parts[0]!, env: parts[1]!, name: parts[2]! };
}

export function vaultRefLabel(projectName: string, env: string, secretName: string): string {
  return `${projectName} · ${env} · ${secretName}`;
}