package deployments

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultHibernateIdleSeconds is the default idle cutoff when auto-hibernate is enabled.
	DefaultHibernateIdleSeconds = 300

	// DefaultHibernateSweepInterval is how often idle deployments are checked for hibernation.
	DefaultHibernateSweepInterval = 10 * time.Second
)

// ErrDeploymentBusy is returned when attempting to hibernate a deployment with active requests.
var ErrDeploymentBusy = errors.New("deployment has active in-flight requests")

// Pause freezes the container via Docker (Linux cgroup v2 freezer) and makes a best-effort
// attempt to reclaim cold memory pages via cgroup v2 memory.reclaim.
func (r *CLIDockerRunner) Pause(ctx context.Context, containerIDOrName string) error {
	if containerIDOrName == "" {
		return nil
	}
	cmd := exec.CommandContext(ctx, dockerBinary(), "pause", containerIDOrName)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if strings.Contains(strings.ToLower(msg), "already paused") {
			return nil
		}
		return fmt.Errorf("docker pause %s: %w (%s)", containerIDOrName, err, msg)
	}
	// Best-effort memory reclaim: push cold pages to swap/zram if cgroup v2 supports it.
	reclaimContainerMemory(ctx, containerIDOrName)
	return nil
}

// Unpause thaws a frozen container via Docker (Linux cgroup v2 freezer).
func (r *CLIDockerRunner) Unpause(ctx context.Context, containerIDOrName string) error {
	if containerIDOrName == "" {
		return nil
	}
	cmd := exec.CommandContext(ctx, dockerBinary(), "unpause", containerIDOrName)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if strings.Contains(strings.ToLower(msg), "not paused") {
			return nil
		}
		return fmt.Errorf("docker unpause %s: %w (%s)", containerIDOrName, err, msg)
	}
	return nil
}

// reclaimContainerMemory writes to cgroup v2 memory.reclaim if present and writable.
func reclaimContainerMemory(ctx context.Context, containerIDOrName string) {
	idOut, err := exec.CommandContext(ctx, dockerBinary(), "inspect", "-f", "{{.Id}}", containerIDOrName).Output()
	if err != nil {
		return
	}
	fullID := strings.TrimSpace(string(idOut))
	if fullID == "" {
		return
	}
	candidates := []string{
		filepath.Join("/sys/fs/cgroup/system.slice", "docker-"+fullID+".scope", "memory.reclaim"),
		filepath.Join("/sys/fs/cgroup/docker", fullID, "memory.reclaim"),
	}
	for _, p := range candidates {
		if _, err := os.Stat(p); err == nil {
			_ = os.WriteFile(p, []byte("max"), 0o200)
			return
		}
	}
}

func (m *Manager) ensureActivityMapsLocked() {
	if m.inFlight == nil {
		m.inFlight = make(map[string]int)
	}
	if m.lastActivity == nil {
		m.lastActivity = make(map[string]time.Time)
	}
}

func (m *Manager) lockHibernate(id string) func() {
	m.hibernateMapMu.Lock()
	if m.hibernateMu == nil {
		m.hibernateMu = make(map[string]*sync.Mutex)
	}
	mu, ok := m.hibernateMu[id]
	if !ok {
		mu = &sync.Mutex{}
		m.hibernateMu[id] = mu
	}
	m.hibernateMapMu.Unlock()
	mu.Lock()
	return mu.Unlock
}

func (m *Manager) recordActivity(id string, now time.Time) {
	m.activityMu.Lock()
	m.ensureActivityMapsLocked()
	m.lastActivity[id] = now
	m.activityMu.Unlock()
}

func (m *Manager) inFlightCount(id string) int {
	m.activityMu.Lock()
	defer m.activityMu.Unlock()
	if m.inFlight == nil {
		return 0
	}
	return m.inFlight[id]
}

func (m *Manager) lastActivityTime(d Deployment) time.Time {
	m.activityMu.Lock()
	t, ok := m.lastActivity[d.ID]
	m.activityMu.Unlock()
	if ok && !t.IsZero() {
		return t
	}
	if d.LastActivityAt != nil && !d.LastActivityAt.IsZero() {
		return *d.LastActivityAt
	}
	if d.LastUpdatedAt != nil && !d.LastUpdatedAt.IsZero() {
		return *d.LastUpdatedAt
	}
	return d.CreatedAt
}

