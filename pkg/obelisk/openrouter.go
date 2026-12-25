package obelisk

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

const OpenRouterUpstreamBase = "https://openrouter.ai"

// Provider kinds for the LLM gateway. Every kind speaks the OpenAI-compatible API.
const (
	ProviderKindOpenRouter   = "openrouter"
	ProviderKindOpenAICompat = "openai_compat"

	// OpenRouterAPIBase is the default upstream base URL of the openrouter kind.
	OpenRouterAPIBase = OpenRouterUpstreamBase + "/api/v1"
)

// DefaultProviderBaseURL returns the upstream base URL used when a provider sets none.
func DefaultProviderBaseURL(kind string) string {
	if kind == ProviderKindOpenAICompat {
		return ""
	}
	return OpenRouterAPIBase
}

// NormalizeProviderKind maps empty/unknown kinds to openrouter (legacy accounts).
func NormalizeProviderKind(kind string) string {
	if strings.TrimSpace(kind) == ProviderKindOpenAICompat {
		return ProviderKindOpenAICompat
	}
	return ProviderKindOpenRouter
}

// ProviderBaseURL returns the effective upstream base URL (no trailing slash) for an account.
func ProviderBaseURL(a OpenRouterAccount) string {
	base := strings.TrimRight(strings.TrimSpace(a.BaseURL), "/")
	if base == "" {
		base = DefaultProviderBaseURL(NormalizeProviderKind(a.Kind))
	}
	return base
}

// OpenRouterGateway configures the LLM gateway: providers and the routes built on them.
type OpenRouterGateway struct {
	Enabled  bool                `yaml:"enabled" json:"enabled"`
	Accounts []OpenRouterAccount `yaml:"accounts,omitempty" json:"accounts,omitempty"`
	Routes   []LLMRoute          `yaml:"routes,omitempty" json:"routes,omitempty"`
}

// OpenRouterAccount is metadata in obelisk.yaml; API keys live in openrouter.credentials.json.
type OpenRouterAccount struct {
	ID    string `yaml:"id" json:"id"`
	Label string `yaml:"label" json:"label"`
	// Alias names the provider in "alias/model". It does not follow later label changes.
	Alias          string `yaml:"alias,omitempty" json:"alias,omitempty"`
	Enabled        bool   `yaml:"enabled" json:"enabled"`
	Kind           string `yaml:"kind,omitempty" json:"kind,omitempty"`
	BaseURL        string `yaml:"base_url,omitempty" json:"base_url,omitempty"`
	Notes          string `yaml:"notes,omitempty" json:"notes,omitempty"`
	KeyFingerprint string `yaml:"key_fingerprint,omitempty" json:"key_fingerprint,omitempty"`
	UpstreamLabel  string `yaml:"upstream_label,omitempty" json:"upstream_label,omitempty"`
	KeyTail        string `yaml:"key_tail,omitempty" json:"key_tail,omitempty"`
	UpstreamUserID string `yaml:"upstream_user_id,omitempty" json:"upstream_user_id,omitempty"`
}

// FindAccountByFingerprint returns an existing account with the same upstream key fingerprint.
func FindAccountByFingerprint(accounts []OpenRouterAccount, fingerprint string, excludeID string) (OpenRouterAccount, bool) {
	if fingerprint == "" {
		return OpenRouterAccount{}, false
	}
	for _, a := range accounts {
		if excludeID != "" && a.ID == excludeID {
			continue
		}
		if a.KeyFingerprint == fingerprint {
			return a, true
		}
	}
	return OpenRouterAccount{}, false
}

// NormalizeOpenRouter ensures account ids and trims labels.
func NormalizeOpenRouter(spec *Spec) {
	spec.OpenRouterGateway.Accounts = trimOpenRouterAccounts(spec.OpenRouterGateway.Accounts)
	spec.OpenRouterGateway.Routes = normalizeLLMRoutes(spec.OpenRouterGateway.Routes)
}

func trimOpenRouterAccounts(list []OpenRouterAccount) []OpenRouterAccount {
	out := make([]OpenRouterAccount, 0, len(list))
	seen := make(map[string]struct{})
	for _, a := range list {
		id := strings.TrimSpace(a.ID)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		a.ID = id
		a.Label = strings.TrimSpace(a.Label)
		a.Kind = NormalizeProviderKind(a.Kind)
		a.BaseURL = strings.TrimRight(strings.TrimSpace(a.BaseURL), "/")
		if a.Label == "" {
			a.Label = id
		}
		out = append(out, a)
	}
	assignProviderAliases(out)
	return out
}

const maxProviderAliasLen = 40

var aliasSeparatorRe = regexp.MustCompile(`[^a-z0-9._-]+`)

var providerLabelRe = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$`)

// ValidateProviderLabel checks a new or changed label. A valid one, lowercased, is its own
// alias. Saved labels that predate the rule stay loadable.
func ValidateProviderLabel(label string) error {
	if !providerLabelRe.MatchString(label) {
		return fmt.Errorf("provider names use up to %d letters, digits, '.', '_' or '-', starting and ending with a letter or digit", maxProviderAliasLen)
	}
	return nil
}

// ProviderLabelTaken reports whether label would share a name or alias with another account.
// An alias outlives a rename, so it stays reserved.
func ProviderLabelTaken(accounts []OpenRouterAccount, label, excludeID string) bool {
	slug := aliasSlug(label)
	return slices.ContainsFunc(accounts, func(a OpenRouterAccount) bool {
		return a.ID != excludeID && (strings.EqualFold(a.Label, label) ||
			slug != "" && (slug == a.Alias || slug == aliasSlug(a.Label)))
	})
}

func aliasSlug(s string) string {
	slug := strings.Trim(aliasSeparatorRe.ReplaceAllString(strings.ToLower(s), "-"), "-")
	if len(slug) > maxProviderAliasLen {
		slug = strings.TrimRight(slug[:maxProviderAliasLen], "-")
	}
	return slug
}

// assignProviderAliases gives every account a unique alias. Saved aliases are claimed first, so
// a new account can never take one over.
func assignProviderAliases(list []OpenRouterAccount) {
	used := map[string]bool{}
	claim := func(base string) string {
		alias := base
		for i := 2; used[alias]; i++ {
			alias = fmt.Sprintf("%s-%d", base, i)
		}
		used[alias] = true
		return alias
	}
	for i := range list {
		if slug := aliasSlug(list[i].Alias); slug != "" {
			list[i].Alias = claim(slug)
		} else {
			list[i].Alias = ""
		}
	}
	for i := range list {
		if list[i].Alias != "" {
			continue
		}
		slug := aliasSlug(list[i].Label)
		if slug == "" {
			slug = "provider"
		}
		list[i].Alias = claim(slug)
	}
}

// ValidateOpenRouter returns an error when enabled but misconfigured.
func ValidateOpenRouter(g OpenRouterGateway) error {
	if !g.Enabled {
		return nil
	}
	enabled := 0
	for _, a := range g.Accounts {
		if a.Enabled {
			enabled++
		}
	}
	for _, a := range g.Accounts {
		if a.Enabled && ProviderBaseURL(a) == "" {
			return fmt.Errorf("openrouter_gateway: provider %q needs a base_url", a.ID)
		}
	}
	if enabled == 0 {
		return fmt.Errorf("openrouter_gateway: enabled but no enabled accounts")
	}
	return nil
}
