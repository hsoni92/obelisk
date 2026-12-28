package adminapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRewritePeerUIPaths(t *testing.T) {
	prefix := "/api/v1/peers/home%201/ui"
	in := `<link href="/_next/static/app.css"><script>const u="\/_next\/static\/x.js";fetch("/api/v1/status");fetch("\/api\/v1\/logs");const i="/brand/obelisk-logo.svg";</script><style>body{background:url(/_next/bg.png)}</style>`
	got := string(rewritePeerUIPaths([]byte(in), prefix))

	for _, want := range []string{
		`href="` + prefix + `/_next/static/app.css"`,
		`fetch("` + prefix + `/api/v1/status")`,
		`"/api/v1/peers/home%201/ui/brand/obelisk-logo.svg"`,
		`url(` + prefix + `/_next/bg.png)`,
		strings.ReplaceAll(prefix, "/", `\/`) + `\/_next\/static\/x.js`,
		strings.ReplaceAll(prefix, "/", `\/`) + `\/api\/v1\/logs`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("rewritten output missing %q\ngot: %s", want, got)
		}
	}

	// Idempotent: running twice must not double-prefix.
	twice := string(rewritePeerUIPaths([]byte(got), prefix))
	if strings.Contains(twice, prefix+prefix) {
		t.Errorf("double-prefixed output detected: %s", twice)
	}
}

func TestRewriteSetCookiePath(t *testing.T) {
	prefix := "/api/v1/peers/home/ui/"
	c1 := rewriteSetCookiePath("obelisk_session=abc; Path=/; HttpOnly; SameSite=Lax", prefix)
	if !strings.Contains(c1, "Path="+prefix) || !strings.Contains(c1, "HttpOnly") {
		t.Fatalf("unexpected rewritten cookie: %q", c1)
	}
	c2 := rewriteSetCookiePath("obelisk_session=abc; HttpOnly", prefix)
	if !strings.Contains(c2, "Path="+prefix) {
		t.Fatalf("expected Path to be appended: %q", c2)
	}
}

func TestPeerSessionCookieIsolation(t *testing.T) {
	peerCookie := peerSessionCookieName("obelisk-b6cb3a0ebb4e")
	setCookie := rewriteSetCookieName("obelisk_session=peer-sid; Path=/; HttpOnly", "obelisk_session", peerCookie)
	if !strings.HasPrefix(setCookie, peerCookie+"=peer-sid;") {
		t.Fatalf("unexpected Set-Cookie: %q", setCookie)
	}
	reqCookie := rewritePeerRequestCookies("obelisk_session=gw-sid; "+peerCookie+"=peer-sid; theme=dark", peerCookie)
	if strings.Contains(reqCookie, "gw-sid") {
		t.Fatalf("gateway cookie leaked to peer: %q", reqCookie)
	}
	if !strings.Contains(reqCookie, "obelisk_session=peer-sid") || !strings.Contains(reqCookie, "theme=dark") {
		t.Fatalf("unexpected forwarded Cookie header: %q", reqCookie)
	}
}

func TestInjectPeerUIShim(t *testing.T) {
	prefix := "/api/v1/peers/home/ui"
	out := string(injectPeerUIShim([]byte("<html><head><title>x</title></head></html>"), prefix))
	for _, want := range []string{
		"window.__obeliskPeerShim===p",
		"history.pushState",
		"history.replaceState",
		"i instanceof URL",
		"i instanceof Request",
		"EventSource",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("expected shim to contain %q, got: %s", want, out)
		}
	}
}

func TestRewritePeerUIManifestCredentials(t *testing.T) {
	prefix := "/api/v1/peers/home/ui"
	in := `<link rel="manifest" href="/manifest.webmanifest">`
	got := string(rewritePeerUIPaths([]byte(in), prefix))
	want := `<link rel="manifest" crossorigin="use-credentials" href="/api/v1/peers/home/ui/manifest.webmanifest">`
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestPeerAdminProxyRedirectEscapedPeerID(t *testing.T) {
	s := &Server{}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/peers/{id}/ui", s.handlePeerAdminProxy)
	mux.HandleFunc("/api/v1/peers/{id}/ui/{rest...}", s.handlePeerAdminProxy)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/peers/home%201/ui?tab=overview", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusTemporaryRedirect {
		t.Fatalf("expected 307 redirect, got %d: %s", rec.Code, rec.Body.String())
	}
	wantLoc := "/api/v1/peers/home%201/ui/?tab=overview"
	if got := rec.Header().Get("Location"); got != wantLoc {
		t.Fatalf("Location = %q, want %q", got, wantLoc)
	}
}

func TestPeerAdminProxyStripsConditionalHeadersAndETag(t *testing.T) {
	var sawIfNoneMatch, sawIfModifiedSince string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawIfNoneMatch = r.Header.Get("If-None-Match")
		sawIfModifiedSince = r.Header.Get("If-Modified-Since")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("ETag", `"upstream-etag"`)
		w.Header().Set("Last-Modified", "Mon, 28 Dec 2026 00:00:00 GMT")
		w.Header().Set("Cache-Control", "s-maxage=31536000")
		_, _ = io.WriteString(w, `<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body>ok</body></html>`)
	}))
	defer upstream.Close()

	// Exercise the same Director/ModifyResponse behavior on a direct round trip.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/peers/home/ui/", nil)
	req.Header.Set("If-None-Match", `"stale-etag"`)
	req.Header.Set("If-Modified-Since", "Mon, 01 Jan 2026 00:00:00 GMT")

	p := newPeerUIReverseProxy(upstream.URL[len("http://"):], http.DefaultTransport, "/api/v1/peers/home/ui", "/", "obelisk_peer_home_session")
	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, req)

	if sawIfNoneMatch != "" || sawIfModifiedSince != "" {
		t.Fatalf("conditional headers leaked upstream: If-None-Match=%q If-Modified-Since=%q", sawIfNoneMatch, sawIfModifiedSince)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if got := rec.Header().Get("ETag"); got != "" {
		t.Fatalf("expected ETag to be stripped, got %q", got)
	}
	if got := rec.Header().Get("Last-Modified"); got != "" {
		t.Fatalf("expected Last-Modified to be stripped, got %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
}
