package adminapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/peer"
)

const peerTokenHashHeader = "X-Obelisk-Peer-Token-Hash"

func localPeerTokenHash(configPath string) string {
	tok := peer.ReadLocalToken(configPath)
	if tok == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(sum[:])
}

func (s *Server) isAuthorizedPeerRequest(r *http.Request) bool {
	got := strings.TrimSpace(r.Header.Get(peerTokenHashHeader))
	if got == "" {
		return false
	}
	// Only allow peer-authenticated access to local deployment endpoints,
	// app proxy endpoints, and CI runner endpoints forwarded from a gateway.
	if r.URL.Path == "/api/v1/deployments" && r.Method == http.MethodGet && r.URL.Query().Get("local_only") == "1" {
		// allowed
	} else if strings.HasPrefix(r.URL.Path, "/api/v1/deployments/") {
		// allowed (detail/openapi/logs/proxy forwarded from gateway)
	} else if strings.HasPrefix(r.URL.Path, "/apps/") && r.URL.Query().Get("local_only") == "1" {
		// allowed
	} else if r.URL.Path == "/api/v1/workflows/ci-runners" ||
		r.URL.Path == "/api/v1/ci-runners" ||
		strings.HasPrefix(r.URL.Path, "/api/v1/ci-runners/") {
		// allowed (forwarded from gateway)
	} else {
		return false
	}
	want := localPeerTokenHash(s.ConfigPath)
	if want == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

type githubLoginKey struct{}

func (s *Server) requireGitHub(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = withNormalizedPath(r)
		if s.Blueprint == nil || isPublic(r) || s.isAuthorizedPeerRequest(r) {
			next.ServeHTTP(w, r)
			return
		}
		login, ok := s.Blueprint.Authenticate(r)
		if !ok {
			writeJSONStatus(w, http.StatusUnauthorized, map[string]string{"error": "github_login_required"})
			return
		}
		ctx := context.WithValue(r.Context(), githubLoginKey{}, login)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func isPublic(r *http.Request) bool {
	if r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/discover/v1/projects/") {
		return true
	}
	if strings.HasPrefix(r.URL.Path, "/apps/") {
		return true
	}
	switch r.URL.Path {
	case "/api/v1/health":
		return r.Method == http.MethodGet
	case "/api/v1/blueprint/status", "/api/v1/blueprint/github/config", "/api/v1/system/health":
		return r.Method == http.MethodGet
	case "/api/v1/blueprint/github/authorize", "/api/v1/blueprint/github/callback":
		return r.Method == http.MethodPost
	case "/api/v1/peers/advertise", "/api/v1/peers/resign":
		return r.Method == http.MethodPost
	default:
		return false
	}
}

// loginFromContext is the GitHub login set by requireGitHub.
func loginFromContext(r *http.Request) string {
	v, _ := r.Context().Value(githubLoginKey{}).(string)
	return v
}
