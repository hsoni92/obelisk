package cirunners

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

// WorkDir returns the host path for runner persistence.
func WorkDir(libRoot, runnerID string) string {
	return libRoot + "/ci-runners/" + runnerID
}