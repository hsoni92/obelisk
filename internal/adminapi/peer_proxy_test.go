package adminapi

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/hsoni92/obelisk/internal/peer"
)

func TestPeerAdminProxyRoundTripperTailnetFallback(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := os.WriteFile(cfg, []byte("deployment:\n  role: gateway\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := reg.ApplyAdvertisement(peer.AdvertiseRequest{
		PeerID:           "home",
		TailnetHost:      "100.76.4.29",
		HTTPBackhaulPort: 9080,
	}, "", true); err != nil {
		t.Fatal(err)
	}

	srv := &Server{ConfigPath: cfg, TunnelHub: peer.NewTunnelHub(nil)}
	rt, host, err := srv.peerAdminProxyRoundTripper("home", "/")
	if err != nil {
		t.Fatal(err)
	}
	if rt == nil || host != "100.76.4.29:9080" {
		t.Fatalf("host=%q rt=%v", host, rt)
	}
}