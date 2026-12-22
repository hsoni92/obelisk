package openroutergateway

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const (
	// routeFailoverBudget stops new attempts; it never cuts a response already being returned.
	routeFailoverBudget = 2 * time.Minute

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

// retryRouteStatus adds, for routes only, statuses caused by the target the operator picked
// rather than by the client: unknown model (404), slow upstream (408) and per-model size or
// token-rate limits (413).
func retryRouteStatus(code int) bool {
	return retryUpstreamStatus(code) ||
		code == http.StatusNotFound || code == http.StatusRequestTimeout || code == http.StatusRequestEntityTooLarge
}

// planRoute orders a route's usable targets: ready targets tier by tier (rotated within
// round-robin tiers), then cooling ones, which are only reached when nothing else is left.
func (s *Server) planRoute(route obelisk.LLMRoute, accounts []upstreamAccount, body []byte) ([]attempt, error) {
	byID := make(map[string]upstreamAccount, len(accounts))
	for _, a := range accounts {
		byID[a.ID] = a
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	var ready, cooling []obelisk.LLMRouteTarget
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

	targets := append(ready, cooling...)
	// Every target gets a turn, so a later tier is never cut off. The cap guards hand-edited config.
	if len(targets) > obelisk.MaxLLMRouteTargets {
		targets = targets[:obelisk.MaxLLMRouteTargets]
	}
	plan := make([]attempt, 0, len(targets))
	for _, t := range targets {
		model, err := json.Marshal(t.Model)
		if err != nil {
			return nil, err
		}
		doc["model"] = model
		rewritten, err := json.Marshal(doc)
		if err != nil {
			return nil, err
		}
		plan = append(plan, attempt{acc: byID[t.AccountID], model: t.Model, body: rewritten})
	}
	return plan, nil
}

// requestModel returns the "model" field of a JSON body, or "".
func requestModel(body []byte) string {
	var doc struct {
		Model string `json:"model"`
	}
	if json.Unmarshal(body, &doc) != nil {
		return ""
	}
	return strings.TrimSpace(doc.Model)
}

func hasModelFallbacks(body []byte) bool {
	var doc struct {
		Models []string `json:"models"`
	}
	return json.Unmarshal(body, &doc) == nil && len(doc.Models) > 0
}

type routeModel struct {
	ID      string `json:"id"`
	Object  string `json:"object"`
	Created int64  `json:"created"`
	OwnedBy string `json:"owned_by"`
	Name    string `json:"name"`
}

func newRouteModel(name string) routeModel {
	return routeModel{ID: name, Object: "model", OwnedBy: "obelisk", Name: name}
}

func visibleRoutes(routes []obelisk.LLMRoute, allowed []string) []string {
	var out []string
	for _, r := range routes {
		if gatewaykeys.ModelAllowed(allowed, r.Name) {
			out = append(out, r.Name)
		}
	}
	return out
}

// mergeModelsBody prepends the key's routes to an upstream model listing, applies the key's
// allowlist, and drops upstream entries shadowed by any route. A bare array listing (some
// providers) keeps its shape.
func mergeModelsBody(body []byte, routes []obelisk.LLMRoute, allowed []string) ([]byte, error) {
	if len(allowed) > 0 {
		var err error
		if body, err = filterModelsBody(body, allowed); err != nil {
			return nil, err
		}
	}
	bare := strings.HasPrefix(strings.TrimSpace(string(body)), "[")
	var doc map[string]json.RawMessage
	list := json.RawMessage(body)
	if !bare {
		if err := json.Unmarshal(body, &doc); err != nil {
			return nil, err
		}
		list = doc["data"]
	}
	var items []json.RawMessage
	if err := json.Unmarshal(list, &items); err != nil {
		return nil, err
	}
	shadowed := make(map[string]bool, len(routes))
	for _, r := range routes {
		shadowed[r.Name] = true
	}
	merged := []json.RawMessage{}
	for _, name := range visibleRoutes(routes, allowed) {
		raw, err := json.Marshal(newRouteModel(name))
		if err != nil {
			return nil, err
		}
		merged = append(merged, raw)
	}
	for _, item := range items {
		var m struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(item, &m); err != nil {
			return nil, err
		}
		if !shadowed[m.ID] {
			merged = append(merged, item)
		}
	}
	data, err := json.Marshal(merged)
	if err != nil {
		return nil, err
	}
	if bare {
		return data, nil
	}
	doc["data"] = data
	return json.Marshal(doc)
}

// writeMergedModels relays an upstream model listing with routes added. Errors pass through
// unchanged, so a broken provider is still visible to the caller.
func writeMergedModels(w http.ResponseWriter, resp *http.Response, routes []obelisk.LLMRoute, allowed []string) {
	rewriteModelsResponse(w, resp, func(data []byte) ([]byte, error) {
		return mergeModelsBody(data, routes, allowed)
	})
}

// rewriteModelsResponse transforms a 200 model listing; an unreadable one fails closed with 502.
func rewriteModelsResponse(w http.ResponseWriter, resp *http.Response, transform func([]byte) ([]byte, error)) {
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		forwardResponse(w, resp)
		return
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxModelsRespLen+1))
	if err != nil || len(data) > maxModelsRespLen {
		writeGatewayJSON(w, http.StatusBadGateway, "upstream models response unavailable")
		return
	}
	out, err := transform(data)
	if err != nil {
		writeGatewayJSON(w, http.StatusBadGateway, "upstream models response unavailable")
		return
	}
	for k, vals := range resp.Header {
		if strings.EqualFold(k, "Content-Length") {
			continue
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(out)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}
