package cirunners

import (
	"context"
	"fmt"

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

// ListManaged lists Obelisk CI runner containers via the docker CLI binary.
func ListManaged(ctx context.Context, dockerBin string) ([]RunningRunner, error) {
	_ = dockerBin
	return ListManagedFromDocker(ctx, &deployments.CLIDockerRunner{})
}

// ListManagedFromDocker lists CI runners using the injected DockerRunner (testable).
func ListManagedFromDocker(ctx context.Context, d deployments.DockerRunner) ([]RunningRunner, error) {
	if d == nil {
		return nil, fmt.Errorf("docker runner required")
	}
	items, err := d.ListLabeledContainers(ctx, LabelManaged, ManagedValue)
	if err != nil {
		return nil, err
	}
	res := make([]RunningRunner, 0, len(items))
	for _, it := range items {
		labels := it.Labels
		if labels == nil {
			labels = map[string]string{}
		}
		res = append(res, RunningRunner{
			ID:          labels[LabelRunnerID],
			Name:        it.Name,
			Provider:    labels[LabelProvider],
			ContainerID: it.ID,
			ConfigHash:  labels["obelisk.ci_runner.config_hash"],
			State:       it.State,
		})
	}
	return res, nil
}