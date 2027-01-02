package cirunners

import (
	"context"
	"fmt"
	"strings"

	"github.com/hsoni92/obelisk/internal/deployments"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// SecretResolver resolves vault secret refs for runner env injection.
type SecretResolver func(ctx context.Context, ref string) (string, error)

// VaultEnvResolver returns all secrets in a vault project/environment.
type VaultEnvResolver func(ctx context.Context, project, env string) (map[string]string, error)

// BuildEnv returns docker -e arguments for a runner.
func BuildEnv(ctx context.Context, runner obelisk.CIRunner, sec RunnerSecrets, resolve SecretResolver, vaultEnv VaultEnvResolver) ([]string, error) {
	var out []string
	switch runner.Provider {
	case obelisk.CIRunnerProviderGitHub:
		url := strings.TrimSpace(sec.GitHubURL)
		if url == "" {
			return nil, fmt.Errorf("github_url required for runner %s", runner.ID)
		}
		token := strings.TrimSpace(sec.RegistrationToken)
		if token == "" {
			return nil, fmt.Errorf("registration token required for runner %s", runner.ID)
		}
		labels := strings.Join(appendDefaultObeliskLabels(runner.Labels), ",")
		tgt, err := EffectiveGitHubScope(runner, url)
		if err != nil {
			return nil, err
		}
		if tgt.Scope == obelisk.CIRunnerGitHubScopeOrg {
			out = append(out,
				"RUNNER_NAME="+ContainerName(runner.ID),
				"RUNNER_ORG_NAME="+tgt.Owner,
				"RUNNER_TOKEN="+token,
				"RUNNER_SCOPE=org",
				"RUNNER_LABELS="+labels,
				"DISABLE_AUTO_UPDATE=true",
				"RUNNER_WORKDIR=/runner/work",
			)
		} else {
			out = append(out,
				"RUNNER_NAME="+ContainerName(runner.ID),
				"RUNNER_REPOSITORY_URL="+tgt.URL,
				"RUNNER_TOKEN="+token,
				"RUNNER_SCOPE=repo",
				"RUNNER_LABELS="+labels,
				"DISABLE_AUTO_UPDATE=true",
				"RUNNER_WORKDIR=/runner/work",
			)
		}
	case obelisk.CIRunnerProviderGitLab:
		// Token supplied via register step; long-running container uses config file.
	case obelisk.CIRunnerProviderBuildkite:
		tok := strings.TrimSpace(sec.BuildkiteToken)
		if tok == "" {
			return nil, fmt.Errorf("buildkite agent token required for runner %s", runner.ID)
		}
		tags := strings.Join(runner.BuildkiteTags, ",")
		out = append(out,
			"BUILDKITE_AGENT_TOKEN="+tok,
			"BUILDKITE_AGENT_TAGS="+tags,
		)
	default:
		return nil, fmt.Errorf("unknown provider %q", runner.Provider)
	}

	if runner.VaultEnv != nil && vaultEnv != nil {
		m, err := vaultEnv(ctx, runner.VaultEnv.Project, runner.VaultEnv.Environment)
		if err != nil {
			return nil, fmt.Errorf("vault_env %s/%s: %w", runner.VaultEnv.Project, runner.VaultEnv.Environment, err)
		}
		for k, v := range m {
			if strings.TrimSpace(k) == "" {
				continue
			}
			out = append(out, k+"="+v)
		}
	}
	for _, e := range runner.ExtraEnv {
		key := strings.TrimSpace(e.Key)
		if key == "" {
			continue
		}
		val := e.Value
		if e.SecretRef != "" {
			if resolve == nil {
				return nil, fmt.Errorf("secret resolver required for %s", key)
			}
			parsed, err := deployments.ParseVaultSecretRef(e.SecretRef)
			if err != nil {
				return nil, err
			}
			ref := deployments.FormatVaultSecretRef(parsed.Project, parsed.Env, parsed.Name)
			v, err := resolve(ctx, ref)
			if err != nil {
				return nil, err
			}
			val = v
		}
		out = append(out, key+"="+val)
	}
	return out, nil
}

func appendDefaultObeliskLabels(labels []string) []string {
	hasObelisk := false
	for _, l := range labels {
		if l == "obelisk" {
			hasObelisk = true
			break
		}
	}
	if !hasObelisk {
		labels = append([]string{"obelisk"}, labels...)
	}
	if len(labels) == 0 {
		return []string{"self-hosted", "obelisk", "linux"}
	}
	return labels
}