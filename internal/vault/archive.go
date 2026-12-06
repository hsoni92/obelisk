package vault

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const maxLocalSnapshots = 3

// ArchiveLocalSnapshot keeps a plaintext SQLite image on disk for local recovery.
func ArchiveLocalSnapshot(configPath string, snap []byte, revision int) error {
	if len(snap) == 0 || revision < 1 {
		return nil
	}
	if err := ensureDir(exportDir(configPath)); err != nil {
		return err
	}
	name := fmt.Sprintf("vault-r%04d.db", revision)
	dest := filepath.Join(exportDir(configPath), name)
	tmp := dest + ".tmp"
	if err := os.WriteFile(tmp, snap, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return pruneLocalSnapshots(configPath)
}

func pruneLocalSnapshots(configPath string) error {
	dir := exportDir(configPath)
	ents, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var files []string
	for _, e := range ents {
		if e.IsDir() {
			continue
		}
		if strings.HasPrefix(e.Name(), "vault-r") && strings.HasSuffix(e.Name(), ".db") {
			files = append(files, e.Name())
		}
	}
	if len(files) <= maxLocalSnapshots {
		return nil
	}
	sort.Sort(sort.Reverse(sort.StringSlice(files)))
	for _, name := range files[maxLocalSnapshots:] {
		_ = os.Remove(filepath.Join(dir, name))
	}
	return nil
}