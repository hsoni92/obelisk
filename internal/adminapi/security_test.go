package adminapi

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSecurityHandlersValidation(t *testing.T) {
	t.Setenv("OBELISK_SECURITY_REPORTS_DIR", t.TempDir())
	t.Setenv("OBELISK_SECURITY_SOCKET", t.TempDir()+"/missing.sock")

	s := &Server{ConfigPath: "/nonexistent/obelisk.yaml"}
	h := s.Handler()

	t.Run("overview returns 200 not_enabled", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/security/overview", nil)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", rr.Code, rr.Body.String())
		}
	})

	t.Run("aide baseline requires confirm=true", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/security/aide/baseline", bytes.NewBufferString(`{"confirm":false}`))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", rr.Code)
		}
	})

	t.Run("scans/run rejects unknown tool", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/security/scans/run", bytes.NewBufferString(`{"tool":"rm"}`))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", rr.Code)
		}
	})

	t.Run("unban rejects empty IP", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/security/crowdsec/decisions/delete", bytes.NewBufferString(`{}`))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", rr.Code)
		}
	})

	t.Run("external scan import and list", func(t *testing.T) {
		body := `{"tool":"nmap","target":"203.0.113.10","openPorts":[22,9080,9443]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/security/external-scans", bytes.NewBufferString(body))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusCreated {
			t.Fatalf("expected 201, got %d: %s", rr.Code, rr.Body.String())
		}
		getReq := httptest.NewRequest(http.MethodGet, "/api/v1/security/external-scans", nil)
		getRR := httptest.NewRecorder()
		h.ServeHTTP(getRR, getReq)
		if getRR.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", getRR.Code)
		}
	})
}
