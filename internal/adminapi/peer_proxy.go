package adminapi

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
)

const (
	peerAdminUITarget  = "obelisk-admin-ui:3000"
	peerAdminAPITarget = "127.0.0.1:8080"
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
	if r.URL.Path == prefix {
		target := prefix + "/"
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusTemporaryRedirect)
		return
	}

	trimmed := strings.TrimPrefix(r.URL.Path, prefix)
	if trimmed == "" {
		trimmed = "/"
	}
	dialTarget := peerAdminUITarget
	if strings.HasPrefix(trimmed, "/api/") || trimmed == "/api" {
		dialTarget = peerAdminAPITarget
	}

	targetURL := &url.URL{Scheme: "http", Host: "peer-" + peerID}
	proxy := httputil.NewSingleHostReverseProxy(targetURL)
	proxy.Transport = &http.Transport{
		DialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
			return s.TunnelHub.OpenStream(peerID, dialTarget)
		},
	}
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.URL.Path = trimmed
		req.URL.RawPath = ""
		// Request uncompressed responses so ModifyResponse can rewrite root-relative paths.
		req.Header.Del("Accept-Encoding")
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if loc := resp.Header.Get("Location"); strings.HasPrefix(loc, "/") && !strings.HasPrefix(loc, prefix) {
			resp.Header.Set("Location", prefix+loc)
		}
		ce := strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Encoding")))
		if ce != "" && ce != "identity" {
			return nil
		}
		ct := strings.ToLower(resp.Header.Get("Content-Type"))
		if !strings.Contains(ct, "text/html") &&
			!strings.Contains(ct, "javascript") &&
			!strings.Contains(ct, "text/css") {
			return nil
		}
		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil {
			return err
		}
		rewritten := rewritePeerUIPaths(body, prefix)
		resp.Body = io.NopCloser(bytes.NewReader(rewritten))
		resp.ContentLength = int64(len(rewritten))
		resp.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
		resp.Header.Del("Content-Encoding")
		return nil
	}
	proxy.ServeHTTP(w, r)
}

func rewritePeerUIPaths(body []byte, prefix string) []byte {
	replacer := strings.NewReplacer(
		`"/_next/`, `"`+prefix+`/_next/`,
		`'/_next/`, `'`+prefix+`/_next/`,
		`"/api/`, `"`+prefix+`/api/`,
		`'/api/`, `'`+prefix+`/api/`,
	)
	return []byte(replacer.Replace(string(body)))
}
