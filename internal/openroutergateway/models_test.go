package openroutergateway

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

// fakeOpenRouter stands in for the upstream API. It gzips when asked, like the real service.
func fakeOpenRouter(t *testing.T, hits *atomic.Int64, lastAuth *atomic.Value) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		lastAuth.Store(r.Header.Get("Authorization"))
		var payload []byte
		switch r.URL.Path {
		case "/api/v1/models":
			payload = []byte(`{"data":[{"id":"openai/gpt-4o"},{"id":"meta/llama"},{"id":"anthropic/claude"}]}`)
		default:
			payload = []byte(`{"id":"gen-1","ok":true}`)
		}
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			var buf bytes.Buffer
			zw := gzip.NewWriter(&buf)
			_, _ = zw.Write(payload)
			_ = zw.Close()
			w.Header().Set("Content-Encoding", "gzip")
			payload = buf.Bytes()
		}
		_, _ = w.Write(payload)
	}))
}

func newTestGateway(t *testing.T, upstreamURL string) *Server {
	t.Helper()
	s := NewServer("")
	s.usage = nil
	s.enabled = true
	s.accessKeys = []gatewaykeys.AccessKey{
		{ID: "restricted", Value: "obk_restricted", Enabled: true, AllowedModels: []string{"openai/gpt-4o", "anthropic/claude"}},
		{ID: "open", Value: "obk_open", Enabled: true},
	}
	s.aliases = map[string]string{"acc": "acc"}
	s.selector = NewSelector([]upstreamAccount{{ID: "acc", Alias: "acc", Key: "sk-upstream", BaseURL: upstreamURL + "/api/v1"}})
	return s
}

func do(t *testing.T, h http.Handler, method, path, token, body string, acceptGzip bool) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if acceptGzip {
		req.Header.Set("Accept-Encoding", "gzip")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func modelIDs(t *testing.T, body []byte) []string {
	t.Helper()
	var doc struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatalf("bad JSON %q: %v", body, err)
	}
	var ids []string
	for _, d := range doc.Data {
		ids = append(ids, d.ID)
	}
	return ids
}

func TestGatewayEnforcesKeyModelAllowlist(t *testing.T) {
	var hits atomic.Int64
	var lastAuth atomic.Value
	up := fakeOpenRouter(t, &hits, &lastAuth)
	defer up.Close()
	s := newTestGateway(t, up.URL)
	h := s.Handler()
	chat := "/api/v1/chat/completions"

	// Restricted key: hidden models are not listed, even through gzip negotiation.
	rec := do(t, h, http.MethodGet, "/api/v1/models", "obk_restricted", "", true)
	if rec.Code != http.StatusOK {
		t.Fatalf("models status=%d body=%s", rec.Code, rec.Body)
	}
	if got := modelIDs(t, rec.Body.Bytes()); strings.Join(got, ",") != "acc/openai/gpt-4o,acc/anthropic/claude" {
		t.Fatalf("restricted listing = %v", got)
	}
	if ce := rec.Header().Get("Content-Encoding"); ce != "" {
		t.Fatalf("filtered response must be plain, got Content-Encoding=%q", ce)
	}
	if cl := rec.Header().Get("Content-Length"); cl != strconv.Itoa(rec.Body.Len()) {
		t.Fatalf("Content-Length=%q want %d", cl, rec.Body.Len())
	}
	if auth, _ := lastAuth.Load().(string); auth != "Bearer sk-upstream" {
		t.Fatalf("upstream must get the account key, got %q", auth)
	}

	// Unrestricted key still sees everything.
	rec = do(t, h, http.MethodGet, "/api/v1/models", "obk_open", "", false)
	if got := modelIDs(t, rec.Body.Bytes()); len(got) != 3 {
		t.Fatalf("open listing = %v", got)
	}

	before := hits.Load()
	for body, want := range map[string]int{
		`{"model":"meta/llama","messages":[]}`:                                 http.StatusForbidden,
		`{"model":"openai/gpt-4o:online"}`:                                     http.StatusForbidden,
		`{"model":"openai/gpt-4o","models":["anthropic/claude","meta/llama"]}`: http.StatusForbidden,
		`{"messages":[]}`: http.StatusBadRequest,
		`{not json`:       http.StatusBadRequest,
	} {
		if rec = do(t, h, http.MethodPost, chat+"/extra", "obk_restricted", body, false); rec.Code != want {
			t.Errorf("%s: status=%d want %d", body, rec.Code, want)
		}
	}
	if hits.Load() != before {
		t.Fatal("refused request must not reach upstream")
	}

	// Allowed model is forwarded.
	rec = do(t, h, http.MethodPost, chat, "obk_restricted", `{"model":"openai/gpt-4o","messages":[]}`, false)
	if rec.Code != http.StatusOK || hits.Load() != before+1 {
		t.Fatalf("allowed model status=%d hits=%d", rec.Code, hits.Load()-before)
	}

	// Hidden model endpoints look like unknown models.
	rec = do(t, h, http.MethodGet, "/api/v1/models/meta/llama/endpoints", "obk_restricted", "", false)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("hidden endpoints status=%d", rec.Code)
	}
	rec = do(t, h, http.MethodPost, "/api/v1/other", "obk_restricted", `{"model":"openai/gpt-4o"}`, false)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unlisted path status=%d", rec.Code)
	}

	// Unknown token still gets 401 regardless of allowlists.
	rec = do(t, h, http.MethodGet, "/api/v1/models", "obk_nope", "", false)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token status=%d", rec.Code)
	}
}
