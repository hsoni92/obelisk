package adminapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestIsDeploymentWebSocketUpgrade(t *testing.T) {
	tests := []struct {
		name string
		req  *http.Request
		want bool
	}{
		{
			name: "valid",
			req: func() *http.Request {
				r := httptest.NewRequest(http.MethodGet, "/apps/speech/v1/transcribe/stream", nil)
				r.Header.Set("Connection", "Upgrade")
				r.Header.Set("Upgrade", "websocket")
				r.Header.Set("Sec-WebSocket-Version", "13")
				return r
			}(),
			want: true,
		},
		{
			name: "kong style connection",
			req: func() *http.Request {
				r := httptest.NewRequest(http.MethodGet, "/", nil)
				r.Header.Set("Connection", "keep-alive, Upgrade")
				r.Header.Set("Upgrade", "websocket")
				return r
			}(),
			want: true,
		},
		{
			name: "duplicate connection headers",
			req: func() *http.Request {
				r := httptest.NewRequest(http.MethodGet, "/", nil)
				r.Header.Add("Connection", "keep-alive")
				r.Header.Add("Connection", "Upgrade")
				r.Header.Set("Upgrade", "websocket")
				return r
			}(),
			want: true,
		},
		{
			name: "post",
			req: func() *http.Request {
				r := httptest.NewRequest(http.MethodPost, "/", nil)
				r.Header.Set("Connection", "Upgrade")
				r.Header.Set("Upgrade", "websocket")
				return r
			}(),
			want: false,
		},
		{
			name: "missing upgrade in connection",
			req: func() *http.Request {
				r := httptest.NewRequest(http.MethodGet, "/", nil)
				r.Header.Set("Connection", "keep-alive")
				r.Header.Set("Upgrade", "websocket")
				return r
			}(),
			want: false,
		},
		{
			name: "plain http",
			req:  httptest.NewRequest(http.MethodGet, "/", nil),
			want: false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isDeploymentWebSocketUpgrade(tt.req); got != tt.want {
				t.Fatalf("isDeploymentWebSocketUpgrade() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestNewDeploymentReverseProxyForwardsUpgrade(t *testing.T) {
	var gotHost, gotPath, gotQuery string
	var gotUpgrade bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotHost = r.Host
		gotPath = r.URL.Path
		gotQuery = r.URL.RawQuery
		gotUpgrade = httpConnectionIncludesUpgrade(r.Header)
		http.Error(w, "stub", http.StatusBadRequest)
	}))
	t.Cleanup(upstream.Close)

	wantHost := strings.TrimPrefix(upstream.URL, "http://")

	proxy, err := newDeploymentReverseProxy(upstream.URL, "/v1/stream", "x=1")
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "http://edge.example/apps/speech/v1/stream?x=1", nil)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Host = "edge.example"

	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)

	if gotHost != wantHost {
		t.Fatalf("upstream Host = %q, want %q", gotHost, wantHost)
	}
	if gotPath != "/v1/stream" {
		t.Fatalf("upstream path = %q", gotPath)
	}
	if gotQuery != "x=1" {
		t.Fatalf("upstream query = %q", gotQuery)
	}
	if !gotUpgrade {
		t.Fatal("upstream did not receive Connection: upgrade")
	}

	// Shared transport: second proxy must not allocate another Transport.
	proxy2, err := newDeploymentReverseProxy(upstream.URL, "/other", "")
	if err != nil {
		t.Fatal(err)
	}
	if deploymentWebSocketTransport() != proxy2.Transport {
		t.Fatal("expected shared WebSocket transport")
	}
}

func TestNewPeerForwardReverseProxySetsHostAndAuth(t *testing.T) {
	const peerToken = "peer-hash-token"
	var gotHost, gotAuth string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotHost = r.Host
		gotAuth = r.Header.Get(peerTokenHashHeader)
		http.Error(w, "stub", http.StatusTeapot)
	}))
	t.Cleanup(upstream.Close)

	host := strings.TrimPrefix(upstream.URL, "http://")
	proxy := newPeerForwardReverseProxy(host, http.DefaultTransport, "/apps/speech/ws", "local_only=1", func(req *http.Request) {
		req.Header.Set(peerTokenHashHeader, peerToken)
	})

	req := httptest.NewRequest(http.MethodGet, "http://gateway.example/apps/speech/ws", nil)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Host = "gateway.example"

	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)

	if gotHost != host {
		t.Fatalf("upstream Host = %q, want %q", gotHost, host)
	}
	if gotAuth != peerToken {
		t.Fatalf("peer token = %q, want %q", gotAuth, peerToken)
	}
}