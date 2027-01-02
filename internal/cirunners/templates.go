package cirunners

import (
	"runtime"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Pinned images (tags chosen for broad arch support; bump intentionally).
const (
	imageGitHubRunner    = "myoung34/github-runner:latest"
	imageGitLabRunner    = "gitlab/gitlab-runner:latest"
	imageBuildkiteAgent  = "buildkite/agent:3"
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