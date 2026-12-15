package peer

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestTunnelHubAndClient_ForwarderAndAuth(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Local HTTP service (simulates a local service, deployment, or Admin UI).
	localSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "hello from local: %s", r.URL.Path)
	}))
	defer localSrv.Close()
	localTarget := strings.TrimPrefix(localSrv.URL, "http://")

	hub := NewTunnelHub(func(peerID, token string) bool {
		return peerID == "local-1" && token == "secret-tok"
	})
	defer hub.Close()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go hub.ServeConn(c)
		}
	}()

	// 1. Unauthorized client should be rejected.
	badClient := NewTunnelClient("local-1", "wrong-tok", ln.Addr().String(), nil)
	if err := badClient.DialOnce(ctx); err == nil {
		t.Fatalf("expected handshake rejection for wrong token")
	}

	// 2. Authorized client connects and stays connected.
	goodClient := NewTunnelClient("local-1", "secret-tok", ln.Addr().String(), nil)
	go goodClient.Run(ctx)

	deadline := time.Now().Add(3 * time.Second)
	for !hub.IsConnected("local-1") {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for peer tunnel connection")
		}
		time.Sleep(20 * time.Millisecond)
	}

	// 3. EnsureForwarder binds a gateway loopback port and proxies HTTP through yamux.
	fwPort, err := hub.EnsureForwarder("local-1", localTarget)
	if err != nil {
		t.Fatalf("EnsureForwarder: %v", err)
	}
	resp, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/status", fwPort))
	if err != nil {
		t.Fatalf("GET via forwarder: %v", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if string(body) != "hello from local: /status" {
		t.Fatalf("unexpected body: %q", string(body))
	}
}

func TestTunnelHubCloseClearsForwarderPorts(t *testing.T) {
	hub := NewTunnelHub(nil)
	hub.mu.Lock()
	hub.peerPorts["p1"] = forwarderPortPair{httpPort: 29000, nativePort: 29001}
	hub.mu.Unlock()
	hub.Close()
	if _, ok := hub.HTTPForwarderPort("p1"); ok {
		t.Fatal("HTTPForwarderPort should be empty after Close")
	}
	if _, ok := hub.NativeForwarderPort("p1"); ok {
		t.Fatal("NativeForwarderPort should be empty after Close")
	}
}
