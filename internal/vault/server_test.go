package vault

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestServerHandlerDoesNotPanic(t *testing.T) {
	s := &Server{}
	if h := s.Handler(); h == nil {
		t.Fatal("Handler() returned nil")
	}
}

func newTestServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	key := []byte("0123456789abcdef0123456789abcdef")
	store, err := Open(cfg, func() ([]byte, bool) { return key, true }, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := context.Background()
	if _, err := store.CreateProject(ctx, "My App"); err != nil {
		t.Fatal(err)
	}
	if err := store.PutSecret(ctx, "my-app", "production", "DATABASE_URL", "postgres://db/app", "primary"); err != nil {
		t.Fatal(err)
	}
	if err := store.PutSecret(ctx, "my-app", "production", "API_KEY", "sk-123", ""); err != nil {
		t.Fatal(err)
	}
	tok, err := store.RegenerateProjectToken(ctx, "my-app")
	if err != nil {
		t.Fatal(err)
	}
	return &Server{Store: store}, tok
}

func TestKV2AndTokenEndpoints(t *testing.T) {
	s, tok := newTestServer(t)
	h := s.Handler()

	// Unauthorized without token
	req := httptest.NewRequest(http.MethodGet, "/v1/secret/data/my-app/production/DATABASE_URL", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// KV v2 single secret with X-Vault-Token
	req = httptest.NewRequest(http.MethodGet, "/v1/secret/data/my-app/production/DATABASE_URL", nil)
	req.Header.Set("X-Vault-Token", tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("kv2 get secret = %d: %s", rec.Code, rec.Body.String())
	}
	var single struct {
		Data struct {
			Data map[string]string `json:"data"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &single); err != nil {
		t.Fatal(err)
	}
	if single.Data.Data["value"] != "postgres://db/app" {
		t.Fatalf("unexpected value: %+v", single.Data.Data)
	}

	// KV v2 full env map with Authorization: Bearer
	req = httptest.NewRequest(http.MethodGet, "/v1/secret/data/my-app/production", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("kv2 get env = %d: %s", rec.Code, rec.Body.String())
	}
	var envResp struct {
		Data struct {
			Data map[string]string `json:"data"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envResp); err != nil {
		t.Fatal(err)
	}
	if envResp.Data.Data["API_KEY"] != "sk-123" || envResp.Data.Data["DATABASE_URL"] != "postgres://db/app" {
		t.Fatalf("unexpected kv2 env data: %+v", envResp.Data.Data)
	}

	// KV v2 metadata list
	req = httptest.NewRequest(http.MethodGet, "/v1/secret/metadata/my-app/production?list=true", nil)
	req.Header.Set("X-Vault-Token", tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("kv2 list metadata = %d: %s", rec.Code, rec.Body.String())
	}
	var metaResp struct {
		Data struct {
			Keys []string `json:"keys"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &metaResp); err != nil {
		t.Fatal(err)
	}
	if len(metaResp.Data.Keys) != 2 {
		t.Fatalf("expected 2 keys, got %+v", metaResp.Data.Keys)
	}

	// Native /env?format=json
	req = httptest.NewRequest(http.MethodGet, "/v1/projects/my-app/environments/production/env?format=json", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("env json = %d: %s", rec.Code, rec.Body.String())
	}
	var flat map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &flat); err != nil {
		t.Fatal(err)
	}
	if flat["API_KEY"] != "sk-123" {
		t.Fatalf("unexpected json env: %+v", flat)
	}

	// Token lookup-self
	req = httptest.NewRequest(http.MethodGet, "/v1/auth/token/lookup-self", nil)
	req.Header.Set("X-Vault-Token", tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("lookup-self = %d: %s", rec.Code, rec.Body.String())
	}
	var lookup struct {
		Data struct {
			Policies []string          `json:"policies"`
			Meta     map[string]string `json:"meta"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &lookup); err != nil {
		t.Fatal(err)
	}
	if lookup.Data.Meta["project"] != "my-app" || len(lookup.Data.Policies) != 1 {
		t.Fatalf("unexpected lookup-self: %+v", lookup.Data)
	}

	// Token renew-self
	req = httptest.NewRequest(http.MethodPost, "/v1/auth/token/renew-self", nil)
	req.Header.Set("X-Vault-Token", tok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("renew-self = %d: %s", rec.Code, rec.Body.String())
	}
}
