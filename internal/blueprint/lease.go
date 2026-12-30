package blueprint

import (
	"encoding/json"
	"strings"
	"time"
)

const (
	// LeaseFile is the JSON file stored on each per-machine lease-<id> branch.
	LeaseFile = "lease.json"
	// LeaseBranchPrefix isolates lease heartbeats from machine-<id> history
	// and avoids cross-machine push contention between unrelated appliances.
	LeaseBranchPrefix = "lease-"
	// DefaultLeaseTTLSeconds is 15 minutes.
	DefaultLeaseTTLSeconds = 900
	// DefaultLeaseHeartbeatInterval is 5 minutes (low GitHub API/commit churn).
	DefaultLeaseHeartbeatInterval = 300 * time.Second
)

// LeaseState classifies a remote blueprint lease for onboarding & fencing UI.
type LeaseState string

const (
	LeaseStateActive LeaseState = "active"
	LeaseStateIdle   LeaseState = "idle"
	LeaseStateLegacy LeaseState = "legacy"
)

// Lease represents ownership of a single machine-<id> blueprint branch.
// It is stored unencrypted on its own orphan branch (lease-<machine_id>) so
// onboarding can display machine_name and active status before passphrase entry.
type Lease struct {
	MachineID   string    `json:"machine_id"`
	MachineName string    `json:"machine_name,omitempty"`
	InstanceID  string    `json:"instance_id"`
	Epoch       int64     `json:"epoch"`
	Hostname    string    `json:"hostname,omitempty"`
	LastSeen    time.Time `json:"last_seen"`
	TTLSeconds  int       `json:"ttl_seconds"`
	Released    bool      `json:"released,omitempty"`
}

// LeaseBranch returns the per-machine lease branch name (lease-<machine_id>).
func LeaseBranch(machineID string) string {
	id := strings.TrimSpace(machineID)
	if id == "" {
		return ""
	}
	return LeaseBranchPrefix + id
}

// ClassifyLease evaluates a remote lease relative to localInstanceID at time now.
func ClassifyLease(lease *Lease, localInstanceID string, now time.Time) LeaseState {
	if lease == nil || strings.TrimSpace(lease.InstanceID) == "" {
		return LeaseStateLegacy
	}
	if lease.Released {
		return LeaseStateIdle
	}
	if localInstanceID != "" && lease.InstanceID == localInstanceID {
		return LeaseStateIdle
	}
	ttl := lease.TTLSeconds
	if ttl <= 0 {
		ttl = DefaultLeaseTTLSeconds
	}
	if lease.LastSeen.IsZero() {
		return LeaseStateIdle
	}
	if now.Sub(lease.LastSeen) < time.Duration(ttl)*time.Second {
		return LeaseStateActive
	}
	return LeaseStateIdle
}

// IsFenced returns true when a remote lease shows that another installation
// has taken over ownership at an equal or higher fencing epoch.
func IsFenced(remote *Lease, localInstanceID string, localEpoch int64) bool {
	if remote == nil || strings.TrimSpace(remote.InstanceID) == "" {
		return false
	}
	if remote.Released {
		return false
	}
	if remote.InstanceID == localInstanceID {
		return false
	}
	if remote.Epoch > localEpoch {
		return true
	}
	if remote.Epoch == localEpoch && localEpoch > 0 {
		return true
	}
	return false
}

// NextLease builds a claimed lease for localInstanceID based on the existing remote lease.
// If remote is active on another machine and force is false, it returns ErrBlueprintLeaseActive.
func NextLease(remote *Lease, machineID, machineName, localInstanceID, hostname string, force bool, now time.Time) (Lease, error) {
	if state := ClassifyLease(remote, localInstanceID, now); state == LeaseStateActive && !force {
		return Lease{}, ErrBlueprintLeaseActive
	}
	var nextEpoch int64 = 1
	if remote != nil && remote.Epoch >= 1 {
		nextEpoch = remote.Epoch + 1
	}
	return Lease{
		MachineID:   strings.TrimSpace(machineID),
		MachineName: strings.TrimSpace(machineName),
		InstanceID:  strings.TrimSpace(localInstanceID),
		Epoch:       nextEpoch,
		Hostname:    strings.TrimSpace(hostname),
		LastSeen:    now.UTC(),
		TTLSeconds:  DefaultLeaseTTLSeconds,
		Released:    false,
	}, nil
}

// ParseLease decodes lease.json bytes.
func ParseLease(data []byte) (*Lease, error) {
	var l Lease
	if err := json.Unmarshal(data, &l); err != nil {
		return nil, err
	}
	if l.TTLSeconds <= 0 {
		l.TTLSeconds = DefaultLeaseTTLSeconds
	}
	return &l, nil
}
