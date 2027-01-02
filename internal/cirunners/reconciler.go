package cirunners

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/deployments"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Manager reconciles CI runner containers against spec.
type Manager struct {
	ConfigPath string
	Docker     deployments.DockerRunner
	Resolve        SecretResolver
	ResolveVaultEnv VaultEnvResolver
	Logf           func(string, ...any)

	mu      sync.Mutex
	lastErr map[string]string
}

func NewManager(configPath string, docker deployments.DockerRunner, resolve SecretResolver) *Manager {
	return &Manager{
		ConfigPath: configPath,
		Docker:     docker,
		Resolve:    resolve,
		lastErr:    map[string]string{},
	}
}

func (m *Manager) listManaged(ctx context.Context) ([]RunningRunner, error) {
	return ListManagedFromDocker(ctx, m.Docker)
}

func (m *Manager) logf(format string, args ...any) {
	if m.Logf != nil {
		m.Logf(format, args...)
	}
}

func (m *Manager) libRoot() string {
	if v := strings.TrimSpace(os.Getenv("OBELISK_LIB_DIR")); v != "" {
		return v
	}
	return filepath.Dir(config.EnsureReadablePath(m.ConfigPath))
}

// Reconcile applies desired CI runners when the feature is enabled.
func (m *Manager) Reconcile(ctx context.Context, spec obelisk.Spec, creds CredentialsFile) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if !obelisk.CIRunnersFeatureEnabled(spec) {
		return m.teardownAllLocked(ctx)
	}

	running, err := m.listManaged(ctx)
	if err != nil {
		return err
	}
	byID := map[string]RunningRunner{}
	for _, r := range running {
		if r.ID != "" {
			byID[r.ID] = r
		}
	}

	want := map[string]struct{}{}
	for _, runner := range spec.CIRunners {
		if !runner.Enabled {
			if ex, ok := byID[runner.ID]; ok {
				_ = m.Docker.StopAndRemove(ctx, ex.ContainerID)
			}
			delete(m.lastErr, runner.ID)
			continue
		}
		want[runner.ID] = struct{}{}
		sec := creds.Runners[runner.ID]
		if err := m.ensureRunner(ctx, runner, sec); err != nil {
			m.lastErr[runner.ID] = err.Error()
			m.logf("ci runner %s: %v", runner.ID, err)
		} else {
			delete(m.lastErr, runner.ID)
		}
	}

	for id, ex := range byID {
		if _, ok := want[id]; !ok {
			_ = m.Docker.StopAndRemove(ctx, ex.ContainerID)
		}
	}
	return nil
}

// TeardownAll stops every managed CI runner container.
func (m *Manager) TeardownAll(ctx context.Context) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.teardownAllLocked(ctx)
}

func (m *Manager) teardownAllLocked(ctx context.Context) error {
	running, err := m.listManaged(ctx)
	if err != nil {
		return err
	}
	for _, r := range running {
		_ = m.Docker.StopAndRemove(ctx, r.ContainerID)
	}
	m.lastErr = map[string]string{}
	return nil
}

// LastError returns the most recent reconcile error for a runner id.
func (m *Manager) LastError(id string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.lastErr[id]
}

