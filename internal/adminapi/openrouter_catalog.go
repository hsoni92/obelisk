package adminapi

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Short, because some providers report the remaining allowance with each model.
const providerCatalogTTL = time.Minute

type catalogModel struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	OwnedBy       string `json:"owned_by,omitempty"`
	ContextLength int64  `json:"context_length,omitempty"`
	MaxOutput     int64  `json:"max_output,omitempty"`
	// Prices are USD per million tokens; nil means the provider publishes none.
	InputPrice  *float64    `json:"input_price,omitempty"`
	OutputPrice *float64    `json:"output_price,omitempty"`
	Free        bool        `json:"free,omitempty"`
	Access      string      `json:"access,omitempty"` // provider's own tier name, e.g. "plan"
	Vision      bool        `json:"vision,omitempty"`
	Tools       bool        `json:"tools,omitempty"`
	Quota       *modelQuota `json:"quota,omitempty"`
	// Capability is what the model does, "" when the provider gives no clue.
	Capability string `json:"capability,omitempty"`
}

type modelQuota struct {
	WeeklyUSD    float64 `json:"weekly_usd"`
	RemainingUSD float64 `json:"remaining_usd"`
	TokensLeft   int64   `json:"tokens_left,omitempty"`
	ResetsAt     string  `json:"resets_at,omitempty"`
}

// catalogProvider is one configured provider with the models its own key can list.
type catalogProvider struct {
	AccountID string         `json:"account_id"`
	Alias     string         `json:"alias"`
	Label     string         `json:"label"`
	Kind      string         `json:"kind"`
	Host      string         `json:"host"`
	Provider  string         `json:"provider,omitempty"`
	Models    []catalogModel `json:"models"`
	Error     string         `json:"error,omitempty"`
	// Failed marks a usable provider whose list couldn't be read, so its models are unknown.
	Failed bool `json:"failed,omitempty"`
}

type providerCatalogResponse struct {
	Providers []catalogProvider `json:"providers"`
}

type catalogEntry struct {
	at     time.Time
	models []catalogModel
}

var providerCatalogCache = struct {
	mu sync.Mutex
	m  map[string]catalogEntry
}{m: map[string]catalogEntry{}}

// handleGetProviderCatalog lists models per enabled provider, using each provider's own key,
// so the same model id served by several providers can be told apart in the UI.
func (s *Server) handleGetProviderCatalog(w http.ResponseWriter, r *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	creds, _, _ := openrouter.LoadCredentials(cfg)

	accounts := spec.OpenRouterGateway.Accounts
	out := make([]catalogProvider, len(accounts))
	var wg sync.WaitGroup
	for i, a := range accounts {
		key := strings.TrimSpace(creds.Accounts[a.ID])
		base := obelisk.ProviderBaseURL(a)
		out[i] = catalogProvider{
			AccountID: a.ID, Alias: a.Alias, Label: a.Label, Kind: obelisk.NormalizeProviderKind(a.Kind),
			Host: hostOf(base), Models: []catalogModel{},
		}
		if d := detectOrDomain(base, key); d != nil {
			out[i].Provider = d.Name
		}
		if !a.Enabled || key == "" {
			out[i].Error = map[bool]string{true: "Provider is disabled", false: "No API key"}[!a.Enabled]
			continue
		}
		wg.Add(1)
		go func(i int, id, base, key, fp string) {
			defer wg.Done()
			models, err := cachedProviderModels(r.Context(), id+"|"+fp, base, key)
			if err != nil {
				out[i].Error, out[i].Failed = err.Error(), true
				return
			}
			out[i].Models = models
		}(i, a.ID, base, key, a.KeyFingerprint)
	}
	wg.Wait()
	writeJSON(w, providerCatalogResponse{Providers: out})
}

func cachedProviderModels(ctx context.Context, cacheKey, base, key string) ([]catalogModel, error) {
	providerCatalogCache.mu.Lock()
	if e, ok := providerCatalogCache.m[cacheKey+"|"+base]; ok && time.Since(e.at) < providerCatalogTTL {
		providerCatalogCache.mu.Unlock()
		return e.models, nil
	}
	providerCatalogCache.mu.Unlock()
	models, _, err := fetchModelEntries(ctx, base, key)
	if err != nil {
		return nil, err
	}
	providerCatalogCache.mu.Lock()
	providerCatalogCache.m[cacheKey+"|"+base] = catalogEntry{at: time.Now(), models: models}
	providerCatalogCache.mu.Unlock()
	return models, nil
}

func hostOf(base string) string {
	h := strings.TrimPrefix(strings.TrimPrefix(base, "https://"), "http://")
	h, _, _ = strings.Cut(h, "/")
	return h
}
