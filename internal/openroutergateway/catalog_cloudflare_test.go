package openroutergateway

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestIsCloudflareWorkersAI(t *testing.T) {
	if !isCloudflareWorkersAI("https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1") {
		t.Fatal("expected Cloudflare Workers AI URL to match")
	}
	if isCloudflareWorkersAI("https://openrouter.ai/api/v1") {
		t.Fatal("did not expect OpenRouter URL to match")
	}
}

func TestParseCloudflareListingTaskFallback(t *testing.T) {
	// Deliberately use model IDs unknown to obelisk.InferCapability so the task-based fallback is exercised.
	raw := []byte(`{
		"success": true,
		"result": [
			{"name": "@cf/acme/custom-chat", "description": "Chat", "task": {"name": "Text Generation"}},
			{"name": "@cf/acme/custom-vision", "task": {"name": "Image-to-Text"}},
			{"name": "@cf/acme/custom-draw", "task": {"name": "Text-to-Image"}},
			{"name": "@cf/acme/custom-vec", "task": {"name": "Text Embeddings"}},
			{"name": "@cf/acme/custom-asr", "task": {"name": "Automatic Speech Recognition"}},
			{"name": "@cf/acme/custom-tts", "task": {"name": "Text-to-Speech"}},
			{"name": "   ", "task": {"name": "Text Generation"}}
		],
		"result_info": {"count": 7, "page": 1, "per_page": 100, "total_count": 7}
	}`)
	models, rawCount, total, err := parseCloudflareListing(raw)
	if err != nil {
		t.Fatalf("parseCloudflareListing: %v", err)
	}
	if rawCount != 7 || total != 7 || len(models) != 6 {
		t.Fatalf("got len=%d rawCount=%d total=%d, want 6/7/7", len(models), rawCount, total)
	}
	want := map[string]string{
		"@cf/acme/custom-chat":   obelisk.CapabilityChat,
		"@cf/acme/custom-vision": obelisk.CapabilityChat,
		"@cf/acme/custom-draw":   obelisk.CapabilityImages,
		"@cf/acme/custom-vec":    obelisk.CapabilityEmbeddings,
		"@cf/acme/custom-asr":    obelisk.CapabilityTranscription,
		"@cf/acme/custom-tts":    obelisk.CapabilitySpeech,
	}
	for _, m := range models {
		if got := want[m.id]; m.capability != got {
			t.Fatalf("model %s: capability=%q, want %q", m.id, m.capability, got)
		}
	}
}

type rewriteHostTransport struct {
	target *url.URL
	base   http.RoundTripper
}

func (rt rewriteHostTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	cloned := req.Clone(req.Context())
	cloned.URL.Scheme = rt.target.Scheme
	cloned.URL.Host = rt.target.Host
	return rt.base.RoundTrip(cloned)
}

func TestFetchCloudflareListingPaginationDedupAndCache(t *testing.T) {
	var hits atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/client/v4/accounts/acc1/ai/models/search" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		page := r.URL.Query().Get("page")
		var items []map[string]any
		switch page {
		case "1":
			// 100 raw entries including one empty name and one duplicate to ensure pagination doesn't stop early.
			for i := 0; i < 99; i++ {
				items = append(items, map[string]any{
					"name": fmt.Sprintf("@cf/acme/model-%d", i),
					"task": map[string]any{"name": "Text Generation"},
				})
			}
			items = append(items, map[string]any{
				"name": "",
				"task": map[string]any{"name": "Text Generation"},
			})
		case "2":
			items = []map[string]any{
				{"name": "@cf/acme/model-0", "task": map[string]any{"name": "Text Generation"}}, // dup
				{"name": "@cf/acme/model-99", "task": map[string]any{"name": "Text Generation"}},
			}
		default:
			t.Errorf("unexpected page %q", page)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"success": true,
			"result":  items,
			"result_info": map[string]any{
				"count":       len(items),
				"page":        1,
				"per_page":    100,
				"total_count": 102,
			},
		})
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	s := NewServer("")
	s.client = &http.Client{Transport: rewriteHostTransport{target: u, base: http.DefaultTransport}}
	acc := upstreamAccount{
		ID:      "cf1",
		Alias:   "cf",
		Key:     "tok",
		Kind:    obelisk.ProviderKindOpenAICompat,
		BaseURL: "https://api.cloudflare.com/client/v4/accounts/acc1/ai/v1",
	}

	models, fail := s.listModels(context.Background(), acc)
	if fail != nil {
		t.Fatalf("listModels failed: status=%d body=%s", fail.status, fail.body)
	}
	if len(models) != 100 {
		t.Fatalf("got %d unique models across 2 pages, want 100", len(models))
	}
	if hits.Load() != 2 {
		t.Fatalf("hits=%d, want 2 pages", hits.Load())
	}

	// Second call must hit cache.
	models2, fail2 := s.listModels(context.Background(), acc)
	if fail2 != nil || len(models2) != 100 {
		t.Fatalf("cached listModels failed: len=%d fail=%+v", len(models2), fail2)
	}
	if hits.Load() != 2 {
		t.Fatalf("expected cache hit (2 total requests), got %d", hits.Load())
	}
}

func TestFetchCloudflareListingError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"bad token"}`))
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	s := NewServer("")
	s.client = &http.Client{Transport: rewriteHostTransport{target: u, base: http.DefaultTransport}}
	acc := upstreamAccount{
		ID:      "cf-err",
		Alias:   "cf",
		Key:     "bad",
		Kind:    obelisk.ProviderKindOpenAICompat,
		BaseURL: "https://api.cloudflare.com/client/v4/accounts/acc1/ai/v1",
	}

	_, fail := s.fetchCloudflareListing(context.Background(), acc)
	if fail == nil || fail.status != http.StatusUnauthorized {
		t.Fatalf("expected 401 failure, got %+v", fail)
	}
}

func TestServeModelsEmptyAliasGuard(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"acme/model-x","object":"model"}]}`))
	}))
	defer srv.Close()

	s := NewServer("")
	s.usage = nil
	s.enabled = true
	acc := upstreamAccount{ID: "noalias", Alias: "", Key: "k", Kind: obelisk.ProviderKindOpenAICompat, BaseURL: srv.URL + "/v1"}
	key := gatewaykeys.AccessKey{ID: "k1", Enabled: true, AllowedModels: []string{"acme/model-x"}}

	req := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	rec := httptest.NewRecorder()
	s.serveModels(rec, req, key, []upstreamAccount{acc}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var doc struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(doc.Data) != 1 || doc.Data[0].ID != "acme/model-x" {
		t.Fatalf("expected unprefixed acme/model-x, got %+v", doc.Data)
	}
}
