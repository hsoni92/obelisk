package vault

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestArchiveLocalSnapshotPrunes(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	for i := 1; i <= 5; i++ {
		if err := ArchiveLocalSnapshot(cfg, []byte("snap"), i); err != nil {
			t.Fatal(err)
		}
	}
	ents, err := os.ReadDir(exportDir(cfg))
	if err != nil {
		t.Fatal(err)
	}
	var snaps int
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), "vault-r") {
			snaps++
		}
	}
	if snaps != maxLocalSnapshots {
		t.Fatalf("snapshots = %d, want %d", snaps, maxLocalSnapshots)
	}
}