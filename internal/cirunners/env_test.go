package cirunners

import (
	"context"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestBuildEnvVaultEnv(t *testing.T) {
	runner := obelisk.CIRunner{
		ID:       "bk",
		Provider: obelisk.CIRunnerProviderBuildkite,
		VaultEnv: &obelisk.CIRunnerVaultEnv{Project: "p", Environment: "ci"},
		BuildkiteTags: []string{"obelisk"},
	}
	sec := RunnerSecrets{BuildkiteToken: "tok"}
	env, err := BuildEnv(context.Background(), runner, sec, nil, func(ctx context.Context, project, env string) (map[string]string, error) {
		return map[string]string{"API_KEY": "secret"}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, e := range env {
		if e == "API_KEY=secret" {
			found = true
		}
	}
	if !found {
		t.Fatalf("vault env not injected: %v", env)
	}
}