package deployments

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

type mockDockerRunner struct {
	pulled  []string
	ran     []string
	stopped []string
	nextID  int
}

func (m *mockDockerRunner) Login(_ context.Context, _ RegistryCredential) error {
	return nil
}

func (m *mockDockerRunner) PublishedTCPPort(_ context.Context, _ string, containerPort int) (int, error) {
	if containerPort > 0 {
		return containerPort, nil
	}
	return 8080, nil
}

func (m *mockDockerRunner) RemoveOrphanDeploymentContainers(_ context.Context, _, _ string) error {
	return nil
}

func (m *mockDockerRunner) Pull(_ context.Context, imageRef string) error {
	m.pulled = append(m.pulled, imageRef)
	return nil
}

func (m *mockDockerRunner) Run(_ context.Context, name, _ string, _ []PortMapping, _ []string, _ []VolumeMount, _ map[string]string) (string, error) {
	m.nextID++
	m.ran = append(m.ran, name)
	return name + "-cid", nil
}

func (m *mockDockerRunner) StopAndRemove(_ context.Context, id string) error {
	m.stopped = append(m.stopped, id)
	return nil
}

func (m *mockDockerRunner) Logs(_ context.Context, _ string, _ int) (string, error) {
	return "ok", nil
}

func TestStoreRedactionAndRolloutCap(t *testing.T) {
	store, err := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}

	reg, err := store.CreateRegistry(RegistryCredential{
		Name:     "my-ghcr",
		Provider: ProviderGHCR,
		Username: "hsoni92",
		Token:    "ghp_supersecret",
	})
	if err != nil {
		t.Fatalf("CreateRegistry: %v", err)
	}
	if reg.Redacted().Token != "***" {
		t.Fatalf("expected redacted token, got %q", reg.Redacted().Token)
	}

	dep, err := store.CreateDeployment(Deployment{Name: "api", Image: "ghcr.io/hsoni92/api"})
	if err != nil {
		t.Fatalf("CreateDeployment: %v", err)
	}

	for i := 0; i < 7; i++ {
		_, err := store.AddRolloutEvent(RolloutEvent{DeploymentID: dep.ID, ToDigest: "sha256:abc"})
		if err != nil {
			t.Fatalf("AddRolloutEvent: %v", err)
		}
	}
	if got := len(store.ListRolloutEvents(dep.ID)); got != maxRolloutHistoryPerDeployment {
		t.Fatalf("expected %d rollout events, got %d", maxRolloutHistoryPerDeployment, got)
	}
}

func TestRegistryGetManifestDigestAndInspect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"token":"tok123"}`))
		case "/v2/org/app/manifests/latest":
			w.Header().Set("Docker-Content-Digest", "sha256:newdigest")
			_, _ = w.Write([]byte(`{"config":{"digest":"sha256:cfg1"}}`))
		case "/v2/org/app/blobs/sha256:cfg1":
			_, _ = w.Write([]byte(`{"config":{"ExposedPorts":{"8080/tcp":{}},"Env":["PATH=/usr/bin","PORT=8080","DB_URL="]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewRegistryClient()
	client.ghcr = srv.URL

	cred := RegistryCredential{Provider: ProviderGHCR, Username: "u", Token: "t"}
	digest, err := client.GetManifestDigest(context.Background(), cred, "ghcr.io/org/app", "latest")
	if err != nil || digest != "sha256:newdigest" {
		t.Fatalf("GetManifestDigest = %q, %v", digest, err)
	}

	info, err := client.InspectImage(context.Background(), cred, "ghcr.io/org/app", "latest")
	if err != nil {
		t.Fatalf("InspectImage: %v", err)
	}
	if len(info.ExposedPorts) != 1 || info.ExposedPorts[0] != 8080 {
		t.Fatalf("unexpected ExposedPorts: %v", info.ExposedPorts)
	}
	if len(info.EnvKeys) != 2 {
		t.Fatalf("unexpected EnvKeys: %v", info.EnvKeys)
	}
}

func TestHealthCheckFailTriggersAutoRollback(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	docker := &mockDockerRunner{}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)

	dep, _ := store.CreateDeployment(Deployment{
		Name:          "web",
		Image:         "ghcr.io/org/web",
		Tag:           "latest",
		CurrentDigest: "sha256:old",
		ContainerID:   "old-cid",
		Status:        StatusRunning,
		Ports:         []PortMapping{{HostPort: 8080, ContainerPort: 8080}},
	})

	calls := 0
	mgr.Health = func(_ context.Context, _ int, _ string) error {
		calls++
		if calls == 1 {
			return errors.New("unhealthy")
		}
		return nil
	}

	updated, err := mgr.UpdateToDigest(context.Background(), dep.ID, "sha256:new", "auto")
	if err != nil {
		t.Fatalf("expected auto-rollback to succeed, got %v", err)
	}
	if updated.Status != StatusRolledBack || updated.CurrentDigest != "sha256:old" {
		t.Fatalf("unexpected state after rollback: %+v", updated)
	}
}
