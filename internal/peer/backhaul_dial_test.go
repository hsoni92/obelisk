package peer

import (
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestHTTPBackhaulDialTarget(t *testing.T) {
	t.Setenv("OBELISK_HTTP_BACKHAUL_DIAL", "")
	got := HTTPBackhaulDialTarget("myns", 9080)
	want := "obelisk-kong.myns.svc.cluster.local:9080"
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	t.Setenv("OBELISK_HTTP_BACKHAUL_DIAL", "custom:1")
	if got := HTTPBackhaulDialTarget("myns", 9080); got != "custom:1" {
		t.Fatalf("env override: got %q", got)
	}
}

func TestNativeBackhaulDialTarget(t *testing.T) {
	got := NativeBackhaulDialTarget("obelisk")
	want := "obelisk-native-edge.obelisk.svc.cluster.local:8443"
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}

func TestGatewayTunnelDialAddr(t *testing.T) {
	t.Setenv("OBELISK_TUNNEL_PUBLIC_ADDR", "")
	t.Setenv("OBELISK_TUNNEL_PORT", "")
	t.Setenv("OBELISK_PUBLIC_HOST", "gw.example.com")
	if got := GatewayTunnelDialAddr(); got != "gw.example.com:7443" {
		t.Fatalf("got %q", got)
	}
	t.Setenv("OBELISK_TUNNEL_PUBLIC_ADDR", "tunnel.example:9443")
	if got := GatewayTunnelDialAddr(); got != "tunnel.example:9443" {
		t.Fatalf("public addr override: got %q", got)
	}
}

func TestBuildAdvertiseRequestIncludesBackhaulDialTargets(t *testing.T) {
	t.Setenv("OBELISK_NAMESPACE", "fleet")
	t.Setenv("OBELISK_PEER_ID", "home")
	req := BuildAdvertiseRequest(nil, obelisk.Spec{
		Machine: obelisk.Machine{ID: "home"},
	})
	if req.HTTPBackhaulDial != HTTPBackhaulDialTarget("fleet", obelisk.AdminHTTPPort()) {
		t.Fatalf("http dial %q", req.HTTPBackhaulDial)
	}
	if req.NativeBackhaulDial != NativeBackhaulDialTarget("fleet") {
		t.Fatalf("native dial %q", req.NativeBackhaulDial)
	}
}