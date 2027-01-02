package deployments

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

func registryLoginServer(provider RegistryProvider) string {
	if provider == ProviderGHCR {
		return "ghcr.io"
	}
	return ""
}

// ResourceLimits holds optional container CPU and memory limits.
type ResourceLimits struct {
	MemoryLimitMB int
	CPULimit      float64
}

// DockerRunner abstracts Docker container lifecycle operations for testability.
type DockerRunner interface {
	Login(ctx context.Context, cred RegistryCredential) error
	Pull(ctx context.Context, imageRef string) error
	Run(ctx context.Context, name string, imageRef string, ports []PortMapping, env []string, volumes []VolumeMount, labels map[string]string, restart string, limits ResourceLimits) (string, error)
	PublishedTCPPort(ctx context.Context, containerIDOrName string, containerPort int) (int, error)
	RemoveOrphanDeploymentContainers(ctx context.Context, deploymentID, keepContainerID string) error
	StopAndRemove(ctx context.Context, containerIDOrName string) error
	Logs(ctx context.Context, containerIDOrName string, tail int) (string, error)
	ContainerState(ctx context.Context, containerIDOrName string) (ContainerState, error)
	ListManagedContainers(ctx context.Context) ([]ManagedContainer, error)
	ListLabeledContainers(ctx context.Context, labelKey, labelValue string) ([]LabeledContainer, error)
	DisableRestartAndStop(ctx context.Context, containerIDOrName string) error
	Pause(ctx context.Context, containerIDOrName string) error
	Unpause(ctx context.Context, containerIDOrName string) error
}

// CLIDockerRunner executes container operations via the local docker CLI.
type CLIDockerRunner struct{}

// DockerCLI returns the docker binary used for deployment and CI runner containers.
func DockerCLI() string {
	return dockerBinary()
}

func dockerBinary() string {
	if p := strings.TrimSpace(os.Getenv("OBELISK_DOCKER_BIN")); p != "" {
		if info, err := os.Stat(p); err == nil && !info.IsDir() && info.Mode()&0111 != 0 {
			return p
		}
	}
	if p, err := exec.LookPath("docker"); err == nil {
		return p
	}
	for _, candidate := range []string{"/usr/bin/docker", "/usr/local/bin/docker", "/bin/docker", "/snap/bin/docker"} {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() && info.Mode()&0111 != 0 {
			return candidate
		}
	}
	return "docker"
}

