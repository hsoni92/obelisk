package obelisk

import (
	"net/url"
	"strings"
)

// IsCloudflareWorkersAI reports whether baseURL is a Cloudflare Workers AI OpenAI-compatible
// base URL, e.g. https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1.
func IsCloudflareWorkersAI(baseURL string) bool {
	u, err := url.Parse(baseURL)
	if err != nil {
		return false
	}
	if strings.ToLower(u.Hostname()) != "api.cloudflare.com" {
		return false
	}
	p := strings.TrimRight(u.Path, "/")
	return strings.Contains(p, "/accounts/") && strings.HasSuffix(p, "/ai/v1")
}

// ModelsListURL returns the URL used to list models for a provider base URL.
// OpenRouter hides non-text models unless output_modalities=all is passed.
// Cloudflare Workers AI uses /ai/models/search instead of /ai/v1/models.
func ModelsListURL(baseURL string) string {
	base := strings.TrimRight(baseURL, "/")
	if strings.Contains(base, "openrouter.ai") {
		return base + "/models?output_modalities=all"
	}
	if IsCloudflareWorkersAI(base) {
		return strings.TrimSuffix(base, "/v1") + "/models/search?per_page=100"
	}
	return base + "/models"
}
