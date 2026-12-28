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

	"github.com/hsoni92/obelisk/internal/blueprint"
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

	prefix := "/api/v1/peers/" + url.PathEscape(peerID) + "/ui"
	rawPath := r.URL.EscapedPath()
	if rawPath == prefix {
		target := prefix + "/"
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusTemporaryRedirect)
		return
	}

	trimmedEscaped := strings.TrimPrefix(rawPath, prefix)
	if trimmedEscaped == "" {
		trimmedEscaped = "/"
	}
	trimmed, err := url.PathUnescape(trimmedEscaped)
	if err != nil {
		trimmed = trimmedEscaped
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

	peerCookieName := peerSessionCookieName(peerID)
	proxy := newPeerUIReverseProxy(upstreamHost, rt, prefix, trimmed, peerCookieName)
	proxy.ServeHTTP(w, r)
}

func newPeerUIReverseProxy(upstreamHost string, rt http.RoundTripper, prefix, trimmed, peerCookieName string) *httputil.ReverseProxy {
	targetURL := &url.URL{Scheme: "http", Host: upstreamHost}
	proxy := httputil.NewSingleHostReverseProxy(targetURL)
	proxy.Transport = rt
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.URL.Path = trimmed
		req.URL.RawPath = ""
		req.Header.Del("Accept-Encoding")
		// Never let upstream answer 304 for bodies we rewrite with the peer prefix/shim.
		req.Header.Del("If-None-Match")
		req.Header.Del("If-Modified-Since")
		// Isolate peer session cookies from the gateway's own obelisk_session.
		if raw := req.Header.Get("Cookie"); raw != "" {
			if rewritten := rewritePeerRequestCookies(raw, peerCookieName); rewritten != "" {
				req.Header.Set("Cookie", rewritten)
			} else {
				req.Header.Del("Cookie")
			}
		}
		// Avoid origin/referer mismatches rejecting proxied peer mutations.
		if req.TLS != nil && req.Header.Get("X-Forwarded-Proto") == "" {
			req.Header.Set("X-Forwarded-Proto", "https")
		}
		if req.Header.Get("Origin") != "" {
			req.Header.Set("Origin", "http://"+upstreamHost)
		}
		if ref := req.Header.Get("Referer"); ref != "" {
			if u, err := url.Parse(ref); err == nil {
				u.Scheme = "http"
				u.Host = upstreamHost
				u.Path = strings.TrimPrefix(u.Path, prefix)
				if u.Path == "" {
					u.Path = "/"
				}
				req.Header.Set("Referer", u.String())
			}
		}
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if loc := resp.Header.Get("Location"); loc != "" {
			if strings.HasPrefix(loc, "/") && !strings.HasPrefix(loc, prefix+"/") && loc != prefix {
				resp.Header.Set("Location", prefix+loc)
			}
		}
		if cookies := resp.Header.Values("Set-Cookie"); len(cookies) > 0 {
			resp.Header.Del("Set-Cookie")
			for _, c := range cookies {
				c = rewriteSetCookieName(c, blueprint.CookieName, peerCookieName)
				resp.Header.Add("Set-Cookie", rewriteSetCookiePath(c, prefix+"/"))
			}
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
		// Upstream validators (ETag/Last-Modified) and long Cache-Control belong to
		// the unmodified peer body; keeping them lets browsers replay stale pre-fix
		// HTML/shims via 304 Not Modified after a gateway update.
		resp.Header.Del("ETag")
		resp.Header.Del("Last-Modified")
		if strings.Contains(ct, "text/html") {
			resp.Header.Set("Cache-Control", "no-store")
		} else {
			resp.Header.Set("Cache-Control", "private, no-store")
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		http.Error(w, "peer admin UI unreachable: "+err.Error(), http.StatusBadGateway)
	}
	return proxy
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

func peerSessionCookieName(peerID string) string {
	var b strings.Builder
	b.WriteString("obelisk_peer_")
	for _, r := range peerID {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	b.WriteString("_session")
	return b.String()
}

func rewriteSetCookieName(cookie, oldName, newName string) string {
	prefix := oldName + "="
	if strings.HasPrefix(cookie, prefix) {
		return newName + "=" + cookie[len(prefix):]
	}
	return cookie
}

func rewritePeerRequestCookies(rawCookie, peerCookieName string) string {
	parts := strings.Split(rawCookie, ";")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		eq := strings.IndexByte(trimmed, '=')
		if eq <= 0 {
			out = append(out, trimmed)
			continue
		}
		name := trimmed[:eq]
		val := trimmed[eq+1:]
		if name == blueprint.CookieName {
			// Never leak the gateway session cookie to the peer.
			continue
		}
		if name == peerCookieName {
			out = append(out, blueprint.CookieName+"="+val)
			continue
		}
		out = append(out, trimmed)
	}
	return strings.Join(out, "; ")
}

func rewriteSetCookiePath(cookie, newPath string) string {
	parts := strings.Split(cookie, ";")
	found := false
	for i := 1; i < len(parts); i++ {
		trimmed := strings.TrimSpace(parts[i])
		if strings.HasPrefix(strings.ToLower(trimmed), "path=") {
			parts[i] = " Path=" + newPath
			found = true
			break
		}
	}
	if !found {
		parts = append(parts, " Path="+newPath)
	}
	return strings.Join(parts, ";")
}

func rewritePeerUIPaths(body []byte, prefix string) []byte {
	escapedPrefix := strings.ReplaceAll(prefix, "/", `\/`)
	replacer := strings.NewReplacer(
		`"/_next/`, `"`+prefix+`/_next/`,
		`'/_next/`, `'`+prefix+`/_next/`,
		`\/_next\/`, escapedPrefix+`\/_next\/`,
		`url(/_next/`, `url(`+prefix+`/_next/`,
		`"/api/`, `"`+prefix+`/api/`,
		`'/api/`, `'`+prefix+`/api/`,
		`\/api\/`, escapedPrefix+`\/api\/`,
		`"/brand/`, `"`+prefix+`/brand/`,
		`'/brand/`, `'`+prefix+`/brand/`,
		`"/manifest.webmanifest`, `"`+prefix+`/manifest.webmanifest`,
		`"/sw.js`, `"`+prefix+`/sw.js`,
		`"/favicon.ico`, `"`+prefix+`/favicon.ico`,
	)
	out := replacer.Replace(string(body))
	// Browser omits cookies on <link rel="manifest"> by default, causing 401 behind auth proxy.
	out = strings.ReplaceAll(out, `<link rel="manifest" href="`, `<link rel="manifest" crossorigin="use-credentials" href="`)
	out = strings.ReplaceAll(out, `crossorigin="use-credentials" crossorigin="use-credentials"`, `crossorigin="use-credentials"`)
	// Guard against double-prefixing if upstream already contained the prefix.
	double := prefix + prefix
	escapedDouble := escapedPrefix + escapedPrefix
	if strings.Contains(out, double) {
		out = strings.ReplaceAll(out, double, prefix)
	}
	if strings.Contains(out, escapedDouble) {
		out = strings.ReplaceAll(out, escapedDouble, escapedPrefix)
	}
	return []byte(out)
}

// injectPeerUIShim injects a small script into <head> so client-side Next.js
// navigations (history.pushState/replaceState) and RSC/API/SSE fetches stay
// under the peer proxy prefix instead of hitting the gateway's root Admin UI.
func injectPeerUIShim(body []byte, prefix string) []byte {
	script := `<script>(function(){var p=` + strconv.Quote(prefix) + `;if(window.__obeliskPeerShim===p)return;window.__obeliskPeerShim=p;function prefixPath(path){if(!path.startsWith("/")||path.startsWith("//")||path.startsWith(p+"/")||path===p){return path;}return p+path;}function fix(u){if(u==null)return u;if(typeof URL!=="undefined"&&u instanceof URL){if(u.origin===location.origin){var np=prefixPath(u.pathname);if(np!==u.pathname){return new URL(np+u.search+u.hash,u.origin);}}return u;}if(typeof u==="string"){if(u.startsWith("/")&&!u.startsWith("//")){return prefixPath(u);}try{var pu=new URL(u,location.href);if(pu.origin===location.origin){var pnp=prefixPath(pu.pathname);if(pnp!==pu.pathname){return pu.origin+pnp+pu.search+pu.hash;}}}catch(_){}}return u;}var op=history.pushState;history.pushState=function(s,t,u){return op.call(this,s,t,fix(u));};var or=history.replaceState;history.replaceState=function(s,t,u){return or.call(this,s,t,fix(u));};var of=window.fetch;window.fetch=function(i,n){if(typeof i==="string"||(typeof URL!=="undefined"&&i instanceof URL)){i=fix(i);}else if(typeof Request!=="undefined"&&i instanceof Request){try{var ru=new URL(i.url);if(ru.origin===location.origin){var rnp=prefixPath(ru.pathname);if(rnp!==ru.pathname){i=new Request(ru.origin+rnp+ru.search+ru.hash,i);}}}catch(_){}}return of.call(this,i,n);};if(window.EventSource){var oe=window.EventSource;window.EventSource=function(u,c){return new oe(fix(u),c);};window.EventSource.prototype=oe.prototype;}document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var h=a.getAttribute("href");if(h&&h.startsWith("/")&&!h.startsWith("//")&&!h.startsWith(p+"/")&&h!==p){a.setAttribute("href",p+h);}},true);})();</script>`
	s := string(body)
	if idx := strings.Index(strings.ToLower(s), "<head>"); idx != -1 {
		pos := idx + len("<head>")
		return []byte(s[:pos] + script + s[pos:])
	}
	return append([]byte(script), body...)
}