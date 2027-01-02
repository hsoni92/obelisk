package cirunners

import (
	"slices"
	"testing"
)

func TestDefaultBuildkiteTags(t *testing.T) {
	got := DefaultBuildkiteTags()
	want := []string{"obelisk", "queue=default", "docker=true", HostArchLabel()}
	if !slices.Equal(got, want) {
		t.Fatalf("DefaultBuildkiteTags() = %v, want %v", got, want)
	}
}