// BeginRequest tracks an incoming HTTP request to a deployment and automatically
// wakes it if it is currently hibernated. Call the returned func when the request ends.
func (m *Manager) BeginRequest(ctx context.Context, id string) (func(), error) {
	now := time.Now().UTC()
	m.activityMu.Lock()
	m.ensureActivityMapsLocked()
	m.inFlight[id]++
	m.lastActivity[id] = now
	m.activityMu.Unlock()

	done := func() {
		end := time.Now().UTC()
		m.activityMu.Lock()
		m.ensureActivityMapsLocked()
		if m.inFlight[id] > 0 {
			m.inFlight[id]--
		}
		m.lastActivity[id] = end
		m.activityMu.Unlock()
	}

	d, err := m.Store.GetDeployment(id)
	if err != nil {
		done()
		return nil, err
	}
	if d.Status == StatusHibernated {
		if _, err := m.WakeDeployment(ctx, id); err != nil {
			done()
			return nil, err
		}
	}
	return done, nil
}

// HibernateDeployment freezes a running deployment container via cgroup v2 freezer.
func (m *Manager) HibernateDeployment(ctx context.Context, id string) (Deployment, error) {
	unlock := m.lockHibernate(id)
	defer unlock()

	if m.inFlightCount(id) > 0 {
		return Deployment{}, ErrDeploymentBusy
	}
	d, err := m.Store.GetDeployment(id)
	if err != nil {
		return Deployment{}, err
	}
	if d.ContainerID == "" {
		return d, fmt.Errorf("deployment has no running container")
	}
	if d.Status == StatusHibernated {
		return d, nil
	}
	if d.Status != StatusRunning {
		return d, fmt.Errorf("cannot hibernate deployment in status %q", d.Status)
	}
	if err := m.Docker.Pause(ctx, d.ContainerID); err != nil {
		return d, err
	}
	d.Status = StatusHibernated
	return m.Store.UpdateDeployment(d)
}

// WakeDeployment thaws a hibernated deployment container.
func (m *Manager) WakeDeployment(ctx context.Context, id string) (Deployment, error) {
	unlock := m.lockHibernate(id)
	defer unlock()

	d, err := m.Store.GetDeployment(id)
	if err != nil {
		return Deployment{}, err
	}
	if d.ContainerID == "" {
		return d, fmt.Errorf("deployment has no container to wake")
	}
	if d.Status != StatusHibernated {
		return d, nil
	}
	if err := m.Docker.Unpause(ctx, d.ContainerID); err != nil {
		return d, err
	}
	now := time.Now().UTC()
	d.Status = StatusRunning
	d.LastActivityAt = &now
	m.recordActivity(id, now)
	return m.Store.UpdateDeployment(d)
}

// SweepIdleDeployments freezes any running deployments with auto-hibernate enabled
// that have exceeded their idle cutoff with zero in-flight requests.
func (m *Manager) SweepIdleDeployments(ctx context.Context) {
	if m.Store == nil || m.Docker == nil {
		return
	}
	now := time.Now().UTC()
	for _, d := range m.Store.ListDeployments() {
		if !d.HibernateEnabled || d.Status != StatusRunning || d.ContainerID == "" {
			continue
		}
		if m.inFlightCount(d.ID) > 0 {
			continue
		}
		idleSec := d.HibernateIdleSeconds
		if idleSec <= 0 {
			idleSec = DefaultHibernateIdleSeconds
		}
		last := m.lastActivityTime(d)
		if now.Sub(last) < time.Duration(idleSec)*time.Second {
			continue
		}
		hctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		_, err := m.HibernateDeployment(hctx, d.ID)
		cancel()
		if err != nil && !errors.Is(err, ErrDeploymentBusy) {
			m.logf("auto-hibernate: failed to hibernate %s (%s): %v", d.Name, d.ID, err)
		} else if err == nil {
			m.logf("auto-hibernate: hibernated %s (%s) after %ds idle", d.Name, d.ID, idleSec)
		}
	}
}

// StartHibernateLoop periodically sweeps idle deployments until ctx is cancelled.
func (m *Manager) StartHibernateLoop(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = DefaultHibernateSweepInterval
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.SweepIdleDeployments(ctx)
		}
	}
}
