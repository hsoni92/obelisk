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
