package adminapi

import (
	"net/http"
	"net/http/httptest"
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