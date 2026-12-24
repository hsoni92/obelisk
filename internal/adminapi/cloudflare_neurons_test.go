package adminapi

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCloudflareAccountID(t *testing.T) {
	got := cloudflareAccountID("https://api.cloudflare.com/client/v4/accounts/328ab7d8bedd1cb4517f176c35db133e/ai/v1")
	if got != "328ab7d8bedd1cb4517f176c35db133e" {
		t.Fatalf("got %q", got)
	}
	if bad := cloudflareAccountID("https://api.openai.com/v1"); bad != "" {
		t.Fatalf("want empty, got %q", bad)
	}
}

func TestFetchCloudflareNeurons(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"data":{"viewer":{"accounts":[{"aiInferenceAdaptiveGroups":[
			{"sum":{"totalNeurons":0.5}},
			{"sum":{"totalNeurons":1.25}}
		]}]}},"errors":null}`))
	}))
	defer srv.Close()

	used, ok := fetchCloudflareNeurons(context.Background(), srv.URL, "acc1", "tok", "2026-12-24")
	if !ok || math.Abs(used-1.75) > 1e-9 {
		t.Fatalf("got used=%v ok=%v, want 1.75 true", used, ok)
	}
	if _, ok := fetchCloudflareNeurons(context.Background(), srv.URL, "acc1", "bad", "2026-12-24"); ok {
		t.Fatal("expected failure for bad token")
	}
}
