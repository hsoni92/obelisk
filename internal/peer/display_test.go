package peer

import "testing"

func TestDisplayNamePrefersMachineName(t *testing.T) {
	rec := PeerRecord{
		ID:        "peer-uuid",
		MachineID: "machine-abc",
		Identity:  &PeerIdentity{MachineName: "lab-box"},
	}
	if got := DisplayName(rec); got != "lab-box" {
		t.Fatalf("DisplayName = %q, want lab-box", got)
	}
}

func TestDisplayNameFallsBackToMachineID(t *testing.T) {
	rec := PeerRecord{ID: "peer-uuid", MachineID: "machine-abc"}
	if got := DisplayName(rec); got != "machine-abc" {
		t.Fatalf("DisplayName = %q, want machine-abc", got)
	}
}