package blueprint

import (
	"errors"
	"testing"
	"time"
)

func TestLeaseBranchIsolation(t *testing.T) {
	if got := LeaseBranch("prod-eu-1"); got != "lease-prod-eu-1" {
		t.Fatalf("unexpected lease branch: %q", got)
	}
	if got := LeaseBranch("   "); got != "" {
		t.Fatalf("expected empty branch for blank id, got %q", got)
	}
}

func TestClassifyLeaseStates(t *testing.T) {
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

	if got := ClassifyLease(nil, "inst-a", now); got != LeaseStateLegacy {
		t.Fatalf("nil lease should be legacy, got %s", got)
	}

	active := &Lease{
		MachineID:  "m1",
		InstanceID: "inst-b",
		Epoch:      2,
		LastSeen:   now.Add(-2 * time.Minute),
		TTLSeconds: 900,
	}
	if got := ClassifyLease(active, "inst-a", now); got != LeaseStateActive {
		t.Fatalf("expected active, got %s", got)
	}
	if got := ClassifyLease(active, "inst-b", now); got != LeaseStateIdle {
		t.Fatalf("same instance should be selectable/idle, got %s", got)
	}

	released := *active
	released.Released = true
	if got := ClassifyLease(&released, "inst-a", now); got != LeaseStateIdle {
		t.Fatalf("released lease should be idle, got %s", got)
	}

	stale := *active
	stale.LastSeen = now.Add(-20 * time.Minute)
	if got := ClassifyLease(&stale, "inst-a", now); got != LeaseStateIdle {
		t.Fatalf("stale lease should be idle, got %s", got)
	}
}

func TestFencingAndNextLease(t *testing.T) {
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	active := &Lease{
		MachineID:  "m1",
		InstanceID: "inst-old",
		Epoch:      3,
		LastSeen:   now.Add(-1 * time.Minute),
		TTLSeconds: 900,
	}

	if _, err := NextLease(active, "m1", "prod", "inst-new", "vps-new", false, now); !errors.Is(err, ErrBlueprintLeaseActive) {
		t.Fatalf("expected ErrBlueprintLeaseActive, got %v", err)
	}

	claimed, err := NextLease(active, "m1", "prod", "inst-new", "vps-new", true, now)
	if err != nil {
		t.Fatalf("force takeover failed: %v", err)
	}
	if claimed.Epoch != 4 {
		t.Fatalf("expected epoch 4, got %d", claimed.Epoch)
	}
	if !IsFenced(&claimed, "inst-old", 3) {
		t.Fatal("old machine should be fenced when remote epoch is higher")
	}
	if IsFenced(&claimed, "inst-new", 4) {
		t.Fatal("new owner should not be fenced")
	}
}