func (r *CLIDockerRunner) Login(ctx context.Context, cred RegistryCredential) error {
	if cred.Token == "" {
		return nil
	}
	if strings.TrimSpace(cred.Username) == "" {
		return fmt.Errorf("registry username is required for docker login")
	}
	args := []string{"login", "-u", cred.Username, "--password-stdin"}
	if server := registryLoginServer(cred.Provider); server != "" {
		args = []string{"login", server, "-u", cred.Username, "--password-stdin"}
	}
	cmd := exec.CommandContext(ctx, dockerBinary(), args...)
	cmd.Stdin = strings.NewReader(cred.Token)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("docker login: %w (%s)", err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

func (r *CLIDockerRunner) Pull(ctx context.Context, imageRef string) error {
	cmd := exec.CommandContext(ctx, dockerBinary(), "pull", imageRef)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return fmt.Errorf("docker pull %s: %w: %v (%s)", imageRef, ctxErr, err, strings.TrimSpace(stderr.String()))
		}
		return fmt.Errorf("docker pull %s: %w (%s)", imageRef, err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

func (r *CLIDockerRunner) Run(ctx context.Context, name string, imageRef string, ports []PortMapping, env []string, volumes []VolumeMount, labels map[string]string, restart string, limits ResourceLimits) (string, error) {
	if restart == "" {
		restart = ProductionRestartPolicy
	}
	args := []string{"run", "-d", "--name", name, "--restart", restart}
	if limits.MemoryLimitMB > 0 {
		args = append(args, "--memory", fmt.Sprintf("%dm", limits.MemoryLimitMB))
	}
	if limits.CPULimit > 0 {
		args = append(args, "--cpus", strconv.FormatFloat(limits.CPULimit, 'f', -1, 64))
	}
	for _, p := range ports {
		proto := p.Protocol
		if proto == "" {
			proto = "tcp"
		}
		args = append(args, "-p", fmt.Sprintf("%d:%d/%s", p.HostPort, p.ContainerPort, proto))
	}
	for _, e := range env {
		args = append(args, "-e", e)
	}
	for _, v := range volumes {
		args = append(args, "-v", fmt.Sprintf("%s:%s", v.HostPath, v.ContainerPath))
	}
	for k, v := range labels {
		args = append(args, "--label", fmt.Sprintf("%s=%s", k, v))
	}
	args = append(args, imageRef)

	cmd := exec.CommandContext(ctx, dockerBinary(), args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("docker run %s: %w (%s)", name, err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(stdout.String()), nil
}

func (r *CLIDockerRunner) PublishedTCPPort(ctx context.Context, containerIDOrName string, containerPort int) (int, error) {
	cmd := exec.CommandContext(ctx, dockerBinary(), "port", containerIDOrName, fmt.Sprintf("%d/tcp", containerPort))
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return 0, fmt.Errorf("docker port %s: %w (%s)", containerIDOrName, err, msg)
		}
		return 0, fmt.Errorf("docker port %s: %w", containerIDOrName, err)
	}
	line := strings.TrimSpace(stdout.String())
	if line == "" {
		return 0, fmt.Errorf("docker port %s: no mapping for %d/tcp", containerIDOrName, containerPort)
	}
	// 0.0.0.0:49153 or [::]:49153
	if i := strings.LastIndex(line, ":"); i >= 0 && i < len(line)-1 {
		port, err := strconv.Atoi(line[i+1:])
		if err == nil && port > 0 {
			return port, nil
		}
	}
	return 0, fmt.Errorf("docker port %s: parse %q", containerIDOrName, line)
}

func (r *CLIDockerRunner) RemoveOrphanDeploymentContainers(ctx context.Context, deploymentID, keepContainerID string) error {
	if deploymentID == "" {
		return nil
	}
	cmd := exec.CommandContext(ctx, dockerBinary(), "ps", "-aq", "--filter", "label=obelisk.deployment.id="+deploymentID)
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	keep := strings.TrimSpace(keepContainerID)
	for _, id := range strings.Fields(string(out)) {
		if id == "" {
			continue
		}
		if keep != "" && (id == keep || strings.HasPrefix(keep, id) || strings.HasPrefix(id, keep)) {
			continue
		}
		_ = r.StopAndRemove(ctx, id)
	}
	return nil
}

func (r *CLIDockerRunner) StopAndRemove(ctx context.Context, containerIDOrName string) error {
	if containerIDOrName == "" {
		return nil
	}
	_ = exec.CommandContext(ctx, dockerBinary(), "stop", "-t", "5", containerIDOrName).Run()
	cmd := exec.CommandContext(ctx, dockerBinary(), "rm", "-f", containerIDOrName)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("docker rm %s: %w (%s)", containerIDOrName, err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

func (r *CLIDockerRunner) Logs(ctx context.Context, containerIDOrName string, tail int) (string, error) {
	if tail <= 0 {
		tail = 100
	}
	cmd := exec.CommandContext(ctx, dockerBinary(), "logs", "--tail", fmt.Sprintf("%d", tail), containerIDOrName)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("docker logs %s: %w", containerIDOrName, err)
	}
	return out.String(), nil
}

func (r *CLIDockerRunner) ContainerState(ctx context.Context, containerIDOrName string) (ContainerState, error) {
	cmd := exec.CommandContext(ctx, dockerBinary(), "inspect", "-f", "{{json .State}}", containerIDOrName)
	out, err := cmd.Output()
	if err != nil {
		return ContainerState{}, fmt.Errorf("docker inspect %s: %w", containerIDOrName, err)
	}
	var raw struct {
		Status       string `json:"Status"`
		ExitCode     int    `json:"ExitCode"`
		Error        string `json:"Error"`
		Restarting   bool   `json:"Restarting"`
		RestartCount int    `json:"RestartCount"`
	}
	if err := json.Unmarshal(out, &raw); err != nil {
		return ContainerState{}, fmt.Errorf("docker inspect %s: parse state: %w", containerIDOrName, err)
	}
	return ContainerState{
		Status:       raw.Status,
		ExitCode:     raw.ExitCode,
		Error:        raw.Error,
		Restarting:   raw.Restarting,
		RestartCount: raw.RestartCount,
	}, nil
}