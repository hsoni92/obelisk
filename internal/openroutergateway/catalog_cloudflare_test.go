package openroutergateway

import (
	"testing"
)

func TestIsCloudflareWorkersAI(t *testing.T) {
	if !isCloudflareWorkersAI("https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1") {
		t.Fatal("expected Cloudflare Workers AI URL to match")
	}
	if isCloudflareWorkersAI("https://openrouter.ai/api/v1") {
		t.Fatal("did not expect OpenRouter URL to match")
	}
}

func TestParseCloudflareListing(t *testing.T) {
	raw := []byte(`{
		"success": true,
		"result": [
			{"name": "@cf/qwen/qwen2.5-coder-32b-instruct", "description": "Coder model", "task": {"name": "Text Generation"}},
			{"name": "@cf/baai/bge-base-en-v1.5", "task": {"name": "Text Embeddings"}}
		],
		"result_info": {"count": 2, "page": 1, "per_page": 100, "total_count": 2}
	}`)
	models, total, err := parseCloudflareListing(raw)
	if err != nil {
		t.Fatalf("parseCloudflareListing: %v", err)
	}
	if total != 2 || len(models) != 2 {
		t.Fatalf("got %d models (total=%d), want 2", len(models), total)
	}
	if models[0].id != "@cf/qwen/qwen2.5-coder-32b-instruct" || models[0].capability != "chat" {
		t.Fatalf("model[0]=%+v", models[0])
	}
	if models[1].id != "@cf/baai/bge-base-en-v1.5" || models[1].capability != "embeddings" {
		t.Fatalf("model[1]=%+v", models[1])
	}
}
