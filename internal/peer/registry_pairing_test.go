package peer

import (
	"github.com/hsoni92/obelisk/pkg/obelisk"
	"path/filepath"
	"testing"
)

func newTestRegistry(t *testing.T) *Registry {
	t.Helper()
	r, err := LoadRegistry(filepath.Join(t.TempDir(), "obelisk.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestPairingRequestApproveClaimToken(t *testing.T) {
	r := newTestRegistry(t)
	req := AdvertiseRequest{
		PeerID:       "home",
		MachineID:    "m-1",
		PairingNonce: "secret-nonce",
		Identity:     &PeerIdentity{Hostname: "nuc", OS: "Ubuntu 24.04", Platform: "linux/amd64"},
		Instances:    []AdvertisedInstance{{Type: "postgres", ID: "default", Enabled: true}},
	}

	resp, err := r.ApplyAdvertisementFrom(req, "", false, "198.51.100.7")
	if err != nil || resp.Accepted || resp.Status != PairingPending {
		t.Fatalf("expected pending, got %+v err=%v", resp, err)
	}
	if len(r.ListPeers()) != 0 {
		t.Fatal("pending peer must not be listed as admitted")
	}
	reqs := r.ListPairingRequests()
	if len(reqs) != 1 || reqs[0].Identity == nil || reqs[0].Identity.Hostname != "nuc" || reqs[0].RemoteAddr != "198.51.100.7" {
		t.Fatalf("pairing request lost identity: %+v", reqs)
	}
	if reqs[0].PairingNonceHash != "" || reqs[0].TokenHash != "" {
		t.Fatal("secrets must not be listed")
	}
	if got := r.FederatedTargets(obelisk.Spec{}, 0); len(got) != 0 {
		t.Fatal("pending peer must not federate instances")
	}

	// Another appliance cannot take over the pending id.
	other := req
	other.PairingNonce = "someone-else"
	if _, err := r.ApplyAdvertisementFrom(other, "", false, ""); err == nil {
		t.Fatal("expected conflict for a different nonce")
	}

	if err := r.ApprovePeer("home"); err != nil {
		t.Fatal(err)
	}
	// Wrong nonce cannot claim the token.
	if _, err := r.ApplyAdvertisementFrom(other, "", false, ""); err == nil {
		t.Fatal("wrong nonce claimed a token")
	}
	resp, err = r.ApplyAdvertisementFrom(req, "", false, "")
	if err != nil || !resp.Accepted || resp.Token == "" || resp.Status != PairingApproved {
		t.Fatalf("claim: %+v err=%v", resp, err)
	}
	if len(r.ListPeers()) != 1 || len(r.ListPairingRequests()) != 0 {
		t.Fatal("peer should now be admitted")
	}
	if !r.ValidateTunnelToken("home", resp.Token) {
		t.Fatal("issued token must validate")
	}
	// Heartbeats now need the token, and update identity.
	req.Identity = &PeerIdentity{Hostname: "nuc-renamed"}
	if _, err := r.ApplyAdvertisementFrom(req, "", false, ""); err == nil {
		t.Fatal("expected invalid token without bearer")
	}
	if _, err := r.ApplyAdvertisementFrom(req, resp.Token, false, ""); err != nil {
		t.Fatal(err)
	}
	if p, _ := r.Peer("home"); p.Identity.Hostname != "nuc-renamed" {
		t.Fatalf("identity not refreshed: %+v", p.Identity)
	}
}

func TestPairingDenyAndWithdraw(t *testing.T) {
	r := newTestRegistry(t)
	req := AdvertiseRequest{PeerID: "home", PairingNonce: "n1"}
	if _, err := r.ApplyAdvertisementFrom(req, "", false, ""); err != nil {
		t.Fatal(err)
	}
	if err := r.DenyPeer("home"); err != nil {
		t.Fatal(err)
	}
	resp, err := r.ApplyAdvertisementFrom(req, "", false, "")
	if err != nil || resp.Status != PairingDenied || resp.Accepted {
		t.Fatalf("expected denied, got %+v err=%v", resp, err)
	}
	// Removing the record lets the peer ask again.
	if err := r.RemovePeer("home"); err != nil {
		t.Fatal(err)
	}
	if resp, _ := r.ApplyAdvertisementFrom(req, "", false, ""); resp.Status != PairingPending {
		t.Fatalf("expected pending after forget, got %+v", resp)
	}
	if err := r.RemovePending("home", "wrong"); err == nil {
		t.Fatal("withdraw with wrong nonce must fail")
	}
	if err := r.RemovePending("home", "n1"); err != nil {
		t.Fatal(err)
	}
	if len(r.ListPairingRequests()) != 0 {
		t.Fatal("withdrawn request still listed")
	}
}
