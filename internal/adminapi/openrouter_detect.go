package adminapi

import (
	"net"
	"net/url"
	"strings"
)

// detectedProvider identifies the upstream behind a base URL / key.
type detectedProvider struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Source string `json:"source"` // host | key_prefix | port
}

var hostProviders = []struct{ suffix, id, name string }{
	{"openrouter.ai", "openrouter", "OpenRouter"},
	{"api.openai.com", "openai", "OpenAI"},
	{"openai.azure.com", "azure", "Azure OpenAI"},
	{"api.groq.com", "groq", "Groq"},
	{"api.together.xyz", "together", "Together AI"},
	{"api.together.ai", "together", "Together AI"},
	{"api.fireworks.ai", "fireworks", "Fireworks AI"},
	{"api.mistral.ai", "mistral", "Mistral"},
	{"api.deepseek.com", "deepseek", "DeepSeek"},
	{"api.x.ai", "xai", "xAI"},
	{"api.anthropic.com", "anthropic", "Anthropic"},
	{"generativelanguage.googleapis.com", "gemini", "Google Gemini"},
	{"api.perplexity.ai", "perplexity", "Perplexity"},
	{"api.cerebras.ai", "cerebras", "Cerebras"},
	{"api.sambanova.ai", "sambanova", "SambaNova"},
	{"api.cohere.ai", "cohere", "Cohere"},
	{"api.cohere.com", "cohere", "Cohere"},
	{"api.deepinfra.com", "deepinfra", "DeepInfra"},
	{"integrate.api.nvidia.com", "nvidia", "NVIDIA NIM"},
	{"api.moonshot.ai", "moonshot", "Moonshot AI"},
	{"api.hyperbolic.xyz", "hyperbolic", "Hyperbolic"},
	{"huggingface.co", "huggingface", "Hugging Face"},
	{"api.cloudflare.com", "cloudflare", "Cloudflare Workers AI"},
}

// Longest prefix first, so "sk-or-" wins over "sk-".
var keyPrefixProviders = []struct{ prefix, id, name string }{
	{"sk-or-", "openrouter", "OpenRouter"},
	{"sk-ant-", "anthropic", "Anthropic"},
	{"sk-proj-", "openai", "OpenAI"},
	{"gsk_", "groq", "Groq"},
	{"xai-", "xai", "xAI"},
	{"pplx-", "perplexity", "Perplexity"},
	{"fw_", "fireworks", "Fireworks AI"},
	{"csk-", "cerebras", "Cerebras"},
	{"nvapi-", "nvidia", "NVIDIA NIM"},
	{"hf_", "huggingface", "Hugging Face"},
	{"AIza", "gemini", "Google Gemini"},
}

var localPorts = map[string]struct{ id, name string }{
	"11434": {"ollama", "Ollama"},
	"1234":  {"lmstudio", "LM Studio"},
	"8000":  {"vllm", "vLLM"},
	"4000":  {"litellm", "LiteLLM"},
}

// detectProvider matches the base URL host first (most reliable), then the key
// prefix, then well-known local ports. Returns nil when nothing is recognised.
func detectProvider(baseURL, apiKey string) *detectedProvider {
	if u, err := url.Parse(baseURL); err == nil && u.Hostname() != "" {
		host := strings.ToLower(u.Hostname())
		for _, p := range hostProviders {
			if host == p.suffix || strings.HasSuffix(host, "."+p.suffix) {
				return &detectedProvider{ID: p.id, Name: p.name, Source: "host"}
			}
		}
		if ip := net.ParseIP(host); host == "localhost" || (ip != nil && (ip.IsLoopback() || ip.IsPrivate())) {
			if p, ok := localPorts[u.Port()]; ok {
				return &detectedProvider{ID: p.id, Name: p.name, Source: "port"}
			}
		}
	}
	key := strings.TrimSpace(apiKey)
	for _, p := range keyPrefixProviders {
		if strings.HasPrefix(key, p.prefix) {
			return &detectedProvider{ID: p.id, Name: p.name, Source: "key_prefix"}
		}
	}
	return nil
}

var twoPartTLDs = map[string]bool{"co.uk": true, "com.au": true, "co.jp": true, "co.in": true, "com.br": true, "co.nz": true}

// domainProviderName is the fallback pill for an unrecognised vendor: the
// registrable domain of the base URL host ("api.dl.new" -> "dl.new").
// IPs and single-label hosts are returned as-is.
func domainProviderName(baseURL string) string {
	u, err := url.Parse(baseURL)
	if err != nil || u.Hostname() == "" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if net.ParseIP(host) != nil {
		return host
	}
	parts := strings.Split(host, ".")
	n := 2
	if len(parts) >= 2 && twoPartTLDs[strings.Join(parts[len(parts)-2:], ".")] {
		n = 3
	}
	if len(parts) > n {
		parts = parts[len(parts)-n:]
	}
	return strings.Join(parts, ".")
}

// detectOrDomain is detectProvider with the domain fallback applied.
func detectOrDomain(baseURL, apiKey string) *detectedProvider {
	if d := detectProvider(baseURL, apiKey); d != nil {
		return d
	}
	if name := domainProviderName(baseURL); name != "" {
		return &detectedProvider{ID: name, Name: name, Source: "domain"}
	}
	return nil
}
