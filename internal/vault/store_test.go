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
	envs, err := store.ListEnvironments(ctx, "my-saas")
	if err != nil || len(envs) != len(DefaultEnvironments) {
		t.Fatalf("default environments = %+v, %v", envs, err)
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

func TestDeleteProjectAndEnvironment(t *testing.T) {
	dir := t.TempDir()
	key := []byte("0123456789abcdef0123456789abcdef")
	store, err := Open(filepath.Join(dir, "obelisk.yaml"), func() ([]byte, bool) { return key, true }, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()
	if _, err := store.CreateProject(ctx, "Demo"); err != nil {
		t.Fatal(err)
	}
	if err := store.PutSecret(ctx, "demo", "staging", "K", "v", ""); err != nil {
		t.Fatal(err)
	}
	tok, err := store.RegenerateProjectToken(ctx, "demo")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteEnvironment(ctx, "demo", "staging"); err != nil {
		t.Fatal(err)
	}
	if err := store.CheckToken(ctx, tok, "demo", "production", false); err != nil {
		t.Fatalf("project token should work for other envs: %v", err)
	}
	if err := store.DeleteProject(ctx, "demo"); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteProject(ctx, "demo"); err != ErrNotFound {
		t.Fatalf("second delete = %v, want ErrNotFound", err)
	}
	if envs, _ := store.ListEnvironments(ctx, "demo"); len(envs) != 0 {
		t.Fatalf("environments left: %+v", envs)
	}
}

func TestRegenerateProjectTokenInvalidatesPrevious(t *testing.T) {
	dir := t.TempDir()
	key := []byte("0123456789abcdef0123456789abcdef")
	store, err := Open(filepath.Join(dir, "obelisk.yaml"), func() ([]byte, bool) { return key, true }, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()
	if _, err := store.CreateProject(ctx, "App"); err != nil {
		t.Fatal(err)
	}
	first, err := store.RegenerateProjectToken(ctx, "app")
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.RegenerateProjectToken(ctx, "app")
	if err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatal("expected distinct tokens")
	}
	if err := store.CheckToken(ctx, first, "app", "development", false); err == nil {
		t.Fatal("old token should be revoked")
	}
	if err := store.CheckToken(ctx, second, "app", "staging", false); err != nil {
		t.Fatalf("new token should work: %v", err)
	}
}