package openroutergateway

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestNormalizeCloudflareChatBody(t *testing.T) {
	in := []byte(`{
		"model": "@cf/qwen/qwen2.5-coder-32b-instruct",
		"seed": 9007199254740993,
		"messages": [
			{"role": "system", "content": "You are helpful."},
			{"role": "user", "content": "Say hi"},
			{"role": "user", "content": [{"type": "text", "text": "already array"}]},
			{"role": "assistant", "content": null}
		]
	}`)
	out, changed := normalizeCloudflareChatBody(in)
	if !changed {
		t.Fatal("expected body to be rewritten")
	}
	if !strings.Contains(string(out), `"seed":9007199254740993`) {
		t.Fatalf("expected large integer seed preserved verbatim, got %s", out)
	}
	var doc struct {
		Messages []struct {
			Role    string `json:"role"`
			Content any    `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	wantTexts := []string{"You are helpful.", "Say hi", "already array"}
	for idx, want := range wantTexts {
		parts, ok := doc.Messages[idx].Content.([]any)
		if !ok || len(parts) != 1 {
			t.Fatalf("messages[%d].content=%#v, want 1-element array", idx, doc.Messages[idx].Content)
		}
		part := parts[0].(map[string]any)
		if part["type"] != "text" || part["text"] != want {
			t.Fatalf("messages[%d].content[0]=%#v, want text=%q", idx, part, want)
		}
	}
	// Null content left intact.
	if doc.Messages[3].Content != nil {
		t.Fatalf("messages[3].content=%#v, want nil", doc.Messages[3].Content)
	}
}

func TestNormalizeCloudflareChatBodyNoChange(t *testing.T) {
	in := []byte(`{"model":"x","messages":[{"role":"user","content":[{"type":"text","text":"hi"}]}]}`)
	out, changed := normalizeCloudflareChatBody(in)
	if changed {
		t.Fatalf("expected no rewrite, got %s", out)
	}
}

func TestDoUpstreamCloudflareNormalizesAndUpdatesContentLength(t *testing.T) {
	var (
		gotBody          []byte
		gotContentLength string
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotContentLength = r.Header.Get("Content-Length")
		gotBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[]}`))
	}))
	defer srv.Close()

	target, _ := url.Parse(srv.URL)
	s := NewServer("")
	s.client = &http.Client{Transport: rewriteHostTransport{target: target, base: http.DefaultTransport}}

	orig := []byte(`{"model":"@cf/qwen/qwen2.5-coder-32b-instruct","seed":9007199254740993,"messages":[{"role":"user","content":"Hello CF"}]}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(orig))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Content-Length", strconv.Itoa(len(orig)))

	acc := upstreamAccount{
		ID:      "cf1",
		Key:     "tok",
		Kind:    obelisk.ProviderKindOpenAICompat,
		BaseURL: "https://api.cloudflare.com/client/v4/accounts/acc1/ai/v1",
	}
	resp, err := s.doUpstream(req, orig, acc, "/chat/completions")
	if err != nil {
		t.Fatalf("doUpstream: %v", err)
	}
	resp.Body.Close()

	if len(gotBody) <= len(orig) {
		t.Fatalf("expected expanded normalized body, got len=%d (orig=%d) body=%s", len(gotBody), len(orig), gotBody)
	}
	if gotContentLength != strconv.Itoa(len(gotBody)) {
		t.Fatalf("Content-Length=%q, want %d", gotContentLength, len(gotBody))
	}
	if !strings.Contains(string(gotBody), `"seed":9007199254740993`) {
		t.Fatalf("expected seed preserved verbatim, got %s", gotBody)
	}
	if !strings.Contains(string(gotBody), `[{"text":"Hello CF","type":"text"}]`) && !strings.Contains(string(gotBody), `[{"type":"text","text":"Hello CF"}]`) {
		t.Fatalf("expected wrapped content array, got %s", gotBody)
	}
}

func TestCopyHeadersStripsContentLength(t *testing.T) {
	src := http.Header{}
	src.Set("Content-Length", "999")
	src.Set("Authorization", "Bearer client")
	src.Set("Content-Type", "application/json")
	dst := http.Header{}
	copyHeaders(dst, src, "upstream-key")
	if got := dst.Get("Content-Length"); got != "" {
		t.Fatalf("Content-Length should be stripped, got %q", got)
	}
	if got := dst.Get("Authorization"); got != "Bearer upstream-key" {
		t.Fatalf("Authorization=%q", got)
	}
	if got := dst.Get("Content-Type"); got != "application/json" {
		t.Fatalf("Content-Type=%q", got)
	}
}

func TestNormalizeReasoningMaxTokens(t *testing.T) {
	cases := []struct {
		name    string
		in      string
		changed bool
		wantKey string
		wantVal string
	}{
		{"o3 converts and preserves large seed", `{"model":"openai/o3-mini","seed":9007199254740993,"max_tokens":512}`, true, "max_completion_tokens", "512"},
		{"gpt-5 converts", `{"model":"gpt-5","max_tokens":1024}`, true, "max_completion_tokens", "1024"},
		{"existing max_completion_tokens preserved", `{"model":"o1","max_tokens":10,"max_completion_tokens":200}`, true, "max_completion_tokens", "200"},
		{"gpt-4o untouched", `{"model":"gpt-4o","max_tokens":256}`, false, "max_tokens", "256"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out, changed := normalizeReasoningMaxTokens([]byte(tc.in))
			if changed != tc.changed {
				t.Fatalf("changed=%v, want %v (out=%s)", changed, tc.changed, out)
			}
			if strings.Contains(tc.in, "9007199254740993") && !strings.Contains(string(out), "9007199254740993") {
				t.Fatalf("expected large integer seed preserved verbatim, got %s", out)
			}
			doc, err := decodeJSONObjectUseNumber(out)
			if err != nil {
				t.Fatalf("decode: %v", err)
			}
			if tc.changed {
				if _, ok := doc["max_tokens"]; ok {
					t.Fatalf("expected max_tokens removed: %s", out)
				}
			}
			got, ok := doc[tc.wantKey].(json.Number)
			if !ok || got.String() != tc.wantVal {
				t.Fatalf("%s=%v, want %s", tc.wantKey, doc[tc.wantKey], tc.wantVal)
			}
		})
	}
}
