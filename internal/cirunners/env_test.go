package cirunners

import (
	"context"
	"strings"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestBuildEnvBuildkiteTags(t *testing.T) {
	runner := obelisk.CIRunner{
		ID:            "bk",
		Provider:      obelisk.CIRunnerProviderBuildkite,
		BuildkiteTags: DefaultBuildkiteTags(),
	}
	sec := RunnerSecrets{BuildkiteToken: "tok"}
	env, err := BuildEnv(context.Background(), runner, sec, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	var tags string
	for _, e := range env {
		if strings.HasPrefix(e, "BUILDKITE_AGENT_TAGS=") {
			tags = e
		}
	}
	want := "BUILDKITE_AGENT_TAGS=obelisk,queue=default,docker=true," + HostArchLabel()
	if tags != want {
		t.Fatalf("tags env %q, want %q", tags, want)
	}
}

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