package deployments

import (
	"fmt"
	"strings"
)

// VaultSecretRef encodes project ID, environment name, and secret name.
// Format: "{project}/{env}/{name}" (no leading vault: prefix).
type VaultSecretRef struct {
	Project string
	Env     string
	Name    string
}

func FormatVaultSecretRef(project, env, name string) string {
	return project + "/" + env + "/" + name
}

func ParseVaultSecretRef(ref string) (VaultSecretRef, error) {
	ref = strings.TrimSpace(ref)
	ref = strings.TrimPrefix(ref, "secret:")
	ref = strings.TrimPrefix(ref, "vault:")
	parts := strings.Split(ref, "/")
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" {
		return VaultSecretRef{}, fmt.Errorf("invalid vault secret ref %q (want project/env/name)", ref)
	}
	return VaultSecretRef{Project: parts[0], Env: parts[1], Name: parts[2]}, nil
}