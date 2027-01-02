package cirunners

import (
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// RuntimeStatus is exposed via the admin API.
type RuntimeStatus struct {
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

// ComputeStatus derives human-readable state for a runner.
func ComputeStatus(runner obelisk.CIRunner, featureEnabled bool, running *RunningRunner, errMsg string) RuntimeStatus {
	if !featureEnabled {
		return RuntimeStatus{State: obelisk.CIRunnerStateDisabled, Message: "CI runners feature is disabled"}
	}
	if !runner.Enabled {
		return RuntimeStatus{State: obelisk.CIRunnerStateDisabled, Message: "Runner disabled in config"}
	}
	if strings.TrimSpace(errMsg) != "" {
		if strings.Contains(strings.ToLower(errMsg), "authentication") || strings.Contains(strings.ToLower(errMsg), "token") {
			return RuntimeStatus{State: obelisk.CIRunnerStateAuthenticationRequired, Message: errMsg}
		}
		if strings.Contains(strings.ToLower(errMsg), "docker") {
			return RuntimeStatus{State: obelisk.CIRunnerStateDockerUnavailable, Message: errMsg}
		}
		return RuntimeStatus{State: obelisk.CIRunnerStateError, Message: errMsg}
	}
	if running == nil {
		return RuntimeStatus{State: obelisk.CIRunnerStateRegistering, Message: "Starting agent container"}
	}
	switch strings.ToLower(running.State.Status) {
	case "running":
		return RuntimeStatus{State: obelisk.CIRunnerStateWaitingForJobs, Message: "Agent online"}
	case "created", "restarting":
		return RuntimeStatus{State: obelisk.CIRunnerStateRegistering, Message: running.State.Status}
	default:
		if running.State.ExitCode != 0 {
			return RuntimeStatus{State: obelisk.CIRunnerStateError, Message: running.State.Error}
		}
		return RuntimeStatus{State: obelisk.CIRunnerStateConnected, Message: running.State.Status}
	}
}