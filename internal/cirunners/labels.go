package cirunners

import "path/filepath"

const (
	LabelManaged  = "obelisk.managed"
	ManagedValue  = "ci-runner"
	LabelRunnerID = "obelisk.ci_runner.id"
	LabelProvider = "obelisk.ci_runner.provider"
)

// ContainerName returns the docker name for a runner.
func ContainerName(runnerID string) string {
	return "obelisk-ci-" + runnerID
}

// BuildkiteHooksContainerPath is the hook directory in the official buildkite/agent image.
const BuildkiteHooksContainerPath = "/buildkite/hooks"

// WorkDir returns the host path for runner persistence.
func WorkDir(libRoot, runnerID string) string {
	return libRoot + "/ci-runners/" + runnerID
}

// BuildkiteHooksDir is the host path for operator-managed Buildkite hook scripts.
func BuildkiteHooksDir(workDir string) string {
	return filepath.Join(workDir, "hooks")
}