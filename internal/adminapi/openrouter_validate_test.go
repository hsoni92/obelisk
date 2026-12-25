package adminapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestValidateProviderOpenAICompat(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer good" {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"gpt-4o"},{"id":"gpt-4o-mini"}]}`))
	}))
	defer srv.Close()
	ctx := context.Background()
	kind := obelisk.ProviderKindOpenAICompat

	ok := validateProvider(ctx, validateProviderRequest{Kind: kind, BaseURL: srv.URL + "/v1", APIKey: "good"}, nil)
	if !ok.OK || ok.Models == nil || ok.Models.Count != 2 {
		t.Fatalf("want ok with 2 models, got %+v", ok)
	}
	if bad := validateProvider(ctx, validateProviderRequest{Kind: kind, BaseURL: srv.URL + "/v1", APIKey: "bad"}, nil); bad.OK {
		t.Fatalf("bad key should fail: %+v", bad)
	}
	if nf := validateProvider(ctx, validateProviderRequest{Kind: kind, BaseURL: srv.URL, APIKey: "good"}, nil); nf.OK {
		t.Fatalf("missing /models should fail: %+v", nf)
	}
	existing := []obelisk.OpenRouterAccount{{ID: "a", Label: "dup", KeyFingerprint: openrouter.FingerprintKey("good")}}
	if d := validateProvider(ctx, validateProviderRequest{Kind: kind, BaseURL: srv.URL + "/v1", APIKey: "good"}, existing); d.OK || d.Duplicate == nil {
		t.Fatalf("duplicate not detected: %+v", d)
	}
	if u := validateProvider(ctx, validateProviderRequest{Kind: kind, BaseURL: "nope", APIKey: "x"}, nil); u.OK {
		t.Fatalf("bad url should fail")
	}
}

func TestDetectProvider(t *testing.T) {
	cases := []struct{ url, key, want string }{
		{"https://api.groq.com/openai/v1", "x", "groq"},
		{"https://my-res.openai.azure.com/openai", "x", "azure"},
		{"https://openrouter.ai/api/v1", "x", "openrouter"},
		{"https://api.cloudflare.com/client/v4/accounts/328ab7d8bedd1cb4517f176c35db133e/ai/v1", "x", "cloudflare"},
		{"http://localhost:11434/v1", "x", "ollama"},
		{"https://llm.internal.example.com/v1", "gsk_abc", "groq"},
		{"https://llm.internal.example.com/v1", "sk-123", ""},
	}
	for _, c := range cases {
		got := ""
		if p := detectProvider(c.url, c.key); p != nil {
			got = p.ID
		}
		if got != c.want {
			t.Errorf("detectProvider(%q,%q)=%q want %q", c.url, c.key, got, c.want)
		}
	}
}

func TestDomainProviderName(t *testing.T) {
	for in, want := range map[string]string{
		"https://api.dl.new/v1":          "dl.new",
		"https://llm.example.co.uk/v1":   "example.co.uk",
		"http://10.0.0.5:9000/v1":        "10.0.0.5",
		"https://foo.bar.example.com/v1": "example.com",
	} {
		if got := domainProviderName(in); got != want {
			t.Errorf("%q = %q want %q", in, got, want)
		}
	}
}

func TestModelsListURL(t *testing.T) {
	cases := []struct{ in, want string }{
		{
			"https://api.cloudflare.com/client/v4/accounts/328ab7d8bedd1cb4517f176c35db133e/ai/v1",
			"https://api.cloudflare.com/client/v4/accounts/328ab7d8bedd1cb4517f176c35db133e/ai/models/search?per_page=100",
		},
		{
			"https://openrouter.ai/api/v1",
			"https://openrouter.ai/api/v1/models?output_modalities=all",
		},
		{
			"https://api.openai.com/v1",
			"https://api.openai.com/v1/models",
		},
	}
	for _, c := range cases {
		if got := modelsListURL(c.in); got != c.want {
			t.Errorf("modelsListURL(%q) = %q want %q", c.in, got, c.want)
		}
	}
}

func TestPostCompletionProbe(t *testing.T) {
	for _, code := range []int{200, 401, 403, 404} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer k" {
				t.Errorf("unexpected request %s auth=%q", r.Method, r.Header.Get("Authorization"))
			}
			w.WriteHeader(code)
		}))
		got, err := postCompletionProbe(context.Background(), srv.URL, "k", "m")
		srv.Close()
		if err != nil || got != code {
			t.Errorf("status %d: got %d err %v", code, got, err)
		}
	}
}
