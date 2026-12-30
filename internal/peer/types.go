package peer

import (
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// AdvertiseRequest is sent by a local appliance to the gateway.
type AdvertiseRequest struct {
	PeerID             string               `json:"peer_id"`
	MachineID          string               `json:"machine_id"`
	TailnetHost        string               `json:"tailnet_host"`
	DeploymentRole     string               `json:"deployment_role,omitempty"`
	NativeBackhaulPort int                  `json:"native_backhaul_port,omitempty"`
	HTTPBackhaulPort   int                  `json:"http_backhaul_port,omitempty"`
	HTTPBackhaulDial   string               `json:"http_backhaul_dial,omitempty"`
	NativeBackhaulDial string               `json:"native_backhaul_dial,omitempty"`
	Instances          []AdvertisedInstance `json:"instances"`
	// Identity describes the machine behind the request so the gateway admin can
	// tell where a pairing request comes from.
	Identity *PeerIdentity `json:"identity,omitempty"`
	// PairingNonce is a secret the local keeps until the gateway admin approves it.
	// Only its hash is stored on the gateway; it binds the issued token to the
	// appliance that asked, not to whoever knows the peer id.
	PairingNonce string `json:"pairing_nonce,omitempty"`
}

// PeerIdentity is the self-reported identity of a local appliance.
type PeerIdentity struct {
	MachineName string   `json:"machine_name,omitempty"`
	InstanceID  string   `json:"instance_id,omitempty"`
	Hostname    string   `json:"hostname,omitempty"`
	OS         string   `json:"os,omitempty"`       // e.g. "Ubuntu 24.04.1 LTS"
	Kernel     string   `json:"kernel,omitempty"`   // e.g. "6.8.0-45-generic"
	Platform   string   `json:"platform,omitempty"` // GOOS/GOARCH
	CPUs        int      `json:"cpus,omitempty"`
	MemoryMB    int      `json:"memory_mb,omitempty"`
	DiskTotalMB       int64    `json:"disk_total_mb,omitempty"`
	DiskFreeMB        int64    `json:"disk_free_mb,omitempty"`
	InstalledBuild    int      `json:"installed_build,omitempty"`
	LatestBuild       int      `json:"latest_build,omitempty"`
	UpdateAvailable   bool     `json:"update_available,omitempty"`
	UpdatePhase       string   `json:"update_phase,omitempty"` // "running", "succeeded", "failed"
	UpdateTargetBuild int      `json:"update_target_build,omitempty"`
	UpdateError       string   `json:"update_error,omitempty"`
	Profile           string   `json:"profile,omitempty"`
	IPs        []string `json:"ips,omitempty"`
	PublicHost string   `json:"public_host,omitempty"`
	StartedAt  string   `json:"started_at,omitempty"`
}

// Pairing states reported by the gateway.
const (
	PairingPending  = "pending"
	PairingApproved = "approved"
	PairingDenied   = "denied"
)

type AdvertisedInstance struct {
	Type        string                      `json:"type"`
	ID          string                      `json:"id"`
	Enabled     bool                        `json:"enabled"`
	DisplayName string                      `json:"display_name,omitempty"`
	Credentials obelisk.InstanceCredentials `json:"credentials,omitempty"`
	Databases   []string                    `json:"databases,omitempty"`
}

// AdvertiseResponse may return a newly issued peer token.
type AdvertiseResponse struct {
	Accepted bool `json:"accepted"`
	// Status is pending, approved or denied.
	Status             string `json:"status,omitempty"`
	Token              string `json:"token,omitempty"`
	Message            string `json:"message,omitempty"`
	EdgeBaseDomain     string `json:"edge_base_domain,omitempty"`
	TunnelGateway      string `json:"tunnel_gateway,omitempty"`
	DesiredUpdateBuild int    `json:"desired_update_build,omitempty"`
}

// FederatedTarget is an exposure upstream for a peer-owned instance.
type FederatedTarget struct {
	PeerID       string
	Reachable    bool
	Inst         obelisk.ServiceInstance
	UpstreamHost string
	NativePort   int
	HTTPPort     int
}

// PeerRecord is runtime state for one local peer on the gateway.
type PeerRecord struct {
	ID                 string `json:"id"`
	MachineID          string `json:"machine_id,omitempty"`
	TailnetHost        string `json:"tailnet_host,omitempty"`
	NativeBackhaulPort int    `json:"native_backhaul_port,omitempty"`
	HTTPBackhaulPort   int    `json:"http_backhaul_port,omitempty"`
	HTTPBackhaulDial   string `json:"http_backhaul_dial,omitempty"`
	NativeBackhaulDial string `json:"native_backhaul_dial,omitempty"`
	Admitted           bool   `json:"admitted"`
	// Denied marks a pairing request the gateway admin rejected.
	Denied bool `json:"denied,omitempty"`
	// RequestedAt is when the pairing request first arrived; ApprovedAt when it was accepted.
	RequestedAt time.Time `json:"requested_at,omitempty"`
	ApprovedAt  time.Time `json:"approved_at,omitempty"`
	// RemoteAddr is the source address the gateway saw for the request.
	RemoteAddr string        `json:"remote_addr,omitempty"`
	Identity   *PeerIdentity `json:"identity,omitempty"`
	// PairingNonceHash binds the token claim to the appliance that requested pairing.
	PairingNonceHash string                        `json:"pairing_nonce_hash,omitempty"`
	TokenHash                string                        `json:"token_hash,omitempty"`
	LastSeen                 time.Time                     `json:"last_seen"`
	Reachable                bool                          `json:"reachable"`
	TunnelConnected          bool                          `json:"tunnel_connected,omitempty"`
	PendingUpdateBuild       int                           `json:"pending_update_build,omitempty"`
	PendingUpdateRequestedAt *time.Time                    `json:"pending_update_requested_at,omitempty"`
	Instances                map[string]AdvertisedInstance `json:"instances,omitempty"`
}
