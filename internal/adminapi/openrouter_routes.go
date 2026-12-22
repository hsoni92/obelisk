package adminapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type putLLMRouteRequest struct {
	Capability string                 `json:"capability,omitempty"`
	Tiers      []obelisk.LLMRouteTier `json:"tiers"`
	// ConfirmAccessExpansion accepts that restricted keys granted this route gain new targets.
	ConfirmAccessExpansion bool `json:"confirm_access_expansion,omitempty"`
}

type postLLMRouteRequest struct {
	Name string `json:"name"`
	putLLMRouteRequest
}

func (s *Server) handlePostLLMRoute(w http.ResponseWriter, r *http.Request) {
	var req postLLMRouteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.saveLLMRoute(w, req.Name, req.putLLMRouteRequest, true)
}

func (s *Server) handlePutLLMRoute(w http.ResponseWriter, r *http.Request) {
	var req putLLMRouteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.saveLLMRoute(w, r.PathValue("name"), req, false)
}

func (s *Server) saveLLMRoute(w http.ResponseWriter, name string, req putLLMRouteRequest, create bool) {
	route := obelisk.NormalizeLLMRoute(obelisk.LLMRoute{Name: name, Capability: req.Capability, Tiers: req.Tiers})
	if err := obelisk.ValidateLLMRoute(route); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	g := &spec.OpenRouterGateway
	idx := slices.IndexFunc(g.Routes, func(r obelisk.LLMRoute) bool { return r.Name == route.Name })
	if create {
		for _, other := range g.Routes {
			if obelisk.LLMRouteNameKey(other.Name) == obelisk.LLMRouteNameKey(route.Name) {
				http.Error(w, fmt.Sprintf("a route named %q already exists (case and . _ : - don't make a name different)", other.Name), http.StatusConflict)
				return
			}
		}
	}
	switch {
	case !create && idx < 0:
		http.NotFound(w, nil)
		return
	case create && len(g.Routes) >= obelisk.MaxLLMRoutes:
		http.Error(w, fmt.Sprintf("at most %d routes", obelisk.MaxLLMRoutes), http.StatusBadRequest)
		return
	}
	var previous []obelisk.LLMRouteTarget
	if idx >= 0 {
		previous = g.Routes[idx].Targets()
	}
	var added []obelisk.LLMRouteTarget
	for _, t := range route.Targets() {
		// Access is about who can be called; a voice change doesn't widen it.
		if slices.ContainsFunc(previous, func(p obelisk.LLMRouteTarget) bool {
			return p.AccountID == t.AccountID && p.Model == t.Model
		}) {
			continue
		}
		// Existing targets may outlive their provider, but new ones must point at one.
		if !slices.ContainsFunc(g.Accounts, func(a obelisk.OpenRouterAccount) bool { return a.ID == t.AccountID }) {
			http.Error(w, fmt.Sprintf("unknown provider %q", t.AccountID), http.StatusBadRequest)
			return
		}
		added = append(added, t)
	}
	if len(added) > 0 && !req.ConfirmAccessExpansion {
		keys, err := restrictedKeysGranted(cfg, route.Name)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if len(keys) > 0 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":   "access_expansion",
				"message": "Saving gives these restricted keys access to new targets: " + strings.Join(keys, ", "),
				"keys":    keys,
			})
			return
		}
	}
	if idx >= 0 {
		g.Routes[idx] = route
	} else {
		g.Routes = append(g.Routes, route)
	}
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

// restrictedKeysGranted names the unexpired keys whose allowlist includes name. Disabled keys
// count, since they can be re-enabled.
func restrictedKeysGranted(cfg, name string) ([]string, error) {
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, k := range creds.AccessKeys {
		if len(k.AllowedModels) > 0 && slices.Contains(k.AllowedModels, name) && !gatewaykeys.IsExpired(k, time.Now()) {
			out = append(out, k.Name)
		}
	}
	return out, nil
}

func (s *Server) handleDeleteLLMRoute(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	g := &spec.OpenRouterGateway
	idx := slices.IndexFunc(g.Routes, func(r obelisk.LLMRoute) bool { return r.Name == name })
	if idx < 0 {
		http.NotFound(w, r)
		return
	}
	g.Routes = slices.Delete(g.Routes, idx, idx+1)
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

// handleGetProviderModels lists one configured provider's models for the route editor.
func (s *Server) handleGetProviderModels(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	accounts := spec.OpenRouterGateway.Accounts
	idx := slices.IndexFunc(accounts, func(a obelisk.OpenRouterAccount) bool { return a.ID == id })
	if idx < 0 {
		http.NotFound(w, r)
		return
	}
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	models, _, err := fetchModelEntries(r.Context(), obelisk.ProviderBaseURL(accounts[idx]), creds.Accounts[id])
	if err != nil {
		http.Error(w, "could not load models: "+err.Error(), http.StatusBadGateway)
		return
	}
	slices.SortFunc(models, func(a, b catalogModel) int { return strings.Compare(a.ID, b.ID) })
	writeJSON(w, map[string][]catalogModel{"models": models})
}

// providerLabelTaken and accessKeyNameTaken keep names unambiguous in the route editor and in
// confirmation messages. Expired keys can't be removed, so they don't hold their name.
func providerLabelTaken(accounts []obelisk.OpenRouterAccount, label, excludeID string) bool {
	return slices.ContainsFunc(accounts, func(a obelisk.OpenRouterAccount) bool {
		return a.ID != excludeID && strings.EqualFold(a.Label, label)
	})
}

func accessKeyNameTaken(keys []gatewaykeys.AccessKey, name, excludeID string) bool {
	name = strings.TrimSpace(name)
	return slices.ContainsFunc(keys, func(k gatewaykeys.AccessKey) bool {
		return k.ID != excludeID && !gatewaykeys.IsExpired(k, time.Now()) && strings.EqualFold(k.Name, name)
	})
}
