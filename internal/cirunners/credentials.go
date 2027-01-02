package cirunners

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"github.com/hsoni92/obelisk/internal/config"
)

const credentialsFile = "ci.credentials.json"

// RunnerSecrets holds tokens for one runner.
type RunnerSecrets struct {
	RegistrationToken string `json:"registration_token,omitempty"`
	GitHubURL         string `json:"github_url,omitempty"`
	GitHubPAT         string `json:"github_pat,omitempty"`
	GitLabToken       string `json:"gitlab_token,omitempty"`
	BuildkiteToken    string `json:"buildkite_agent_token,omitempty"`
}

// CredentialsFile stores CI runner secrets keyed by runner id.
type CredentialsFile struct {
	Version int                      `json:"version"`
	Runners map[string]RunnerSecrets `json:"runners,omitempty"`
}

func credentialsPath(configPath string) string {
	return filepath.Join(config.CredentialsDir(configPath), credentialsFile)
}

func LoadCredentials(configPath string) (CredentialsFile, bool, error) {
	p := credentialsPath(configPath)
	data, err := os.ReadFile(p)
	if err != nil {
		if os.IsNotExist(err) {
			return CredentialsFile{Version: 1, Runners: map[string]RunnerSecrets{}}, false, nil
		}
		return CredentialsFile{}, false, err
	}
	var c CredentialsFile
	if err := json.Unmarshal(data, &c); err != nil {
		return CredentialsFile{}, false, fmt.Errorf("parse ci credentials: %w", err)
	}
	if c.Runners == nil {
		c.Runners = map[string]RunnerSecrets{}
	}
	if c.Version == 0 {
		c.Version = 1
	}
	ok := len(c.Runners) > 0
	return c, ok, nil
}

func SaveCredentials(configPath string, c CredentialsFile) error {
	if c.Runners == nil {
		c.Runners = map[string]RunnerSecrets{}
	}
	if c.Version == 0 {
		c.Version = 1
	}
	dir := config.CredentialsDir(configPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	p := credentialsPath(configPath)
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}