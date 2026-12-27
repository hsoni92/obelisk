package openroutergateway

import (
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const (
	// routeFailoverBudget stops new attempts; it never cuts a response already being returned.
	routeFailoverBudget = 2 * time.Minute

	routeModelPrefix = "route/"

	headerRoute    = "X-Obelisk-Route"
	headerTarget   = "X-Obelisk-Target"
	headerAttempts = "X-Obelisk-Attempts"
)

// attempt is one upstream call the gateway may make for a request.
type attempt struct {
	acc   upstreamAccount
	model string // model sent upstream
	body  []byte
}

// planRoute orders a route's usable targets: ready targets tier by tier (rotated within
// round-robin tiers), then cooling ones, which are only reached when nothing else is left.
func (s *Server) planRoute(route obelisk.LLMRoute, accounts []upstreamAccount, body requestBody) ([]attempt, error) {
	byID := make(map[string]upstreamAccount, len(accounts))
	for _, a := range accounts {
		byID[a.ID] = a
	}

	s.mu.Lock()
	var ready, cooling []obelisk.LLMRouteTarget
	now := time.Now()
	for i, tier := range route.Tiers {
		var tierReady []obelisk.LLMRouteTarget
		for _, t := range tier.Targets {
			if _, ok := byID[t.AccountID]; !ok {
				continue
			}
			if s.coolingLocked(t.AccountID, t.Model, now) {
				cooling = append(cooling, t)
				continue
			}
			tierReady = append(tierReady, t)
		}
		if n := len(tierReady); n > 1 && tier.Strategy == obelisk.StrategyRoundRobin {
			key := route.Name + "/" + strconv.Itoa(i)
			start := int(s.cursors[key] % uint64(n))
			s.cursors[key]++
			tierReady = append(tierReady[start:], tierReady[:start]...)
		}
		ready = append(ready, tierReady...)
	}
	s.mu.Unlock()

	targets := append(ready, cooling...)
	// Every target gets a turn, so a later tier is never cut off. The cap guards hand-edited config.
	if len(targets) > obelisk.MaxLLMRouteTargets {
		targets = targets[:obelisk.MaxLLMRouteTargets]
	}
	plan := make([]attempt, 0, len(targets))
	for _, t := range targets {
		rewritten, err := body.withModel(t.Model, t.Voice)
		if err != nil {
			return nil, err
		}
		plan = append(plan, attempt{acc: byID[t.AccountID], model: t.Model, body: rewritten})
	}
	return plan, nil
}

func routeModelID(name string) string {
	return routeModelPrefix + name
}

func findRoute(routes []obelisk.LLMRoute, name string) (obelisk.LLMRoute, bool) {
	name = strings.TrimPrefix(name, routeModelPrefix)
	for _, r := range routes {
		if r.Name == name {
			return r, true
		}
	}
	return obelisk.LLMRoute{}, false
}
