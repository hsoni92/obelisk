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

func TestCheckModelAccess(t *testing.T) {
	allowed := []string{"openai/gpt-4o", "anthropic/claude"}
	chat := "/api/v1/chat/completions"
	cases := []struct {
		name       string
		method     string
		path       string
		body       string
		wantStatus int
		wantFilter bool
	}{
		{"models listing is filtered", http.MethodGet, "/api/v1/models", "", 0, true},
		{"allowed model endpoints", http.MethodGet, "/api/v1/models/openai/gpt-4o/endpoints", "", 0, false},
		{"hidden model endpoints look missing", http.MethodGet, "/api/v1/models/meta/llama/endpoints", "", http.StatusNotFound, false},
		{"malformed model subpath", http.MethodGet, "/api/v1/models/user", "", http.StatusNotFound, false},
		{"allowed chat model", http.MethodPost, chat, `{"model":"openai/gpt-4o"}`, 0, false},
		{"hidden chat model", http.MethodPost, chat, `{"model":"meta/llama"}`, http.StatusForbidden, false},
		{"model variant is not the allowed model", http.MethodPost, chat, `{"model":"openai/gpt-4o:online"}`, http.StatusForbidden, false},
		{"fallback list with hidden member", http.MethodPost, chat, `{"model":"openai/gpt-4o","models":["anthropic/claude","meta/llama"]}`, http.StatusForbidden, false},
		{"fallback list all allowed", http.MethodPost, chat, `{"model":"openai/gpt-4o","models":["anthropic/claude"]}`, 0, false},
		{"missing model is rejected", http.MethodPost, chat, `{"messages":[]}`, http.StatusBadRequest, false},
		{"invalid JSON is rejected", http.MethodPost, chat, `{not json`, http.StatusBadRequest, false},
		{"embeddings checked too", http.MethodPost, "/api/v1/embeddings", `{"model":"meta/llama"}`, http.StatusForbidden, false},
		{"generation lookup not model-bound", http.MethodGet, "/api/v1/generation", "", 0, false},
		{"chat subpath cannot skip the model check", http.MethodPost, chat + "/extra", `{"model":"meta/llama"}`, http.StatusForbidden, false},
		{"chat subpath without model is rejected", http.MethodPost, chat + "/extra", `{}`, http.StatusBadRequest, false},
		{"unrecognized path fails closed", http.MethodPost, "/api/v1/other", `{"model":"openai/gpt-4o"}`, http.StatusNotFound, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := checkModelAccess(tc.method, tc.path, []byte(tc.body), allowed)
			if d.status != tc.wantStatus {
				t.Fatalf("status=%d want %d (msg=%q)", d.status, tc.wantStatus, d.msg)
			}
			if d.filterModels != tc.wantFilter {
				t.Fatalf("filterModels=%v want %v", d.filterModels, tc.wantFilter)
			}
		})
	}
}

func TestFilterModelsBody(t *testing.T) {
	in := `{"data":[{"id":"openai/gpt-4o","name":"GPT"},{"id":"meta/llama","name":"L"},{"id":"anthropic/claude","pricing":{"prompt":"1"}}],"extra":true}`
	out, err := filterModelsBody([]byte(in), []string{"anthropic/claude", "openai/gpt-4o"})
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
		Extra bool `json:"extra"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Data) != 2 || doc.Data[0].ID != "openai/gpt-4o" || doc.Data[1].ID != "anthropic/claude" {
		t.Fatalf("filtered data = %+v", doc.Data)
	}
	if !doc.Extra {
		t.Fatal("top-level fields must be preserved")
	}
	if strings.Contains(string(out), "meta/llama") {
		t.Fatal("hidden model leaked into filtered body")
	}
	none, err := filterModelsBody([]byte(in), []string{"nothing/here"})
	if err != nil || !strings.Contains(string(none), `"data":[]`) {
		t.Fatalf("expected empty data array, got %s err=%v", none, err)
	}
	if _, err := filterModelsBody([]byte(`{"error":"x"}`), []string{"a"}); err == nil {
		t.Fatal("response without data must fail closed")
	}
}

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
	s.selector = NewSelector([]upstreamAccount{{ID: "acc", Key: "sk-upstream", BaseURL: upstreamURL + "/api/v1"}})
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
	if got := modelIDs(t, rec.Body.Bytes()); strings.Join(got, ",") != "openai/gpt-4o,anthropic/claude" {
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

	// Hidden model is refused before any upstream call.
	before := hits.Load()
	rec = do(t, h, http.MethodPost, chat, "obk_restricted", `{"model":"meta/llama","messages":[]}`, false)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("hidden model status=%d", rec.Code)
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

	// Unknown token still gets 401 regardless of allowlists.
	rec = do(t, h, http.MethodGet, "/api/v1/models", "obk_nope", "", false)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token status=%d", rec.Code)
	}
}
