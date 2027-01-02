package cirunners

import (
	"context"
	"testing"

	"github.com/hsoni92/obelisk/internal/deployments"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type fakeDocker struct {
	stopped   []string
	ciRunning []deployments.LabeledContainer
}

func (f *fakeDocker) Login(context.Context, deployments.RegistryCredential) error { return nil }
func (f *fakeDocker) Pull(context.Context, string) error                          { return nil }
func (f *fakeDocker) Run(context.Context, string, string, []deployments.PortMapping, []string, []deployments.VolumeMount, map[string]string, string, deployments.ResourceLimits) (string, error) {
	return "cid", nil
}
func (f *fakeDocker) PublishedTCPPort(context.Context, string, int) (int, error) { return 0, nil }
func (f *fakeDocker) RemoveOrphanDeploymentContainers(context.Context, string, string) error {
	return nil
}
func (f *fakeDocker) StopAndRemove(_ context.Context, id string) error {
	f.stopped = append(f.stopped, id)
	return nil
}
func (f *fakeDocker) Logs(context.Context, string, int) (string, error) { return "", nil }
func (f *fakeDocker) ContainerState(context.Context, string) (deployments.ContainerState, error) {
	return deployments.ContainerState{}, nil
}
func (f *fakeDocker) ListManagedContainers(context.Context) ([]deployments.ManagedContainer, error) {
	return nil, nil
}
func (f *fakeDocker) ListLabeledContainers(_ context.Context, key, value string) ([]deployments.LabeledContainer, error) {
	if key == LabelManaged && value == ManagedValue {
		return f.ciRunning, nil
	}
	return nil, nil
}
func (f *fakeDocker) DisableRestartAndStop(context.Context, string) error { return nil }
func (f *fakeDocker) Pause(context.Context, string) error                   { return nil }
func (f *fakeDocker) Unpause(context.Context, string) error                 { return nil }

func TestReconcileTearsDownWhenFeatureDisabled(t *testing.T) {
	dir := t.TempDir()
	cfg := dir + "/obelisk.yaml"
	fake := &fakeDocker{
		ciRunning: []deployments.LabeledContainer{{
			ID:   "deadbeef",
			Name: ContainerName("a"),
			Labels: map[string]string{
				LabelManaged:  ManagedValue,
				LabelRunnerID: "a",
			},
			State: deployments.ContainerState{Status: "running"},
		}},
	}
	mgr := NewManager(cfg, fake, nil)
	spec := obelisk.DefaultSpec("vps")
	spec.Workflows.CIRunners.Enabled = false
	spec.CIRunners = []obelisk.CIRunner{{ID: "a", Provider: obelisk.CIRunnerProviderGitHub, Enabled: true}}
	if err := mgr.Reconcile(context.Background(), spec, CredentialsFile{}); err != nil {
		t.Fatal(err)
	}
	if len(fake.stopped) != 1 || fake.stopped[0] != "deadbeef" {
		t.Fatalf("expected one teardown, got stopped=%v", fake.stopped)
	}
}

func TestConfigHashIncludesExtraEnv(t *testing.T) {
	sec := RunnerSecrets{GitHubURL: "https://github.com/o/r", RegistrationToken: "t"}
	base := obelisk.CIRunner{ID: "x", Provider: obelisk.CIRunnerProviderGitHub, Labels: []string{"a"}}
	h1, _ := configHash(base, sec)
	base.ExtraEnv = []obelisk.CIRunnerEnvVar{{Key: "FOO", Value: "bar"}}
	h2, _ := configHash(base, sec)
	if h1 == h2 {
		t.Fatal("expected hash to change when extra_env changes")
	}
}

func TestConfigHashIncludesSecrets(t *testing.T) {
	runner := obelisk.CIRunner{ID: "x", Provider: obelisk.CIRunnerProviderBuildkite}
	h1, _ := configHash(runner, RunnerSecrets{BuildkiteToken: "a"})
	h2, _ := configHash(runner, RunnerSecrets{BuildkiteToken: "b"})
	if h1 == h2 {
		t.Fatal("expected hash to change when secrets change")
	}
}