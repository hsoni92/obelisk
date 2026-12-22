package adminapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/mail"
	"github.com/hsoni92/obelisk/internal/mcpgateway"
	"github.com/hsoni92/obelisk/internal/openrouter"
)

// Deleting the only key must stick, even when it was migrated from a legacy single token.
func TestDeleteAccessKeyStaysDeleted(t *testing.T) {
	s, cfg := newOpenRouterKeyTestServer(t)
	dir := config.CredentialsDir(cfg)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for file, legacy := range map[string]string{
		"openrouter.credentials.json": `{"gateway_token":"obk_legacy"}`,
		"mail.credentials.json":       `{"gateway_token":"obk_legacy"}`,
		"mcp.credentials.json":        `{"tokens":[{"id":"default","value":"obk_mcp_legacy"}]}`,
	} {
		if err := os.WriteFile(filepath.Join(dir, file), []byte(legacy), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	h := s.Handler()
	del := func(gateway, id string) int {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/v1/"+gateway+"/access-keys/"+id, nil))
		return rec.Code
	}
	count := map[string]func() int{
		"openrouter": func() int { c, _, _ := openrouter.LoadCredentials(cfg); return len(c.AccessKeys) },
		"mail":       func() int { c, _, _ := mail.LoadCredentials(cfg); return len(c.AccessKeys) },
		"mcp":        func() int { c, _, _ := mcpgateway.LoadCredentials(cfg); return len(c.AccessKeys) },
	}
	legacyID := map[string]string{"openrouter": "legacy-default", "mail": "legacy-default", "mcp": "default"}
	for gateway, keys := range count {
		if keys() != 1 {
			t.Fatalf("%s: legacy token not migrated", gateway)
		}
		if got := del(gateway, "nope"); got != http.StatusNotFound {
			t.Errorf("%s: unknown id status=%d", gateway, got)
		}
		if got := del(gateway, legacyID[gateway]); got != http.StatusOK {
			t.Errorf("%s: delete status=%d", gateway, got)
		}
		if n := keys(); n != 0 {
			t.Errorf("%s: %d keys after delete", gateway, n)
		}
	}
}