func (m *Manager) ensureRunner(ctx context.Context, runner obelisk.CIRunner, sec RunnerSecrets) error {
	workDir := WorkDir(m.libRoot(), runner.ID)
	if err := os.MkdirAll(workDir, 0o700); err != nil {
		return err
	}

	wasMissingToken := runner.Provider == obelisk.CIRunnerProviderGitHub && strings.TrimSpace(sec.RegistrationToken) == ""
	sec = m.resolveGitHubToken(ctx, runner, sec)
	if wasMissingToken && strings.TrimSpace(sec.RegistrationToken) != "" {
		_ = m.persistRunnerSecrets(runner.ID, sec)
	}

	switch runner.Provider {
	case obelisk.CIRunnerProviderGitLab:
		tags := strings.Join(runner.Tags, ",")
		if err := EnsureGitLabRunnerRegistered(ctx, deployments.DockerCLI(), workDir, runner.GitLabURL, sec.GitLabToken, runner.ID, tags); err != nil {
			return err
		}
	case obelisk.CIRunnerProviderBuildkite:
		if strings.TrimSpace(sec.BuildkiteToken) == "" {
			return fmt.Errorf("buildkite agent token required (authentication required)")
		}
		hooksDir := BuildkiteHooksDir(workDir)
		if err := os.MkdirAll(hooksDir, 0o755); err != nil {
			return err
		}
	case obelisk.CIRunnerProviderGitHub:
		if strings.TrimSpace(sec.GitHubURL) == "" {
			return fmt.Errorf("github_url required in credentials")
		}
		if strings.TrimSpace(sec.RegistrationToken) == "" {
			return fmt.Errorf("registration token required (authentication required)")
		}
	}

	hash, err := configHash(runner, sec)
	if err != nil {
		return err
	}

	running, _ := m.listManaged(ctx)
	var existing *RunningRunner
	for i := range running {
		if running[i].ID == runner.ID {
			existing = &running[i]
			break
		}
	}
	if existing != nil && existing.ConfigHash == hash && strings.EqualFold(existing.State.Status, "running") {
		return nil
	}
	if existing != nil {
		_ = m.Docker.StopAndRemove(ctx, existing.ContainerID)
	}

	image := RunnerImage(runner.Provider)
	if err := m.Docker.Pull(ctx, image); err != nil {
		return err
	}

	labels := map[string]string{
		LabelManaged:                     ManagedValue,
		LabelRunnerID:                    runner.ID,
		LabelProvider:                    runner.Provider,
		"obelisk.ci_runner.config_hash": hash,
	}

	var env []string
	var volumes []deployments.VolumeMount

	switch runner.Provider {
	case obelisk.CIRunnerProviderGitHub:
		env, err = BuildEnv(ctx, runner, sec, m.Resolve, m.ResolveVaultEnv)
		if err != nil {
			return err
		}
		volumes = []deployments.VolumeMount{
			{HostPath: workDir, ContainerPath: "/runner"},
			{HostPath: dockerSocketHostPath, ContainerPath: dockerSocketHostPath},
		}
	case obelisk.CIRunnerProviderGitLab:
		volumes = []deployments.VolumeMount{
			{HostPath: workDir, ContainerPath: "/etc/gitlab-runner"},
			{HostPath: dockerSocketHostPath, ContainerPath: dockerSocketHostPath},
		}
	case obelisk.CIRunnerProviderBuildkite:
		env, err = BuildEnv(ctx, runner, sec, m.Resolve, m.ResolveVaultEnv)
		if err != nil {
			return err
		}
		volumes = []deployments.VolumeMount{
			{HostPath: workDir, ContainerPath: "/var/lib/buildkite-agent"},
			{HostPath: BuildkiteHooksDir(workDir), ContainerPath: BuildkiteHooksContainerPath},
			{HostPath: dockerSocketHostPath, ContainerPath: dockerSocketHostPath},
		}
	}

	limits := deployments.ResourceLimits{
		MemoryLimitMB: runner.Resources.MemoryMB,
		CPULimit:      runner.Resources.CPUs,
	}

	name := ContainerName(runner.ID)
	// Remove a leaked container with the same name but missing labels.
	_ = m.Docker.StopAndRemove(ctx, name)
	_, err = m.Docker.Run(ctx, name, image, nil, env, volumes, labels, deployments.ProductionRestartPolicy, limits)
	return err
}

func (m *Manager) persistRunnerSecrets(runnerID string, sec RunnerSecrets) error {
	creds, _, err := LoadCredentials(m.ConfigPath)
	if err != nil {
		return err
	}
	if creds.Runners == nil {
		creds.Runners = map[string]RunnerSecrets{}
	}
	cur := creds.Runners[runnerID]
	if strings.TrimSpace(sec.RegistrationToken) != "" {
		cur.RegistrationToken = sec.RegistrationToken
	}
	if strings.TrimSpace(sec.GitHubURL) != "" {
		cur.GitHubURL = sec.GitHubURL
	}
	creds.Runners[runnerID] = cur
	return SaveCredentials(m.ConfigPath, creds)
}

func (m *Manager) resolveGitHubToken(ctx context.Context, runner obelisk.CIRunner, sec RunnerSecrets) RunnerSecrets {
	if runner.Provider != obelisk.CIRunnerProviderGitHub {
		return sec
	}
	if strings.TrimSpace(sec.RegistrationToken) != "" {
		return sec
	}
	pat := strings.TrimSpace(sec.GitHubPAT)
	url := strings.TrimSpace(sec.GitHubURL)
	if pat == "" || url == "" {
		return sec
	}
	tok, err := MintGitHubRegistrationToken(ctx, pat, url, runner.GitHubScope)
	if err != nil {
		m.lastErr[runner.ID] = err.Error()
		return sec
	}
	sec.RegistrationToken = tok
	return sec
}

func secretsHash(sec RunnerSecrets) string {
	s := strings.Join([]string{
		sec.RegistrationToken,
		sec.GitHubPAT,
		sec.GitHubURL,
		sec.GitLabToken,
		sec.BuildkiteToken,
	}, "\x00")
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:8])
}

func configHash(runner obelisk.CIRunner, sec RunnerSecrets) (string, error) {
	var envParts []string
	for _, e := range runner.ExtraEnv {
		if e.SecretRef != "" {
			envParts = append(envParts, e.Key+"=ref:"+e.SecretRef)
		} else {
			envParts = append(envParts, e.Key+"="+e.Value)
		}
	}
	vaultKey := ""
	if runner.VaultEnv != nil {
		vaultKey = runner.VaultEnv.Project + "/" + runner.VaultEnv.Environment
	}
	s := strings.Join([]string{
		runner.Provider,
		runner.GitLabURL,
		runner.GitHubScope,
		strings.Join(runner.Labels, ","),
		strings.Join(runner.Tags, ","),
		strings.Join(runner.BuildkiteTags, ","),
		RunnerImage(runner.Provider),
		fmt.Sprintf("%d:%f", runner.Resources.MemoryMB, runner.Resources.CPUs),
		vaultKey,
		strings.Join(envParts, ","),
		secretsHash(sec),
	}, "|")
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:16]), nil
}