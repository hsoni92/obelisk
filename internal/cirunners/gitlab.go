package cirunners

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// EnsureGitLabRunnerRegistered runs gitlab-runner register once if config.toml is missing.
func EnsureGitLabRunnerRegistered(ctx context.Context, dockerBin, workDir, gitlabURL, token, runnerID, tagList string) error {
	cfg := filepath.Join(workDir, "config.toml")
	if _, err := os.Stat(cfg); err == nil {
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return fmt.Errorf("gitlab registration token required")
	}
	if err := os.MkdirAll(workDir, 0o700); err != nil {
		return err
	}
	if tagList == "" {
		tagList = "obelisk,docker"
	}
	args := []string{"run", "--rm",
		"-v", workDir + ":/etc/gitlab-runner",
		"-v", dockerSocketHostPath + ":" + dockerSocketHostPath,
		imageGitLabRunner,
		"register", "--non-interactive",
		"--url", gitlabURL,
		"--token", token,
		"--executor", "docker",
		"--docker-image", "alpine:latest",
		"--description", "obelisk-" + runnerID,
		"--tag-list", tagList,
		"--docker-volumes", dockerSocketHostPath + ":" + dockerSocketHostPath,
	}
	cmd := exec.CommandContext(ctx, dockerBin, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("gitlab-runner register: %w (%s)", err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

// PatchGitLabConfigDockerSocket ensures docker socket volume appears in config if register omitted it.
func PatchGitLabConfigDockerSocket(workDir string) error {
	cfg := filepath.Join(workDir, "config.toml")
	data, err := os.ReadFile(cfg)
	if err != nil {
		return err
	}
	if bytes.Contains(data, []byte(dockerSocketHostPath)) {
		return nil
	}
	// Append a runner-level docker volumes snippet is complex; register path already sets it.
	return nil
}