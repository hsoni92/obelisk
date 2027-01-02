package cirunners

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"

	"github.com/hsoni92/obelisk/internal/deployments"
)

// RunningRunner describes a managed CI container.
type RunningRunner struct {
	ID           string
	Name         string
	Provider     string
	ContainerID  string
	ConfigHash   string
	State        deployments.ContainerState
}

// ListManaged lists Obelisk CI runner containers.
func ListManaged(ctx context.Context, dockerBin string) ([]RunningRunner, error) {
	if dockerBin == "" {
		dockerBin = "docker"
	}
	out, err := exec.CommandContext(ctx, dockerBin, "ps", "-aq", "--filter", "label="+LabelManaged+"="+ManagedValue).Output()
	if err != nil {
		return nil, fmt.Errorf("docker ps: %w", err)
	}
	ids := strings.Fields(string(out))
	if len(ids) == 0 {
		return nil, nil
	}
	raw, err := exec.CommandContext(ctx, dockerBin, append([]string{"inspect"}, ids...)...).Output()
	if err != nil {
		return nil, fmt.Errorf("docker inspect: %w", err)
	}
	var items []struct {
		ID     string `json:"Id"`
		Name   string `json:"Name"`
		Config struct {
			Labels map[string]string `json:"Labels"`
		} `json:"Config"`
		State struct {
			Status     string `json:"Status"`
			ExitCode   int    `json:"ExitCode"`
			Error      string `json:"Error"`
			Restarting bool   `json:"Restarting"`
		} `json:"State"`
		RestartCount int `json:"RestartCount"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	res := make([]RunningRunner, 0, len(items))
	for _, it := range items {
		res = append(res, RunningRunner{
			ID:          it.Config.Labels[LabelRunnerID],
			Name:        strings.TrimPrefix(it.Name, "/"),
			Provider:    it.Config.Labels[LabelProvider],
			ContainerID: it.ID,
			ConfigHash:  it.Config.Labels["obelisk.ci_runner.config_hash"],
			State: deployments.ContainerState{
				Status:       it.State.Status,
				ExitCode:     it.State.ExitCode,
				Error:        it.State.Error,
				Restarting:   it.State.Restarting,
				RestartCount: it.RestartCount,
			},
		})
	}
	return res, nil
}