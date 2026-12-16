package obelisk

import "testing"

func TestPeerGatewayAutoAdmitDefault(t *testing.T) {
	spec := DefaultSpec("vps")
	spec.Deployment.Role = DeploymentRoleGateway
	spec.Deployment.Tailscale.Enabled = true
	if PeerGatewayAutoAdmit(spec) {
		t.Fatal("expected pairing requests to need approval by default")
	}
	tr := true
	spec.PeerGateway.AutoAdmit = &tr
	if !PeerGatewayAutoAdmit(spec) {
		t.Fatal("expected explicit true to auto admit")
	}
}

func TestPeerGatewayTLSModeDefault(t *testing.T) {
	spec := DefaultSpec("vps")
	spec.Deployment.Role = DeploymentRoleGateway
	NormalizePeerGateway(&spec)
	if PeerGatewayTLSMode(spec) != PeerGatewayTLSPassthrough {
		t.Fatalf("tls mode %q", PeerGatewayTLSMode(spec))
	}
}
