package obelisk

import "testing"

func TestAdminUIEdgeEnabledDefaults(t *testing.T) {
	on := true
	if !AdminUIEdgeEnabled(ServiceInstance{Type: "searxng", Enabled: true}) {
		t.Fatal("searxng should default admin UI on")
	}
	if !AdminUIEdgeEnabled(ServiceInstance{Type: "forgejo", Enabled: true}) {
		t.Fatal("forgejo should default admin UI on for remote HTTP edge")
	}
	off := false
	if AdminUIEdgeEnabled(ServiceInstance{Type: "forgejo", Enabled: true, AdminUI: InstanceAdminUISettings{EdgeEnabled: &off}}) {
		t.Fatal("forgejo respects explicit disable")
	}
	_ = on
}

func TestHTTPEdgeRequiresAdminUIEnabled(t *testing.T) {
	if !HTTPEdgeRequiresAdminUIEnabled("forgejo") {
		t.Fatal("forgejo http edge gated")
	}
	if HTTPEdgeRequiresAdminUIEnabled("rustfs") {
		t.Fatal("rustfs s3 not gated")
	}
}