package peer

import (
	"path/filepath"
	"testing"
)

func TestPeerUpdateQueueDeliverAndClear(t *testing.T) {
	cfg := filepath.Join(t.TempDir(), "obelisk.yaml")
	reg, err := LoadRegistry(cfg)
	if err != nil {
		t.Fatalf("LoadRegistry: %v", err)
	}
	resp, err := reg.ApplyAdvertisement(AdvertiseRequest{
		PeerID:      "peer-a",
		MachineID:   "m-1",
		TailnetHost: "peer-a.ts.net",
		Identity:    &PeerIdentity{InstalledBuild: 240, LatestBuild: 245, UpdateAvailable: true},
	}, "", true)
	if err != nil || !resp.Accepted {
		t.Fatalf("initial advertise failed: resp=%+v err=%v", resp, err)
	}
	token := resp.Token

	if _, err := reg.RequestPeerUpdate("peer-a", 245); err != nil {
		t.Fatalf("RequestPeerUpdate: %v", err)
	}

	// Next heartbeat delivers desired_update_build.
	resp, err = reg.ApplyAdvertisement(AdvertiseRequest{
		PeerID:      "peer-a",
		MachineID:   "m-1",
		TailnetHost: "peer-a.ts.net",
		Identity:    &PeerIdentity{InstalledBuild: 240, LatestBuild: 245, UpdateAvailable: true},
	}, token, false)
	if err != nil {
		t.Fatalf("second advertise failed: %v", err)
	}
	if resp.DesiredUpdateBuild != 245 {
		t.Fatalf("expected DesiredUpdateBuild=245, got %d", resp.DesiredUpdateBuild)
	}

	// Once peer reports running that target, the queue clears automatically.
	resp, err = reg.ApplyAdvertisement(AdvertiseRequest{
		PeerID:      "peer-a",
		MachineID:   "m-1",
		TailnetHost: "peer-a.ts.net",
		Identity: &PeerIdentity{
			InstalledBuild:    240,
			LatestBuild:       245,
			UpdateAvailable:   true,
			UpdatePhase:       "running",
			UpdateTargetBuild: 245,
		},
	}, token, false)
	if err != nil {
		t.Fatalf("third advertise failed: %v", err)
	}
	if resp.DesiredUpdateBuild != 0 {
		t.Fatalf("expected DesiredUpdateBuild=0 after running, got %d", resp.DesiredUpdateBuild)
	}
}
