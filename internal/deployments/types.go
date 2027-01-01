package deployments

import "time"

// RegistryProvider identifies a supported container registry.
type RegistryProvider string

const (
	ProviderDockerHub RegistryProvider = "dockerhub"
	ProviderGHCR      RegistryProvider = "ghcr"
)

// UpdatePolicy controls how new image digests are handled.
type UpdatePolicy string

const (
	PolicyAutoDigest UpdatePolicy = "auto_digest"
	PolicySemver     UpdatePolicy = "semver"
	PolicyManual     UpdatePolicy = "manual"
)

// DeploymentStatus represents the current lifecycle state of a deployment.
type DeploymentStatus string

const (
	StatusRunning         DeploymentStatus = "running"
	StatusHibernated      DeploymentStatus = "hibernated"
	StatusUpdating        DeploymentStatus = "updating"
	StatusUpdateAvailable DeploymentStatus = "update_available"
	StatusRolledBack      DeploymentStatus = "rolled_back"
	StatusFailed          DeploymentStatus = "failed"
	StatusStopped         DeploymentStatus = "stopped"
)

// RegistryCredential stores authentication details for Docker Hub or GHCR.
type RegistryCredential struct {
	ID        string           `json:"id"`
	Name      string           `json:"name"`
	Provider  RegistryProvider `json:"provider"`
	Username  string           `json:"username"`
	Token     string           `json:"token,omitempty"`
	CreatedAt time.Time        `json:"created_at"`
}

// Redacted returns a copy of the credential with the secret token masked.
func (c RegistryCredential) Redacted() RegistryCredential {
	if c.Token != "" {
		c.Token = "***"
	}
	return c
}

// PortMapping maps a host port to a container port.
type PortMapping struct {
	HostPort      int    `json:"host_port"`
	ContainerPort int    `json:"container_port"`
	Protocol      string `json:"protocol,omitempty"` // tcp (default) or udp
}

// EnvVar defines an environment variable, either literal or mapped from Obelisk's secrets store.
type EnvVar struct {
	Key       string `json:"key"`
	Value     string `json:"value,omitempty"`
	SecretRef string `json:"secret_ref,omitempty"`
}

// VolumeMount maps a host path into the container.
type VolumeMount struct {
	HostPath      string `json:"host_path"`
	ContainerPath string `json:"container_path"`
}

// DeploymentAPIKey is legacy persisted state; auth is enforced inside deployment containers.
type DeploymentAPIKey struct {
	ID           string     `json:"id"`
	Label        string     `json:"label"`
	Prefix       string     `json:"prefix"`
	Hash         string     `json:"hash,omitempty"`
	Token        string     `json:"token,omitempty"`
	CreatedAt    time.Time  `json:"created_at"`
	LastUsedAt   *time.Time `json:"last_used_at,omitempty"`
	RequestCount int64      `json:"request_count"`
}

// PrimaryAPIKeyToken returns the first stored plaintext token for discovery, if any.
func PrimaryAPIKeyToken(keys []DeploymentAPIKey) string {
	for _, k := range keys {
		if k.Token != "" {
			return k.Token
		}
	}
	return ""
}

// Deployment defines a managed single-container Docker deployment.
type Deployment struct {
	ID                   string             `json:"id"`
	Name                 string             `json:"name"`
	// Kind groups deployments for project discovery (consumers filter on kind).
	Kind                 string             `json:"kind,omitempty"`
	ProjectID            string             `json:"project_id,omitempty"`
	RegistryCredentialID string             `json:"registry_credential_id,omitempty"`
	Image                string             `json:"image"`
	Tag                  string             `json:"tag"`
	CurrentDigest        string             `json:"current_digest,omitempty"`
	ContainerID          string             `json:"container_id,omitempty"`
	UpdatePolicy         UpdatePolicy       `json:"update_policy"`
	PollIntervalSeconds  int                `json:"poll_interval_seconds"`
	HealthCheckPath      string             `json:"health_check_path,omitempty"`
	OpenAPIPath          string             `json:"openapi_path,omitempty"`
	Ports                []PortMapping      `json:"ports,omitempty"`
	EnvVars              []EnvVar           `json:"env_vars,omitempty"`
	Volumes              []VolumeMount      `json:"volumes,omitempty"`
	MemoryLimitMB        int                `json:"memory_limit_mb,omitempty"`
	CPULimit             float64            `json:"cpu_limit,omitempty"`
	APIKeys              []DeploymentAPIKey `json:"api_keys,omitempty"`
	AutoExpose           bool               `json:"auto_expose"`
	PublicURL            string             `json:"public_url,omitempty"`
	HibernateEnabled     bool               `json:"hibernate_enabled,omitempty"`
	HibernateIdleSeconds int                `json:"hibernate_idle_seconds,omitempty"`
	LastActivityAt       *time.Time         `json:"last_activity_at,omitempty"`
	Status               DeploymentStatus   `json:"status"`
	LastError            string             `json:"last_error,omitempty"`
	LastCheckedAt        *time.Time         `json:"last_checked_at,omitempty"`
	LastUpdatedAt        *time.Time         `json:"last_updated_at,omitempty"`
	CreatedAt            time.Time          `json:"created_at"`
}

// RolloutEvent records an update or rollback attempt for a deployment.
type RolloutEvent struct {
	ID           string    `json:"id"`
	DeploymentID string    `json:"deployment_id"`
	FromDigest   string    `json:"from_digest,omitempty"`
	ToDigest     string    `json:"to_digest"`
	Trigger      string    `json:"trigger"` // auto | manual | rollback
	Status       string    `json:"status"`  // success | failed | rolled_back
	Error        string    `json:"error,omitempty"`
	Timestamp    time.Time `json:"timestamp"`
}

// ImageInspectResult holds auto-detected configuration from an image manifest/config.
type ImageInspectResult struct {
	Digest       string   `json:"digest"`
	ExposedPorts []int    `json:"exposed_ports,omitempty"`
	EnvKeys      []string `json:"env_keys,omitempty"`
}
