package adminapi

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/peer"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const (
	peerAdminUITarget  = "obelisk-admin-ui:3000"
	peerAdminAPITarget = "127.0.0.1:8080"
)

// handlePeerAdminProxy reverse-proxies the peer's Admin UI. It prefers an active
// yamux tunnel (in-cluster service names on the peer). When the tunnel is down it
// falls back to the peer's advertised tailnet host and HTTP backhaul port (Kong).
func (s *Server) handlePeerAdminProxy(w http.ResponseWriter, r *http.Request) {
	peerID := strings.TrimSpace(r.PathValue("id"))
	if peerID == "" {
		http.Error(w, "peer id required", http.StatusBadRequest)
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

	rt, upstreamHost, err := s.peerAdminProxyRoundTripper(peerID, trimmed)
	if err != nil {
		code := http.StatusBadGateway
		if strings.Contains(err.Error(), "not found") {
			code = http.StatusNotFound
		}
		http.Error(w, err.Error(), code)
		return
	}

	targetURL := &url.URL{Scheme: "http", Host: upstreamHost}
	proxy := httputil.NewSingleHostReverseProxy(targetURL)
	proxy.Transport = rt
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.URL.Path = trimmed
		req.URL.RawPath = ""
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
		if strings.Contains(ct, "text/html") {
			rewritten = injectPeerUIShim(rewritten, prefix)
		}
		resp.Body = io.NopCloser(bytes.NewReader(rewritten))
		resp.ContentLength = int64(len(rewritten))
		resp.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
		resp.Header.Del("Content-Encoding")
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		http.Error(w, "peer admin UI unreachable: "+err.Error(), http.StatusBadGateway)
	}
	proxy.ServeHTTP(w, r)
}

func (s *Server) peerAdminProxyRoundTripper(peerID, trimmed string) (http.RoundTripper, string, error) {
	if s.TunnelHub != nil && s.TunnelHub.IsConnected(peerID) {
		dialTarget := peerAdminUITarget
		if strings.HasPrefix(trimmed, "/api/") || trimmed == "/api" {
			dialTarget = peerAdminAPITarget
		}
		return &http.Transport{
			DialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
				return s.TunnelHub.OpenStream(peerID, dialTarget)
			},
		}, "peer-" + peerID, nil
	}

	cfg := config.EnsureReadablePath(s.ConfigPath)
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		return nil, "", err
	}
	rec, ok := reg.Peer(peerID)
	if !ok || !rec.Admitted {
		return nil, "", fmt.Errorf("peer %q not found", peerID)
	}
	host := strings.TrimSpace(rec.TailnetHost)
	if host == "" {
		return nil, "", fmt.Errorf("peer %q has no tailnet address and yamux tunnel is down; ensure the peer is advertising to this gateway", peerID)
	}
	port := rec.HTTPBackhaulPort
	if port <= 0 {
		port = obelisk.AdminHTTPPort()
	}
	hostPort := net.JoinHostPort(host, strconv.Itoa(port))
	return &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			d := &net.Dialer{Timeout: 10 * time.Second}
			return d.DialContext(ctx, "tcp", hostPort)
		},
		ForceAttemptHTTP2:     false,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
	}, hostPort, nil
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

// injectPeerUIShim injects a small script into <head> so client-side Next.js
// navigations (history.pushState/replaceState) and RSC/API fetches stay under
// the peer proxy prefix instead of navigating to the gateway's root Admin UI.
func injectPeerUIShim(body []byte, prefix string) []byte {
	script := `<script>(function(){var p=` + strconv.Quote(prefix) + `;function fix(u){if(typeof u==="string"&&u.startsWith("/")&&!u.startsWith("//")&&!u.startsWith(p+"/")&&u!==p){return p+u;}return u;}var op=history.pushState;history.pushState=function(s,t,u){return op.call(this,s,t,fix(u));};var or=history.replaceState;history.replaceState=function(s,t,u){return or.call(this,s,t,fix(u));};var of=window.fetch;window.fetch=function(i,n){if(typeof i==="string"){i=fix(i);}else if(i instanceof Request){var u=new URL(i.url);if(u.origin===location.origin&&!u.pathname.startsWith(p+"/")&&u.pathname!==p){i=new Request(p+u.pathname+u.search+u.hash,i);}}return of.call(this,i,n);};})();</script>`
	s := string(body)
	if idx := strings.Index(strings.ToLower(s), "<head>"); idx != -1 {
		pos := idx + len("<head>")
		return []byte(s[:pos] + script + s[pos:])
	}
	return append([]byte(script), body...)
}