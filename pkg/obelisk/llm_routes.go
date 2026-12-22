package obelisk

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

// Target selection strategies within a route tier.
const (
	StrategyRoundRobin = "round_robin"
	StrategyPriority   = "priority"
)

const (
	MaxLLMRoutes       = 50
	maxLLMRouteTiers   = 5
	MaxLLMRouteTargets = 16
	maxLLMModelIDLen   = 200
)

// llmRouteNameRe forbids "/" so a route can never shadow a vendor/model id.
var llmRouteNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`)

// LLMRoute is a client-facing model name backed by ordered fallback tiers.
type LLMRoute struct {
	Name  string         `yaml:"name" json:"name"`
	Tiers []LLMRouteTier `yaml:"tiers" json:"tiers"`
}

// LLMRouteTier groups targets tried before the next tier.
type LLMRouteTier struct {
	Strategy string           `yaml:"strategy,omitempty" json:"strategy"`
	Targets  []LLMRouteTarget `yaml:"targets" json:"targets"`
}

// LLMRouteTarget is one upstream model on one configured provider.
type LLMRouteTarget struct {
	AccountID string `yaml:"account_id" json:"account_id"`
	Model     string `yaml:"model" json:"model"`
}

// LLMRouteNameKey folds case and treats . _ : - alike, so look-alike route names collide.
func LLMRouteNameKey(name string) string {
	return strings.NewReplacer(".", "-", "_", "-", ":", "-").Replace(strings.ToLower(name))
}

// NormalizeLLMRoute trims values and defaults an empty strategy to round robin.
func NormalizeLLMRoute(r LLMRoute) LLMRoute {
	out := LLMRoute{Name: strings.TrimSpace(r.Name), Tiers: make([]LLMRouteTier, 0, len(r.Tiers))}
	for _, tier := range r.Tiers {
		strategy := strings.TrimSpace(tier.Strategy)
		if strategy == "" {
			strategy = StrategyRoundRobin
		}
		targets := make([]LLMRouteTarget, 0, len(tier.Targets))
		for _, t := range tier.Targets {
			targets = append(targets, LLMRouteTarget{
				AccountID: strings.TrimSpace(t.AccountID),
				Model:     strings.TrimSpace(t.Model),
			})
		}
		out.Tiers = append(out.Tiers, LLMRouteTier{Strategy: strategy, Targets: targets})
	}
	return out
}

// ValidateLLMRoute checks a normalized route. It does not check that accounts exist.
func ValidateLLMRoute(r LLMRoute) error {
	if !llmRouteNameRe.MatchString(r.Name) {
		return fmt.Errorf("route name must be 1-64 characters of letters, digits, '.', '_', ':' or '-' (no '/')")
	}
	if len(r.Tiers) == 0 || len(r.Tiers) > maxLLMRouteTiers {
		return fmt.Errorf("a route needs 1-%d tiers", maxLLMRouteTiers)
	}
	seen := map[LLMRouteTarget]bool{}
	for i, tier := range r.Tiers {
		if tier.Strategy != StrategyRoundRobin && tier.Strategy != StrategyPriority {
			return fmt.Errorf("tier %d: strategy must be %s or %s", i+1, StrategyRoundRobin, StrategyPriority)
		}
		if len(tier.Targets) == 0 {
			return fmt.Errorf("tier %d has no targets", i+1)
		}
		for _, t := range tier.Targets {
			if t.AccountID == "" {
				return fmt.Errorf("tier %d: every target needs a provider", i+1)
			}
			bad := func(c rune) bool { return unicode.IsSpace(c) || unicode.IsControl(c) }
			if t.Model == "" || len(t.Model) > maxLLMModelIDLen || strings.IndexFunc(t.Model, bad) >= 0 {
				return fmt.Errorf("tier %d: invalid model id %q", i+1, t.Model)
			}
			if seen[t] {
				return fmt.Errorf("model %q is listed twice for the same provider", t.Model)
			}
			seen[t] = true
		}
	}
	if len(seen) > MaxLLMRouteTargets {
		return fmt.Errorf("a route can have at most %d targets", MaxLLMRouteTargets)
	}
	return nil
}

// Targets lists every target of the route in tier order.
func (r LLMRoute) Targets() []LLMRouteTarget {
	var out []LLMRouteTarget
	for _, tier := range r.Tiers {
		out = append(out, tier.Targets...)
	}
	return out
}

func normalizeLLMRoutes(list []LLMRoute) []LLMRoute {
	var out []LLMRoute
	seen := map[string]bool{}
	for _, r := range list {
		r = NormalizeLLMRoute(r)
		if r.Name == "" || seen[r.Name] {
			continue
		}
		seen[r.Name] = true
		out = append(out, r)
	}
	return out
}
