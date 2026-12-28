package openroutergateway

import (
	"encoding/json"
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
