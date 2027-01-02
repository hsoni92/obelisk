package cirunners

import (
	"runtime"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Pinned image refs (version tags; bump intentionally on release).
const (
	imageGitHubRunner   = "myoung34/github-runner:ubuntu-22.04"
	imageGitLabRunner   = "gitlab/gitlab-runner:v17.6.1"
	// v3.115 and earlier are unsupported as of 2027-01-01; see Buildkite agent version support policy.
	imageBuildkiteAgent = "buildkite/agent:4.25.0"
	dockerSocketHostPath = "/var/run/docker.sock"
)

// RunnerImage returns the container image for a provider.
func RunnerImage(provider string) string {
	switch provider {
	case obelisk.CIRunnerProviderGitHub:
		return imageGitHubRunner
	case obelisk.CIRunnerProviderGitLab:
		return imageGitLabRunner
	case obelisk.CIRunnerProviderBuildkite:
		return imageBuildkiteAgent
	default:
		return ""
	}
}

// HostArchLabel returns arm64 or amd64 for default runner labels.
func HostArchLabel() string {
	switch runtime.GOARCH {
	case "arm64":
		return "arm64"
	default:
		return "amd64"
	}
}

// DefaultBuildkiteTags returns agent tags for a new Buildkite runner when none are set.
// docker=true matches the mounted Docker socket so pipeline steps requiring Docker can schedule.
func DefaultBuildkiteTags() []string {
	return []string{"obelisk", "queue=default", "docker=true", HostArchLabel()}
}