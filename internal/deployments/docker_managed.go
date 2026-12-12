package deployments

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// ListManagedContainers returns every container Obelisk started for a deployment,
// running or not, identified by the obelisk.deployment.id label.
func (r *CLIDockerRunner) ListManagedContainers(ctx context.Context) ([]ManagedContainer, error) {
	out, err := exec.CommandContext(ctx, dockerBinary(), "ps", "-aq", "--filter", "label="+LabelDeploymentID).Output()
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
		ID           string `json:"Id"`
		Name         string `json:"Name"`
		Created      string `json:"Created"`
		RestartCount int    `json:"RestartCount"`
		Config       struct {
			Labels map[string]string `json:"Labels"`
		} `json:"Config"`
		State struct {
			Status     string `json:"Status"`
			ExitCode   int    `json:"ExitCode"`
			Error      string `json:"Error"`
			Restarting bool   `json:"Restarting"`
		} `json:"State"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("docker inspect: parse: %w", err)
	}
	res := make([]ManagedContainer, 0, len(items))
	for _, it := range items {
		created, _ := time.Parse(time.RFC3339Nano, it.Created)
		res = append(res, ManagedContainer{
			ID:           it.ID,
			Name:         strings.TrimPrefix(it.Name, "/"),
			DeploymentID: it.Config.Labels[LabelDeploymentID],
			CreatedAt:    created,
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

// DisableRestartAndStop clears the restart policy first so the daemon cannot
// bring the container back, then stops it. The container is kept for inspection.
func (r *CLIDockerRunner) DisableRestartAndStop(ctx context.Context, containerIDOrName string) error {
	if containerIDOrName == "" {
		return nil
	}
	var stderr bytes.Buffer
	upd := exec.CommandContext(ctx, dockerBinary(), "update", "--restart=no", containerIDOrName)
	upd.Stderr = &stderr
	if err := upd.Run(); err != nil {
		return fmt.Errorf("docker update %s: %w (%s)", containerIDOrName, err, strings.TrimSpace(stderr.String()))
	}
	stderr.Reset()
	stop := exec.CommandContext(ctx, dockerBinary(), "stop", "-t", "5", containerIDOrName)
	stop.Stderr = &stderr
	if err := stop.Run(); err != nil {
		return fmt.Errorf("docker stop %s: %w (%s)", containerIDOrName, err, strings.TrimSpace(stderr.String()))
	}
	return nil
}
