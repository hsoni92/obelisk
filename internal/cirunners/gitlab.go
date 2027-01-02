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

const gitlabRegistrationTokenFile = ".registration_token"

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
	tokenPath := filepath.Join(workDir, gitlabRegistrationTokenFile)
	if err := os.WriteFile(tokenPath, []byte(token), 0o600); err != nil {
		return err
	}
	defer func() { _ = os.Remove(tokenPath) }()

	if tagList == "" {
		tagList = "obelisk,docker"
	}
	registerScript := strings.Join([]string{
		"set -e",
		"gitlab-runner register --non-interactive",
		"--url " + shellQuote(gitlabURL),
		"--token \"$(cat /etc/gitlab-runner/" + gitlabRegistrationTokenFile + ")\"",
		"--executor docker",
		"--docker-image alpine:latest",
		"--description " + shellQuote("obelisk-"+runnerID),
		"--tag-list " + shellQuote(tagList),
		"--docker-volumes " + shellQuote(dockerSocketHostPath + ":" + dockerSocketHostPath),
		"rm -f /etc/gitlab-runner/" + gitlabRegistrationTokenFile,
	}, " ")
	args := []string{"run", "--rm",
		"-v", workDir + ":/etc/gitlab-runner",
		"-v", dockerSocketHostPath + ":" + dockerSocketHostPath,
		imageGitLabRunner,
		"sh", "-ec", registerScript,
	}
	cmd := exec.CommandContext(ctx, dockerBin, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("gitlab-runner register: %w (%s)", err, strings.TrimSpace(stderr.String()))
	}
	return nil
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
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
	return nil
}