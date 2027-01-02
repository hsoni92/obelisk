package cirunners

import (
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestParseGitHubTarget(t *testing.T) {
	org, err := ParseGitHubTarget("https://github.com/myorg")
	if err != nil || org.Scope != obelisk.CIRunnerGitHubScopeOrg || org.Owner != "myorg" {
		t.Fatalf("org parse: %+v err=%v", org, err)
	}
	repo, err := ParseGitHubTarget("https://github.com/o/r")
	if err != nil || repo.Scope != obelisk.CIRunnerGitHubScopeRepo || repo.Owner != "o" || repo.Repo != "r" {
		t.Fatalf("repo parse: %+v err=%v", repo, err)
	}
}

func TestEffectiveGitHubScopeOverride(t *testing.T) {
	runner := obelisk.CIRunner{GitHubScope: obelisk.CIRunnerGitHubScopeOrg}
	tgt, err := EffectiveGitHubScope(runner, "https://github.com/myorg/myrepo")
	if err != nil {
		t.Fatal(err)
	}
	if tgt.Scope != obelisk.CIRunnerGitHubScopeOrg || tgt.Repo != "" {
		t.Fatalf("got %+v", tgt)
	}
}