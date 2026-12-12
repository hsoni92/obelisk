package deployments

import (
	"context"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReapStopsCrashLoopAndRemovesLeakedStage(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	dep, _ := store.CreateDeployment(Deployment{Name: "api", Image: "x/api", Status: StatusRunning, ContainerID: "abc123"})

	docker := &mockDockerRunner{managed: []ManagedContainer{
		{ID: "abc123full", Name: "obelisk-dep-" + dep.ID + "-1", DeploymentID: dep.ID,
			State: ContainerState{Status: "restarting", Restarting: true, ExitCode: 1, RestartCount: MaxRestartAttempts}},
		{ID: "healthy1", Name: "obelisk-dep-other-1", DeploymentID: "other",
			State: ContainerState{Status: "running", RestartCount: 40}},
		{ID: "fresh-stage", Name: "obelisk-dep-x-2-stage", DeploymentID: "x", CreatedAt: time.Now(),
			State: ContainerState{Status: "running"}},
		{ID: "old-stage", Name: "obelisk-dep-x-1-stage", DeploymentID: "x", CreatedAt: time.Now().Add(-StageMaxAge - time.Minute),
			State: ContainerState{Status: "restarting", Restarting: true, ExitCode: 1}},
	}}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)
	mgr.Logf = func(string, ...any) {}

	mgr.Reap(context.Background())

	if len(docker.disabled) != 1 || docker.disabled[0] != "abc123full" {
		t.Fatalf("disabled = %v, want only the crash-looping container", docker.disabled)
	}
	if len(docker.stopped) != 1 || docker.stopped[0] != "old-stage" {
		t.Fatalf("removed = %v, want only the stale stage container", docker.stopped)
	}
	got, _ := store.GetDeployment(dep.ID)
	if got.Status != StatusFailed || !strings.Contains(got.LastError, "crash loop") {
		t.Fatalf("deployment not marked failed: %+v", got)
	}
}

func TestReapBelowRestartLimitLeavesContainerAlone(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	docker := &mockDockerRunner{managed: []ManagedContainer{
		{ID: "c1", Name: "obelisk-dep-a-1", DeploymentID: "a",
			State: ContainerState{Status: "restarting", Restarting: true, ExitCode: 1, RestartCount: MaxRestartAttempts - 1}},
	}}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)
	mgr.Logf = func(string, ...any) {}
	mgr.Reap(context.Background())
	if len(docker.disabled)+len(docker.stopped) != 0 {
		t.Fatalf("unexpected action: disabled=%v removed=%v", docker.disabled, docker.stopped)
	}
}

func TestRolloutRestartPolicies(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	docker := &mockDockerRunner{}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)
	mgr.Health = func(context.Context, int, string) error { return nil }
	dep, _ := store.CreateDeployment(Deployment{
		Name: "w", Image: "x/w", Tag: "latest", Status: StatusRunning,
		Ports: []PortMapping{{HostPort: 18080, ContainerPort: 18080}},
	})
	ln := listenLoopback(t, 18080)
	defer ln.Close()
	if _, err := mgr.UpdateToDigest(context.Background(), dep.ID, "sha256:n", "manual"); err != nil {
		t.Fatal(err)
	}
	if len(docker.restarts) != 2 || docker.restarts[0] != StageRestartPolicy || docker.restarts[1] != ProductionRestartPolicy {
		t.Fatalf("restart policies = %v", docker.restarts)
	}
}

func listenLoopback(t *testing.T, port int) net.Listener {
	t.Helper()
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Skipf("port %d in use: %v", port, err)
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	return ln
}

func TestListAndRemoveUnmanaged(t *testing.T) {
	store, _ := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	dep, _ := store.CreateDeployment(Deployment{Name: "api", Image: "x/api"})
	docker := &mockDockerRunner{managed: []ManagedContainer{
		{ID: "tracked-container-id", Name: "obelisk-dep-" + dep.ID + "-1", DeploymentID: dep.ID},
		{ID: "orphan-container-id", Name: "obelisk-dep-gone-1-stage", DeploymentID: "gone"},
	}}
	mgr := NewManager(store, NewRegistryClient(), docker, nil)

	got, err := mgr.ListUnmanaged(context.Background())
	if err != nil || len(got) != 1 || got[0].ID != "orphan-container-id" {
		t.Fatalf("ListUnmanaged = %+v, %v", got, err)
	}
	if err := mgr.RemoveUnmanaged(context.Background(), "tracked-container-id"); err != ErrNotFound {
		t.Fatalf("tracked container must not be removable here, got %v", err)
	}
	if err := mgr.RemoveUnmanaged(context.Background(), "orphan-container-id"); err != nil {
		t.Fatal(err)
	}
	if len(docker.stopped) != 1 || docker.stopped[0] != "orphan-container-id" {
		t.Fatalf("stopped = %v", docker.stopped)
	}
}
