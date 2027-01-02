package obelisk

import (
	"fmt"
	"regexp"
	"strings"
)

const (
	CIRunnerProviderGitHub    = "github"
	CIRunnerProviderGitLab    = "gitlab"
	CIRunnerProviderBuildkite = "buildkite"

	CIRunnerGitHubScopeRepo = "repo"
	CIRunnerGitHubScopeOrg  = "org"

	CIRunnerStateConnected              = "connected"
	CIRunnerStateRegistering            = "registering"
	CIRunnerStateWaitingForJobs         = "waiting_for_jobs"
	CIRunnerStateAuthenticationRequired = "authentication_required"
	CIRunnerStateDisabled               = "disabled"
	CIRunnerStateError                  = "error"
	CIRunnerStateDockerUnavailable      = "docker_unavailable"
)

var ciRunnerIDRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,62}$`)

// Workflows groups operator-facing automation features.
type Workflows struct {
	CIRunners CIRunnersFeature `yaml:"ci_runners,omitempty" json:"ci_runners,omitempty"`
}

// CIRunnersFeature gates the CI runner subsystem.
type CIRunnersFeature struct {
	Enabled bool `yaml:"enabled,omitempty" json:"enabled,omitempty"`
}

// CIRunner declares one self-hosted CI agent on this machine.
type CIRunner struct {
	ID            string            `yaml:"id" json:"id"`
	Provider      string            `yaml:"provider" json:"provider"`
	Enabled       bool              `yaml:"enabled,omitempty" json:"enabled,omitempty"`
	Labels        []string          `yaml:"labels,omitempty" json:"labels,omitempty"`
	// GitHubScope is repo (default) or org for self-hosted GitHub Actions runners.
	GitHubScope   string            `yaml:"github_scope,omitempty" json:"github_scope,omitempty"`
	GitLabURL     string            `yaml:"gitlab_url,omitempty" json:"gitlab_url,omitempty"`
	Tags          []string          `yaml:"tags,omitempty" json:"tags,omitempty"`
	BuildkiteTags []string          `yaml:"buildkite_tags,omitempty" json:"buildkite_tags,omitempty"`
	Resources     CIRunnerResources `yaml:"resources,omitempty" json:"resources,omitempty"`
	VaultEnv      *CIRunnerVaultEnv `yaml:"vault_env,omitempty" json:"vault_env,omitempty"`
	ExtraEnv      []CIRunnerEnvVar  `yaml:"extra_env,omitempty" json:"extra_env,omitempty"`
}

// CIRunnerResources limits the agent container.
type CIRunnerResources struct {
	MemoryMB int     `yaml:"memory_mb,omitempty" json:"memory_mb,omitempty"`
	CPUs     float64 `yaml:"cpus,omitempty" json:"cpus,omitempty"`
}

// CIRunnerVaultEnv injects all secrets from a vault environment as env vars.
type CIRunnerVaultEnv struct {
	Project     string `yaml:"project" json:"project"`
	Environment string `yaml:"environment" json:"environment"`
}

// CIRunnerEnvVar is a literal or vault-backed environment variable.
type CIRunnerEnvVar struct {
	Key       string `yaml:"key" json:"key"`
	Value     string `yaml:"value,omitempty" json:"value,omitempty"`
	SecretRef string `yaml:"secret_ref,omitempty" json:"secret_ref,omitempty"`
}

// CIRunnersFeatureEnabled reports whether the CI runners subsystem is on.
func CIRunnersFeatureEnabled(spec Spec) bool {
	return spec.Workflows.CIRunners.Enabled
}

// FindCIRunner returns the runner with id or nil.
func FindCIRunner(spec Spec, id string) *CIRunner {
	id = strings.TrimSpace(id)
	for i := range spec.CIRunners {
		if spec.CIRunners[i].ID == id {
			return &spec.CIRunners[i]
		}
	}
	return nil
}

// NormalizeWorkflows fills defaults for workflow features.
func NormalizeWorkflows(spec *Spec) {
	// enabled defaults false — zero value
	if spec.CIRunners == nil {
		spec.CIRunners = []CIRunner{}
	}
	for i := range spec.CIRunners {
		NormalizeCIRunner(&spec.CIRunners[i])
	}
}

func NormalizeCIRunner(r *CIRunner) {
	r.ID = strings.TrimSpace(strings.ToLower(r.ID))
	r.Provider = strings.TrimSpace(strings.ToLower(r.Provider))
	r.GitLabURL = strings.TrimSpace(r.GitLabURL)
	if r.Provider == CIRunnerProviderGitLab && r.GitLabURL == "" {
		r.GitLabURL = "https://gitlab.com"
	}
	r.GitHubScope = strings.TrimSpace(strings.ToLower(r.GitHubScope))
	if r.Provider == CIRunnerProviderGitHub && r.GitHubScope == "" {
		r.GitHubScope = CIRunnerGitHubScopeRepo
	}
	if r.GitHubScope != "" && r.GitHubScope != CIRunnerGitHubScopeRepo && r.GitHubScope != CIRunnerGitHubScopeOrg {
		r.GitHubScope = CIRunnerGitHubScopeRepo
	}
	if r.Labels == nil {
		r.Labels = []string{}
	}
	if r.Tags == nil {
		r.Tags = []string{}
	}
	if r.BuildkiteTags == nil {
		r.BuildkiteTags = []string{}
	}
}

// ValidateCIRunners checks the runners slice.
func ValidateCIRunners(spec Spec) error {
	seen := map[string]struct{}{}
	for _, r := range spec.CIRunners {
		if err := ValidateCIRunner(r); err != nil {
			return err
		}
		if _, ok := seen[r.ID]; ok {
			return fmt.Errorf("duplicate ci runner id %q", r.ID)
		}
		seen[r.ID] = struct{}{}
	}
	return nil
}

// ValidateCIRunner validates one runner definition.
func ValidateCIRunner(r CIRunner) error {
	r.ID = strings.TrimSpace(strings.ToLower(r.ID))
	if r.ID == "" {
		return fmt.Errorf("ci runner id required")
	}
	if !ciRunnerIDRe.MatchString(r.ID) {
		return fmt.Errorf("ci runner id %q invalid (use lowercase letters, digits, hyphens)", r.ID)
	}
	switch r.Provider {
	case CIRunnerProviderGitHub, CIRunnerProviderGitLab, CIRunnerProviderBuildkite:
	default:
		return fmt.Errorf("ci runner %q: provider must be github, gitlab, or buildkite", r.ID)
	}
	if r.Provider == CIRunnerProviderGitLab && strings.TrimSpace(r.GitLabURL) == "" {
		return fmt.Errorf("ci runner %q: gitlab_url required", r.ID)
	}
	if r.Provider == CIRunnerProviderGitHub {
		switch r.GitHubScope {
		case "", CIRunnerGitHubScopeRepo, CIRunnerGitHubScopeOrg:
		default:
			return fmt.Errorf("ci runner %q: github_scope must be repo or org", r.ID)
		}
	}
	if r.Resources.MemoryMB < 0 || r.Resources.CPUs < 0 {
		return fmt.Errorf("ci runner %q: resource limits must be non-negative", r.ID)
	}
	for _, e := range r.ExtraEnv {
		if strings.TrimSpace(e.Key) == "" {
			return fmt.Errorf("ci runner %q: extra_env key required", r.ID)
		}
		if e.Value != "" && e.SecretRef != "" {
			return fmt.Errorf("ci runner %q: env %q cannot set both value and secret_ref", r.ID, e.Key)
		}
	}
	if r.VaultEnv != nil {
		if strings.TrimSpace(r.VaultEnv.Project) == "" || strings.TrimSpace(r.VaultEnv.Environment) == "" {
			return fmt.Errorf("ci runner %q: vault_env project and environment required", r.ID)
		}
	}
	return nil
}

// DefaultCIRunnerLabels returns suggested labels for a provider on this host.
func DefaultCIRunnerLabels(arch string) []string {
	arch = strings.TrimSpace(strings.ToLower(arch))
	if arch == "" {
		arch = "linux"
	}
	return []string{"self-hosted", "obelisk", "linux", arch}
}