package deployments

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

type spyHibernateDocker struct {
	mockDockerRunner
	paused   []string
	unpaused []string
}

func (s *spyHibernateDocker) Pause(_ context.Context, id string) error {
	s.paused = append(s.paused, id)
	return nil
}

func (s *spyHibernateDocker) Unpause(_ context.Context, id string) error {
	s.unpaused = append(s.unpaused, id)
	return nil
}

func TestHibernateWakeAndIdleSweep(t *testing.T) {
	store, err := NewStore(filepath.Join(t.TempDir(), "deployments.json"))
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	docker := &spyHibernateDocker{}
	mgr := NewManager(store, nil, docker, nil)

	oldTime := time.Now().UTC().Add(-10 * time.Minute)
	dep, err := store.CreateDeployment(Deployment{
		Name:                 "api-one",
		Image:                "example/api",
		ContainerID:          "cid-123",
		Status:               StatusRunning,
		HibernateEnabled:     true,
		HibernateIdleSeconds: 60,
		LastActivityAt:       &oldTime,
	})
	if err != nil {
		t.Fatalf("CreateDeployment: %v", err)
	}

	// Idle sweep should hibernate api-one.
	mgr.SweepIdleDeployments(context.Background())
	got, _ := store.GetDeployment(dep.ID)
	if got.Status != StatusHibernated {
		t.Fatalf("expected status %q, got %q", StatusHibernated, got.Status)
	}
	if len(docker.paused) != 1 || docker.paused[0] != "cid-123" {
		t.Fatalf("expected Pause(cid-123), got %v", docker.paused)
	}

	// Incoming request should wake it automatically and block re-hibernate while in flight.
	done, err := mgr.BeginRequest(context.Background(), dep.ID)
	if err != nil {
		t.Fatalf("BeginRequest: %v", err)
	}
	got, _ = store.GetDeployment(dep.ID)
	if got.Status != StatusRunning {
		t.Fatalf("expected status %q after wake, got %q", StatusRunning, got.Status)
	}
	if len(docker.unpaused) != 1 || docker.unpaused[0] != "cid-123" {
		t.Fatalf("expected Unpause(cid-123), got %v", docker.unpaused)
	}

	// Cannot hibernate while request is in flight.
	if _, err := mgr.HibernateDeployment(context.Background(), dep.ID); !errors.Is(err, ErrDeploymentBusy) {
		t.Fatalf("expected ErrDeploymentBusy, got %v", err)
	}
	done()

	// After request completes, explicit hibernate should succeed.
	if _, err := mgr.HibernateDeployment(context.Background(), dep.ID); err != nil {
		t.Fatalf("HibernateDeployment after done: %v", err)
	}
	got, _ = store.GetDeployment(dep.ID)
	if got.Status != StatusHibernated {
		t.Fatalf("expected status %q, got %q", StatusHibernated, got.Status)
	}
}
