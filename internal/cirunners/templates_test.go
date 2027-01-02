package cirunners

import (
	"slices"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestRunnerImageBuildkite(t *testing.T) {
	got := RunnerImage(obelisk.CIRunnerProviderBuildkite)
	if got != imageBuildkiteAgent {
		t.Fatalf("RunnerImage(buildkite) = %q, want pinned %q", got, imageBuildkiteAgent)
	}
}

func TestDefaultBuildkiteTags(t *testing.T) {
	got := DefaultBuildkiteTags()
	want := []string{"obelisk", "queue=default", "docker=true", HostArchLabel()}
	if !slices.Equal(got, want) {
		t.Fatalf("DefaultBuildkiteTags() = %v, want %v", got, want)
	}
}