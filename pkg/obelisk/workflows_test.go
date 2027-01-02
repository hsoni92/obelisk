package obelisk

import "testing"

func TestValidateCIRunner(t *testing.T) {
	tests := []struct {
		name    string
		r       CIRunner
		wantErr bool
	}{
		{"ok github", CIRunner{ID: "gha", Provider: CIRunnerProviderGitHub, Enabled: true}, false},
		{"bad id", CIRunner{ID: "1bad", Provider: CIRunnerProviderGitHub}, true},
		{"bad provider", CIRunner{ID: "x", Provider: "jenkins"}, true},
		{"gitlab url default ok", CIRunner{ID: "gl", Provider: CIRunnerProviderGitLab}, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			NormalizeCIRunner(&tc.r)
			err := ValidateCIRunner(tc.r)
			if (err != nil) != tc.wantErr {
				t.Fatalf("ValidateCIRunner() err=%v wantErr=%v", err, tc.wantErr)
			}
		})
	}
}

func TestValidateCIRunnersDuplicate(t *testing.T) {
	spec := Spec{CIRunners: []CIRunner{
		{ID: "a", Provider: CIRunnerProviderGitHub},
		{ID: "a", Provider: CIRunnerProviderBuildkite},
	}}
	for i := range spec.CIRunners {
		NormalizeCIRunner(&spec.CIRunners[i])
	}
	if err := ValidateCIRunners(spec); err == nil {
		t.Fatal("expected duplicate error")
	}
}