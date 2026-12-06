package vault

import (
	"context"
	"path/filepath"
	"testing"
)

func TestRevisionBumpMatchesPushWatermark(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	key := []byte("0123456789abcdef0123456789abcdef")
	store, err := Open(cfg, func() ([]byte, bool) { return key, true }, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()
	if _, err := store.CreateProject(ctx, "app"); err != nil {
		t.Fatal(err)
	}
	rev, err := Revision(cfg)
	if err != nil || rev != 1 {
		t.Fatalf("revision = %d, %v", rev, err)
	}
	if !PushPending(cfg) {
		t.Fatal("expected push pending after mutation")
	}
	if err := MarkRevisionPushed(cfg, 1); err != nil {
		t.Fatal(err)
	}
	if PushPending(cfg) {
		t.Fatal("expected push caught up")
	}
}