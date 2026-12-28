package openroutergateway

import (
	"slices"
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

type openCandidate struct {
	target obelisk.LLMRouteTarget
	until  time.Time
}

// planRoute orders a route's usable targets: ready (and single-flight half-open) targets tier
// by tier — EWMA-aware rotated within round-robin tiers — followed by open/cooling targets
// ordered by soonest cooldown expiry as a last resort.
func (s *Server) planRoute(route obelisk.LLMRoute, accounts []upstreamAccount, body requestBody) ([]attempt, error) {
	byID := make(map[string]upstreamAccount, len(accounts))
	for _, a := range accounts {
		byID[a.ID] = a
	}

	s.mu.Lock()
	var ready []obelisk.LLMRouteTarget
	var cooling []openCandidate
	now := time.Now()
	for i, tier := range route.Tiers {
		var tierReady []obelisk.LLMRouteTarget
		for _, t := range tier.Targets {
			if _, ok := byID[t.AccountID]; !ok {
				continue
			}
			skip, until := s.acquireTargetLocked(t.AccountID, t.Model, now)
			if skip {
				cooling = append(cooling, openCandidate{target: t, until: until})
				continue
			}
			tierReady = append(tierReady, t)
		}
		if n := len(tierReady); n > 1 && tier.Strategy == obelisk.StrategyRoundRobin {
			key := route.Name + "/" + strconv.Itoa(i)
			start := int(s.cursors[key] % uint64(n))
			s.cursors[key]++
			tierReady = append(tierReady[start:], tierReady[:start]...)

			// Gently drain clearly degraded/slow targets behind healthier peers while keeping
			// equal-health peers rotating normally.
			var best float64
			scores := make(map[cooldownKey]float64, n)
			for _, t := range tierReady {
				sc := s.ewmaScoreLocked(t.AccountID, t.Model)
				scores[cooldownKey{account: t.AccountID, model: t.Model}] = sc
				if sc > best {
					best = sc
				}
			}
			threshold := best * 0.6
			if best > 0 {
				var fast, slow []obelisk.LLMRouteTarget
				for _, t := range tierReady {
					if scores[cooldownKey{account: t.AccountID, model: t.Model}] < threshold {
						slow = append(slow, t)
					} else {
						fast = append(fast, t)
					}
				}
				tierReady = append(fast, slow...)
			}
		}
		ready = append(ready, tierReady...)
	}
	s.mu.Unlock()

	// Last-resort fallback: try the open target whose cooldown expires soonest first.
	slices.SortStableFunc(cooling, func(a, b openCandidate) int {
		return a.until.Compare(b.until)
	})

	targets := make([]obelisk.LLMRouteTarget, 0, len(ready)+len(cooling))
	targets = append(targets, ready...)
	for _, c := range cooling {
		targets = append(targets, c.target)
	}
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
