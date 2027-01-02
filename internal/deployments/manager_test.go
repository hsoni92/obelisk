package deployments

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

type mockDockerRunner struct {
	pulled   []string
	ran      []string
	restarts []string
	stopped  []string
	disabled []string
	managed  []ManagedContainer
	nextID   int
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

func (m *mockDockerRunner) Run(_ context.Context, name, _ string, _ []PortMapping, _ []string, _ []VolumeMount, _ map[string]string, restart string, _ ResourceLimits) (string, error) {
	m.nextID++
	m.ran = append(m.ran, name)
	m.restarts = append(m.restarts, restart)
	return name + "-cid", nil
}

func (m *mockDockerRunner) ListManagedContainers(_ context.Context) ([]ManagedContainer, error) {
	return m.managed, nil
}

func (m *mockDockerRunner) ListLabeledContainers(_ context.Context, _, _ string) ([]LabeledContainer, error) {
	return nil, nil
}

func (m *mockDockerRunner) DisableRestartAndStop(_ context.Context, id string) error {
	m.disabled = append(m.disabled, id)
	return nil
}

func (m *mockDockerRunner) Pause(_ context.Context, _ string) error {
	return nil
}

func (m *mockDockerRunner) Unpause(_ context.Context, _ string) error {
	return nil
}

func (m *mockDockerRunner) StopAndRemove(_ context.Context, id string) error {
	m.stopped = append(m.stopped, id)
	return nil
}

func (m *mockDockerRunner) Logs(_ context.Context, _ string, _ int) (string, error) {
	return "ok", nil
}

func (m *mockDockerRunner) ContainerState(_ context.Context, _ string) (ContainerState, error) {
	return ContainerState{Status: "running"}, nil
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

func TestCheckDeploymentReturnsRolloutDigestWithoutDockerRun(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			_, _ = w.Write([]byte(`{"token":"tok"}`))
		case "/v2/org/app/manifests/latest":
			if r.Method != http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Docker-Content-Digest", "sha256:newdigest")
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	reg, _ := store.CreateRegistry(RegistryCredential{
		Name:     "ghcr",
		Provider: ProviderGHCR,
		Username: "u",
		Token:    "t",
	})
	dep, _ := store.CreateDeployment(Deployment{
		Name:                 "speech",
		Image:                "ghcr.io/org/app",
		Tag:                  "latest",
		RegistryCredentialID: reg.ID,
		UpdatePolicy:         PolicyAutoDigest,
		CurrentDigest:        "sha256:old",
		Status:               StatusRunning,
	})
	client := NewRegistryClient()
	client.ghcr = srv.URL
	docker := &mockDockerRunner{}
	mgr := NewManager(store, client, docker, nil)

	_, digest, err := mgr.CheckDeployment(context.Background(), dep.ID)
	if err != nil {
		t.Fatalf("CheckDeployment: %v", err)
	}
	if digest != "sha256:newdigest" {
		t.Fatalf("rollout digest = %q", digest)
	}
	if len(docker.ran) != 0 {
		t.Fatalf("expected no docker run during check, got %v", docker.ran)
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

func TestInspectImagePORTEnvFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			_, _ = w.Write([]byte(`{"token":"tok"}`))
		case "/v2/org/app/manifests/latest":
			w.Header().Set("Docker-Content-Digest", "sha256:d")
			_, _ = w.Write([]byte(`{"config":{"digest":"sha256:cfg"}}`))
		case "/v2/org/app/blobs/sha256:cfg":
			_, _ = w.Write([]byte(`{"config":{"Env":["PORT=3000"]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewRegistryClient()
	client.ghcr = srv.URL

	cred := RegistryCredential{Provider: ProviderGHCR, Username: "u", Token: "t"}
	info, err := client.InspectImage(context.Background(), cred, "ghcr.io/org/app", "latest")
	if err != nil {
		t.Fatal(err)
	}
	if len(info.ExposedPorts) != 1 || info.ExposedPorts[0] != 3000 {
		t.Fatalf("ExposedPorts = %v", info.ExposedPorts)
	}
}

type crashingDockerRunner struct {
	mockDockerRunner
	logs string
}

func (m *crashingDockerRunner) ContainerState(_ context.Context, _ string) (ContainerState, error) {
	return ContainerState{Status: "restarting", Restarting: true, RestartCount: 3, ExitCode: 1}, nil
}

func (m *crashingDockerRunner) Logs(_ context.Context, _ string, _ int) (string, error) {
	if m.logs != "" {
		return m.logs, nil
	}
	return "Error: DATABASE_URL or OBELISK_DISCOVERY_URL + OBELISK_SECRET are required for the backend.", nil
}

func TestStagedCrashSurfacesContainerLogs(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	docker := &crashingDockerRunner{}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)

	dep, _ := store.CreateDeployment(Deployment{
		Name:   "api",
		Image:  "ghcr.io/org/api",
		Tag:    "latest",
		Status: StatusRunning,
		Ports:  []PortMapping{{HostPort: 8080, ContainerPort: 8080}},
	})

	_, err := mgr.UpdateToDigest(context.Background(), dep.ID, "sha256:new", "manual")
	if err == nil {
		t.Fatal("expected staged health failure")
	}
	if !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Fatalf("expected DATABASE_URL in error, got: %s", err.Error())
	}
	events := store.ListRolloutEvents(dep.ID)
	if len(events) == 0 || !strings.Contains(events[0].Error, "DATABASE_URL") {
		t.Fatalf("expected rollout event with logs, got: %+v", events)
	}
}

type statefulStageDocker struct {
	mockDockerRunner
	stateChecks int
}

func (s *statefulStageDocker) ContainerState(_ context.Context, _ string) (ContainerState, error) {
	s.stateChecks++
	if s.stateChecks == 1 {
		return ContainerState{Status: "restarting", Restarting: true, ExitCode: 1}, nil
	}
	return ContainerState{Status: "running"}, nil
}

func TestHealthCheckFailTriggersAutoRollback(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	docker := &statefulStageDocker{}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)

	dep, _ := store.CreateDeployment(Deployment{
		Name:            "web",
		Image:           "ghcr.io/org/web",
		Tag:             "latest",
		CurrentDigest:   "sha256:old",
		ContainerID:     "old-cid",
		Status:          StatusRunning,
		Ports:           []PortMapping{{HostPort: 8080, ContainerPort: 8080}},
		HealthCheckPath: "/healthz",
	})

	// Health probes use mock PublishedTCPPort (container port 8080 on localhost).
	ln, err := net.Listen("tcp", "127.0.0.1:8080")
	if err != nil {
		t.Skipf("port 8080 in use: %v", err)
	}
	defer ln.Close()
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	updated, err := mgr.UpdateToDigest(context.Background(), dep.ID, "sha256:new", "auto")
	if err != nil {
		t.Fatalf("expected auto-rollback to succeed, got %v", err)
	}
	if updated.Status != StatusRolledBack || updated.CurrentDigest != "sha256:old" {
		t.Fatalf("unexpected state after rollback: %+v", updated)
	}
}

func TestResolveEnv(t *testing.T) {
	secretCalls := 0
	mgr := &Manager{
		Secrets: func(_ context.Context, ref string) (string, error) {
			secretCalls++
			if ref == "vault://empty" {
				return "", nil
			}
			if ref == "vault://token" {
				return "s3cr3t", nil
			}
			return "", fmt.Errorf("unexpected secret ref: %s", ref)
		},
	}

	got, err := mgr.resolveEnv(context.Background(), []EnvVar{
		{Key: "", SecretRef: "vault://should-not-be-called"},
		{Key: "PORT", Value: ""},
		{Key: "HOST", Value: "0.0.0.0"},
		{Key: "EMPTY_SECRET", SecretRef: "vault://empty"},
		{Key: "API_TOKEN", SecretRef: "vault://token"},
	})
	if err != nil {
		t.Fatalf("resolveEnv failed: %v", err)
	}
	if secretCalls != 2 {
		t.Fatalf("expected 2 secret lookups (empty key skipped before lookup), got %d", secretCalls)
	}
	want := []string{
		"HOST=0.0.0.0",
		"EMPTY_SECRET=",
		"API_TOKEN=s3cr3t",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got[%d]=%q, want %q", i, got[i], want[i])
		}
	}
}

type unmappedPortCrashingDocker struct {
	mockDockerRunner
}

func (m *unmappedPortCrashingDocker) PublishedTCPPort(_ context.Context, _ string, containerPort int) (int, error) {
	return 0, fmt.Errorf("docker port staged-1: exit status 1 (no public port '%d/tcp' published for staged-1)", containerPort)
}

func (m *unmappedPortCrashingDocker) ContainerState(_ context.Context, _ string) (ContainerState, error) {
	return ContainerState{Status: "exited", ExitCode: 101}, nil
}

func (m *unmappedPortCrashingDocker) Logs(_ context.Context, _ string, _ int) (string, error) {
	return "thread 'main' panicked at src/main.rs:287:29:\nfailed to initialize OCR engine from : missing ONNX model file: det.onnx\n", nil
}

func TestPublishedPortFailureSurfacesContainerLogs(t *testing.T) {
	store, err := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	dep, err := store.CreateDeployment(Deployment{
		Name:  "ocr-service",
		Image: "hsoni92/personal-use",
		Tag:   "ocr-service",
		Ports: []PortMapping{{HostPort: 28890, ContainerPort: 8080}},
	})
	if err != nil {
		t.Fatalf("CreateDeployment: %v", err)
	}

	mgr := &Manager{
		Store:  store,
		Docker: &unmappedPortCrashingDocker{},
	}

	_, err = mgr.UpdateToDigest(context.Background(), dep.ID, "", "manual")
	if err == nil {
		t.Fatalf("expected rollout to fail when PublishedTCPPort fails")
	}
	msg := err.Error()
	for _, want := range []string{
		"no public port '8080/tcp' published",
		"container state: exited (exit code 101)",
		"panicked at src/main.rs:287:29",
	} {
		if !strings.Contains(msg, want) {
			t.Fatalf("error missing %q:\n%s", want, msg)
		}
	}
}
