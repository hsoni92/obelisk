package vault

import (
	"os"
	"path/filepath"

	"github.com/hsoni92/obelisk/internal/config"
)

func dataDir(configPath string) string {
	return config.VaultDir(configPath)
}

func dbPath(configPath string) string {
	return filepath.Join(dataDir(configPath), "vault.db")
}

func metaPath(configPath string) string {
	return filepath.Join(dataDir(configPath), "meta.json")
}

func exportDir(configPath string) string {
	return filepath.Join(dataDir(configPath), "export")
}

func ensureDir(path string) error {
	return os.MkdirAll(path, 0o700)
}