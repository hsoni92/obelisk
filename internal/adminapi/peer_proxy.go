package adminapi

import (
	"context"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
)

// handlePeerAdminProxy reverse-proxies requests to a connected peer's local Admin UI over yamux.
func (s *Server) handlePeerAdminProxy(w http.ResponseWriter, r *http.Request) {
	if s.TunnelHub == nil {
		http.Error(w, "peer tunnel hub not enabled", http.StatusServiceUnavailable)
		return
	}
	peerID := strings.TrimSpace(r.PathValue("id"))
	if peerID == "" {
		http.Error(w, "peer id required", http.StatusBadRequest)
		return
	}
	if !s.TunnelHub.IsConnected(peerID) {
		http.Error(w, "peer tunnel not connected", http.StatusBadGateway)
		return
	}

	prefix := "/api/v1/peers/" + peerID + "/ui"
	targetURL := &url.URL{Scheme: "http", Host: "peer-" + peerID}
	proxy := httputil.NewSingleHostReverseProxy(targetURL)
	proxy.Transport = &http.Transport{
		DialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
			return s.TunnelHub.OpenStream(peerID, "127.0.0.1:8080")
		},
	}
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		trimmed := strings.TrimPrefix(req.URL.Path, prefix)
		if trimmed == "" {
			trimmed = "/"
		}
		req.URL.Path = trimmed
		req.URL.RawPath = ""
	}
	proxy.ServeHTTP(w, r)
}
