package openroutergateway

import (
	"strings"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

// splitModel reads "alias/model", where alias is a configured provider alias and model is passed
// to that provider verbatim (it may itself contain "/" or "@", e.g. "cloudflare/@cf/meta/llama").
// Only the first segment is checked, and only a configured alias counts: anything else is a plain
// model id such as "anthropic/claude-sonnet-4".
func (s *Server) splitModel(name string) (model, accountID string, ok bool) {
	i := strings.Index(name, "/")
	if i <= 0 || i == len(name)-1 {
		return name, "", false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.aliases[name[:i]]
	if !ok {
		return name, "", false
	}
	return name[i+1:], id, true
}

// routeAllowed checks whether a key's allowlist permits a route under either its plain name or route/<name>.
func routeAllowed(allowed []string, routeName string) bool {
	return gatewaykeys.ModelAllowed(allowed, routeName) || gatewaykeys.ModelAllowed(allowed, routeModelID(routeName))
}

// modelAllowed applies a key's allowlist to a requested name: allowing a plain model id also
// allows it on any one provider. A route's name grants the route only (under either name or route/name).
func (s *Server) modelAllowed(allowed []string, name string) bool {
	if gatewaykeys.ModelAllowed(allowed, name) {
		return true
	}
	if strings.HasPrefix(name, routeModelPrefix) {
		s.mu.RLock()
		route, ok := findRoute(s.routes, name)
		s.mu.RUnlock()
		if ok && routeAllowed(allowed, route.Name) {
			return true
		}
	}
	model, _, ok := s.splitModel(name)
	if !ok || !gatewaykeys.ModelAllowed(allowed, model) {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, isRoute := findRoute(s.routes, model)
	return !isRoute
}

func findAccount(accounts []upstreamAccount, id string) (upstreamAccount, bool) {
	for _, a := range accounts {
		if a.ID == id {
			return a, true
		}
	}
	return upstreamAccount{}, false
}
