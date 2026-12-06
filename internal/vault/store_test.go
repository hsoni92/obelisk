package vault

import (
	"context"
	"path/filepath"
	"testing"
)

func TestVaultCRUDAndDotenv(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	key := []byte("0123456789abcdef0123456789abcdef")
	store, err := Open(cfg, func() ([]byte, bool) { return key, true }, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()
	if _, err := store.CreateProject(ctx, "My SaaS"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateEnvironment(ctx, "my-saas", "development"); err != nil {
		t.Fatal(err)
	}
	if err := store.PutSecret(ctx, "my-saas", "development", "API_KEY", "secret-value", "main key"); err != nil {
		t.Fatal(err)
	}
	got, err := store.GetSecret(ctx, "my-saas", "development", "API_KEY")
	if err != nil || got.Value != "secret-value" {
		t.Fatalf("GetSecret = %+v, %v", got, err)
	}
	envBody, err := store.ExportDotenv(ctx, "my-saas", "development")
	if err != nil || envBody == "" {
		t.Fatalf("ExportDotenv = %q, %v", envBody, err)
	}
	rev, err := Revision(cfg)
	if err != nil || rev < 1 {
		t.Fatalf("revision = %d, %v", rev, err)
	}
}