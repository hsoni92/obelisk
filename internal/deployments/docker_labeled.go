package deployments

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
)

// LabeledContainer is a docker container selected by an exact label key=value.
type LabeledContainer struct {
	ID     string
	Name   string
	Labels map[string]string
	State  ContainerState
}

// ListLabeledContainers returns containers matching label key=value.
func (r *CLIDockerRunner) ListLabeledContainers(ctx context.Context, labelKey, labelValue string) ([]LabeledContainer, error) {
	if strings.TrimSpace(labelKey) == "" {
		return nil, fmt.Errorf("label key required")
	}
	filter := "label=" + labelKey + "=" + labelValue
	out, err := exec.CommandContext(ctx, dockerBinary(), "ps", "-aq", "--filter", filter).Output()
	if err != nil {
		return nil, fmt.Errorf("docker ps: %w", err)
	}
	ids := strings.Fields(string(out))
	if len(ids) == 0 {
		return nil, nil
	}
	raw, err := exec.CommandContext(ctx, dockerBinary(), append([]string{"inspect"}, ids...)...).Output()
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
		return nil, fmt.Errorf("docker inspect: parse: %w", err)
	}
	res := make([]LabeledContainer, 0, len(items))
	for _, it := range items {
		res = append(res, LabeledContainer{
			ID:     it.ID,
			Name:   strings.TrimPrefix(it.Name, "/"),
			Labels: it.Config.Labels,
			State: ContainerState{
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