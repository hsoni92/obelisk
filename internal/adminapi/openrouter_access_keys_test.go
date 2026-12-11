package adminapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/openrouter"
)

func newOpenRouterKeyTestServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("OBELISK_CREDENTIALS_DIR", filepath.Join(dir, "creds"))
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := os.WriteFile(cfg, []byte("deployment:\n  role: local\n  profile: vps\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return &Server{ConfigPath: cfg}, cfg
}

func decodeAccessKeyView(t *testing.T, rec *httptest.ResponseRecorder) createAccessKeyResponse {
	t.Helper()
	var out createAccessKeyResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return out
}

func TestOpenRouterAccessKeyModelAllowlistLifecycle(t *testing.T) {
	s, cfg := newOpenRouterKeyTestServer(t)

	// Create with an allowlist: normalized (trimmed, de-duplicated, sorted).
	body := `{"name":"vercel","expires_in":"never","allowed_models":[" openai/gpt-4o ","anthropic/claude","openai/gpt-4o"]}`
	rec := httptest.NewRecorder()
	s.handlePostOpenRouterAccessKey(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("create status=%d body=%s", rec.Code, rec.Body)
	}
	created := decodeAccessKeyView(t, rec)
	want := []string{"anthropic/claude", "openai/gpt-4o"}
	if !reflect.DeepEqual(created.AccessKey.AllowedModels, want) {
		t.Fatalf("created allowlist = %v want %v", created.AccessKey.AllowedModels, want)
	}
	id := created.AccessKey.ID

	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(creds.AccessKeys[0].AllowedModels, want) {
		t.Fatalf("persisted allowlist = %v", creds.AccessKeys[0].AllowedModels)
	}

	// Omitting allowed_models leaves it unchanged.
	rec = patchAccessKey(t, s, id, `{"enabled":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch enabled status=%d body=%s", rec.Code, rec.Body)
	}
	creds, _, _ = openrouter.LoadCredentials(cfg)
	if !reflect.DeepEqual(creds.AccessKeys[0].AllowedModels, want) || creds.AccessKeys[0].Enabled {
		t.Fatalf("enabled-only patch changed allowlist or ignored enabled: %+v", creds.AccessKeys[0])
	}

	// An explicit empty list clears the allowlist, meaning all models.
	rec = patchAccessKey(t, s, id, `{"allowed_models":[]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear status=%d body=%s", rec.Code, rec.Body)
	}
	creds, _, _ = openrouter.LoadCredentials(cfg)
	if len(creds.AccessKeys[0].AllowedModels) != 0 {
		t.Fatalf("allowlist not cleared: %v", creds.AccessKeys[0].AllowedModels)
	}

	// Invalid ids are rejected and nothing is written.
	rec = patchAccessKey(t, s, id, `{"allowed_models":["bad id"]}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid id status=%d", rec.Code)
	}
	creds, _, _ = openrouter.LoadCredentials(cfg)
	if len(creds.AccessKeys[0].AllowedModels) != 0 {
		t.Fatal("rejected patch must not change stored allowlist")
	}

	// Empty PATCH is still a no-op error.
	if rec = patchAccessKey(t, s, id, `{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty patch status=%d", rec.Code)
	}
}

func patchAccessKey(t *testing.T, s *Server, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/openrouter/access-keys/"+id, strings.NewReader(body))
	req.SetPathValue("id", id)
	rec := httptest.NewRecorder()
	s.handlePatchOpenRouterAccessKey(rec, req)
	return rec
}

func TestFetchOpenRouterModelsCatalog(t *testing.T) {
	var sawAuth string
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"data":[{"id":"openai/gpt-4o","name":"OpenAI: GPT-4o"},{"id":"x/no-name"},{"id":"  "}]}`))
	}))
	defer up.Close()
	prev := openRouterModelsURL
	openRouterModelsURL = up.URL
	defer func() { openRouterModelsURL = prev }()

	models, err := fetchOpenRouterModels()
	if err != nil {
		t.Fatal(err)
	}
	want := []openRouterModelOption{
		{ID: "openai/gpt-4o", Name: "OpenAI: GPT-4o"},
		{ID: "x/no-name", Name: "x/no-name"},
	}
	if !reflect.DeepEqual(models, want) {
		t.Fatalf("models = %+v", models)
	}
	if sawAuth != "" {
		t.Fatal("catalog fetch must not send credentials")
	}
}

func TestFetchOpenRouterModelsUpstreamError(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "down", http.StatusServiceUnavailable)
	}))
	defer up.Close()
	prev := openRouterModelsURL
	openRouterModelsURL = up.URL
	defer func() { openRouterModelsURL = prev }()
	if _, err := fetchOpenRouterModels(); err == nil {
		t.Fatal("expected error for non-200 upstream")
	}
}

func TestModelCatalogCachesWithinTTL(t *testing.T) {
	var c modelCatalog
	calls := 0
	fetch := func() ([]openRouterModelOption, error) {
		calls++
		return []openRouterModelOption{{ID: "a/b", Name: "A"}}, nil
	}
	t0 := time.Now()
	if _, err := c.get(t0, fetch); err != nil {
		t.Fatal(err)
	}
	if _, err := c.get(t0.Add(openRouterCatalogTTL/2), fetch); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("fetch called %d times within TTL, want 1", calls)
	}
	if _, err := c.get(t0.Add(openRouterCatalogTTL+time.Second), fetch); err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatalf("fetch called %d times after TTL, want 2", calls)
	}
}
