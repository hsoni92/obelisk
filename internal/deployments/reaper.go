package deployments

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"
)

const (
	// LabelDeploymentID marks every container Obelisk starts for a deployment.
	LabelDeploymentID = "obelisk.deployment.id"

	// MaxRestartAttempts caps how often Docker restarts a crashing container.
	// Beyond it the container stays down instead of looping forever.
	MaxRestartAttempts = 5

	// ProductionRestartPolicy restarts a failing container at most
	// MaxRestartAttempts times in a row. Docker resets the count once the
	// container has been up for 10 seconds, so a healthy service that crashes
	// rarely is unaffected.
	ProductionRestartPolicy = "on-failure:5"

	// StageRestartPolicy is for throwaway health-check containers: a crash is
	// the answer, never something to retry.
	StageRestartPolicy = "no"

	// StageMaxAge is how long a staging container may exist. A rollout needs
	// well under a minute from start to cleanup, so anything older leaked.
	StageMaxAge = 5 * time.Minute

	// DefaultReapInterval is how often the reaper scans containers.
	DefaultReapInterval = time.Minute

	reapActionTimeout = 30 * time.Second
)

// ManagedContainer is a container carrying the obelisk.deployment.id label.
type ManagedContainer struct {
	ID           string
	Name         string
	DeploymentID string
	CreatedAt    time.Time
	State        ContainerState
}

// IsStage reports whether this is a health-check staging container.
func (c ManagedContainer) IsStage() bool {
	return strings.HasSuffix(c.Name, "-stage")
}

// CrashLooping reports a container that keeps failing and has used up its
// restart budget (or is still being restarted past it, e.g. under a legacy
// "unless-stopped" policy).
func (c ManagedContainer) CrashLooping() bool {
	return c.State.RestartCount >= MaxRestartAttempts && c.State.HasCrashed()
}

func (m *Manager) logf(format string, args ...any) {
	if m.Logf != nil {
		m.Logf(format, args...)
		return
	}
	log.Printf(format, args...)
}

// StartReaper scans managed containers every interval until ctx is cancelled.
func (m *Manager) StartReaper(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = DefaultReapInterval
	}
	m.Reap(ctx)
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.Reap(ctx)
		}
	}
}

// Reap enforces the safety limits that keep a bad deployment from running
// forever:
//   - staging containers older than StageMaxAge are removed;
//   - containers that crashed MaxRestartAttempts times are stopped with their
//     restart policy cleared and kept for inspection; a tracked deployment is
//     marked failed with the reason.
//
// Healthy containers, including ones with no known deployment, are left alone.
func (m *Manager) Reap(ctx context.Context) {
	if m.Docker == nil {
		return
	}
	list, err := m.Docker.ListManagedContainers(ctx)
	if err != nil {
		if !m.reapUnavailableLogged {
			m.reapUnavailableLogged = true
			m.logf("deployments reaper: docker unavailable: %v", err)
		}
		return
	}
	m.reapUnavailableLogged = false

	now := time.Now()
	for _, c := range list {
		switch {
		case c.IsStage():
			age := now.Sub(c.CreatedAt)
			if c.CreatedAt.IsZero() || age < StageMaxAge {
				continue
			}
			m.reapAction(ctx, func(ac context.Context) error { return m.Docker.StopAndRemove(ac, c.ID) },
				"removed leaked staging container %s (deployment %s, age %s)", c.Name, c.DeploymentID, age.Round(time.Second))
		case c.CrashLooping():
			reason := fmt.Sprintf("crash loop: stopped after %d restarts (%s); check container logs, then redeploy",
				c.State.RestartCount, c.State.summary())
			ok := m.reapAction(ctx, func(ac context.Context) error { return m.Docker.DisableRestartAndStop(ac, c.ID) },
				"stopped crash-looping container %s (deployment %s, %d restarts)", c.Name, c.DeploymentID, c.State.RestartCount)
			if ok {
				m.markCrashLooped(c, reason)
			}
		}
	}
}

// reapAction runs fn on a context detached from the scan so a cancelled
// caller cannot leave a half-applied change.
func (m *Manager) reapAction(ctx context.Context, fn func(context.Context) error, okFormat string, args ...any) bool {
	ac, cancel := context.WithTimeout(context.WithoutCancel(ctx), reapActionTimeout)
	defer cancel()
	if err := fn(ac); err != nil {
		m.logf("deployments reaper: %v", err)
		return false
	}
	m.logf("deployments reaper: "+okFormat, args...)
	return true
}

func (m *Manager) markCrashLooped(c ManagedContainer, reason string) {
	if m.Store == nil || c.DeploymentID == "" {
		return
	}
	d, err := m.Store.GetDeployment(c.DeploymentID)
	if err != nil || d.ContainerID == "" || !(strings.HasPrefix(c.ID, d.ContainerID) || strings.HasPrefix(d.ContainerID, c.ID)) {
		return
	}
	d.Status = StatusFailed
	d.LastError = reason
	_, _ = m.Store.UpdateDeployment(d)
}

// ListUnmanaged returns containers carrying an obelisk.deployment.id label for
// a deployment that no longer exists in the store. They are invisible in the
// deployments list, so the UI surfaces them for the operator to remove.
func (m *Manager) ListUnmanaged(ctx context.Context) ([]ManagedContainer, error) {
	list, err := m.Docker.ListManagedContainers(ctx)
	if err != nil {
		return nil, err
	}
	var out []ManagedContainer
	for _, c := range list {
		if _, err := m.Store.GetDeployment(c.DeploymentID); err != nil {
			out = append(out, c)
		}
	}
	return out, nil
}

// RemoveUnmanaged removes one unmanaged container. It refuses containers that
// still belong to a tracked deployment, which must be deleted through it.
func (m *Manager) RemoveUnmanaged(ctx context.Context, containerID string) error {
	list, err := m.ListUnmanaged(ctx)
	if err != nil {
		return err
	}
	for _, c := range list {
		if c.ID == containerID || (len(containerID) >= 12 && strings.HasPrefix(c.ID, containerID)) {
			return m.Docker.StopAndRemove(ctx, c.ID)
		}
	}
	return ErrNotFound
}
