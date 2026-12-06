package config

import (
	"os"
	"path/filepath"
)

// VaultDir is the on-appliance store for the secrets vault SQLite database.
func VaultDir(configPath string) string {
	if d := os.Getenv("OBELISK_VAULT_DIR"); d != "" {
		return d
	}
	if applianceConfig(configPath) {
		return "/var/lib/obelisk/vault"
	}
	return filepath.Join(filepath.Dir(configPath), "vault")
}