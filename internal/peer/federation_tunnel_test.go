package peer

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestFederatedTargetsUseTunnelForwardersWhenConnected(t *testing.T) {
	t.Setenv("OBELISK_NAMESPACE", "obelisk")

	dir := t.TempDir()
	cfg := dir + "/obelisk.yaml"
	if err := os.WriteFile(cfg, []byte("deployment:\n  role: gateway\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	reg, err := LoadRegistry(cfg)
	if err != nil {
		t.Fatal(err)
	}
	peerID := "home-1"
	_, err = reg.ApplyAdvertisement(AdvertiseRequest{
		PeerID:             peerID,
		TailnetHost:        "unused",
		HTTPBackhaulPort:   9080,
		HTTPBackhaulDial:   "127.0.0.1:1",
		NativeBackhaulDial: "127.0.0.1:1",
		Instances: []AdvertisedInstance{{
			Type: "redis", ID: "cache1", Enabled: true,
		}},
	}, "", true)
	if err != nil {
		t.Fatal(err)
	}

	localSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "ok")
	}))
	defer localSrv.Close()
	localTarget := strings.TrimPrefix(localSrv.URL, "http://")

	hub := NewTunnelHub(func(id, token string) bool {
		return id == peerID && token == "tok"
	})
	defer hub.Close()
	SetDefaultTunnelHub(hub)
	t.Cleanup(func() { SetDefaultTunnelHub(nil) })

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

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go NewTunnelClient(peerID, "tok", ln.Addr().String(), nil).Run(ctx)

	deadline := time.Now().Add(3 * time.Second)
	for !hub.IsConnected(peerID) {
		if time.Now().After(deadline) {
			t.Fatal("tunnel not connected")
		}
		time.Sleep(20 * time.Millisecond)
	}

	rec, _ := reg.Peer(peerID)
	rec.HTTPBackhaulDial = localTarget
	rec.NativeBackhaulDial = localTarget
	if err := hub.EnsurePeerBackhaulForwarders(rec); err != nil {
		t.Fatal(err)
	}

	spec := obelisk.Spec{Deployment: obelisk.Deployment{Role: obelisk.DeploymentRoleGateway}}
	targets := reg.FederatedTargets(spec, HeartbeatStaleAfter)
	if len(targets) != 1 {
		t.Fatalf("targets: %d", len(targets))
	}
	ft := targets[0]
	if ft.UpstreamHost != ControllerServiceHost("obelisk") {
		t.Fatalf("upstream %q", ft.UpstreamHost)
	}
	wantNative, _ := hub.NativeForwarderPort(peerID)
	if ft.NativePort != wantNative {
		t.Fatalf("native port %d want %d", ft.NativePort, wantNative)
	}
	if !ft.Reachable {
		t.Fatal("expected reachable")
	}

	httpPort, _ := hub.HTTPForwarderPort(peerID)
	resp, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/healthz", httpPort))
	if err != nil {
		t.Fatalf("forwarder: %v", err)
	}
	_ = resp.Body.Close()
}