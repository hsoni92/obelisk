package deployments

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func registryLoginServer(provider RegistryProvider) string {
	if provider == ProviderGHCR {
		return "ghcr.io"
	}
	return ""
}

// DockerRunner abstracts Docker container lifecycle operations for testability.
type DockerRunner interface {
	Login(ctx context.Context, cred RegistryCredential) error
	Pull(ctx context.Context, imageRef string) error
	Run(ctx context.Context, name string, imageRef string, ports []PortMapping, env []string, volumes []VolumeMount, labels map[string]string) (string, error)
	StopAndRemove(ctx context.Context, containerIDOrName string) error
	Logs(ctx context.Context, containerIDOrName string, tail int) (string, error)
}

// CLIDockerRunner executes container operations via the local docker CLI.
type CLIDockerRunner struct{}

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
		return fmt.Errorf("docker pull %s: %w (%s)", imageRef, err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

func (r *CLIDockerRunner) Run(ctx context.Context, name string, imageRef string, ports []PortMapping, env []string, volumes []VolumeMount, labels map[string]string) (string, error) {
	args := []string{"run", "-d", "--name", name, "--restart", "unless-stopped"}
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
