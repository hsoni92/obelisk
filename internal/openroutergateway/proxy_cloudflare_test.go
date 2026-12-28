package openroutergateway

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestNormalizeCloudflareChatBody(t *testing.T) {
	in := []byte(`{
		"model": "@cf/qwen/qwen2.5-coder-32b-instruct",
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
	var doc struct {
		Messages []struct {
			Role    string `json:"role"`
			Content any    `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	// First two string messages become content-part arrays.
	for _, idx := range []int{0, 1} {
		parts, ok := doc.Messages[idx].Content.([]any)
		if !ok || len(parts) != 1 {
			t.Fatalf("messages[%d].content=%#v, want 1-element array", idx, doc.Messages[idx].Content)
		}
		part := parts[0].(map[string]any)
		if part["type"] != "text" || part["text"] == "" {
			t.Fatalf("messages[%d].content[0]=%#v", idx, part)
		}
	}
	// Existing array left intact.
	if parts, ok := doc.Messages[2].Content.([]any); !ok || len(parts) != 1 {
		t.Fatalf("messages[2].content mutated: %#v", doc.Messages[2].Content)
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
		wantVal float64
	}{
		{"o3 converts", `{"model":"openai/o3-mini","max_tokens":512}`, true, "max_completion_tokens", 512},
		{"gpt-5 converts", `{"model":"gpt-5","max_tokens":1024}`, true, "max_completion_tokens", 1024},
		{"existing max_completion_tokens preserved", `{"model":"o1","max_tokens":10,"max_completion_tokens":200}`, true, "max_completion_tokens", 200},
		{"gpt-4o untouched", `{"model":"gpt-4o","max_tokens":256}`, false, "max_tokens", 256},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out, changed := normalizeReasoningMaxTokens([]byte(tc.in))
			if changed != tc.changed {
				t.Fatalf("changed=%v, want %v (out=%s)", changed, tc.changed, out)
			}
			var doc map[string]any
			if err := json.Unmarshal(out, &doc); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if tc.changed {
				if _, ok := doc["max_tokens"]; ok {
					t.Fatalf("expected max_tokens removed: %s", out)
				}
			}
			if got, _ := doc[tc.wantKey].(float64); got != tc.wantVal {
				t.Fatalf("%s=%v, want %v", tc.wantKey, got, tc.wantVal)
			}
		})
	}
}
