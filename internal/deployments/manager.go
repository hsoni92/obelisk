package deployments

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// SecretResolver resolves a SecretRef from Obelisk's secrets store.
type SecretResolver func(ctx context.Context, secretRef string) (string, error)

// HealthChecker probes a newly started container before swapping traffic.
type HealthChecker func(ctx context.Context, hostPort int, healthPath string) error

// Manager coordinates deployment lifecycle, registry polling, health-check & swap, and rollbacks.
type Manager struct {
	Store    *Store
	Registry *RegistryClient
	Docker   DockerRunner
	Secrets  SecretResolver
	Health   HealthChecker

	rolloutMapMu sync.Mutex
	rolloutMu    map[string]*sync.Mutex

	activityMu     sync.Mutex
	inFlight       map[string]int
	lastActivity   map[string]time.Time
	hibernateMapMu sync.Mutex
	hibernateMu    map[string]*sync.Mutex

	// Logf receives reaper messages; defaults to the standard logger.
	Logf func(format string, args ...any)

	reapUnavailableLogged bool
}

// removeStaged removes a staging container even if the rollout's context was
// cancelled (client disconnect, shutdown), which is when they used to leak.
func (m *Manager) removeStaged(ctx context.Context, id string) {
	if id == "" {
		return
	}
	cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), reapActionTimeout)
	defer cancel()
	_ = m.Docker.StopAndRemove(cctx, id)
}

// NewManager creates a Manager with default HTTP/TCP health checking.
func NewManager(store *Store, registry *RegistryClient, docker DockerRunner, secrets SecretResolver) *Manager {
	m := &Manager{
		Store:    store,
		Registry: registry,
		Docker:   docker,
		Secrets:  secrets,
	}
	m.Health = defaultHealthCheck
	return m
}

func probeHost() string {
	if h := os.Getenv("OBELISK_HOST_IP"); h != "" {
		return h
	}
	return "127.0.0.1"
}

func probeHealthOnce(ctx context.Context, hostPort int, healthPath string) error {
	if hostPort <= 0 {
		return nil
	}
	addr := net.JoinHostPort(probeHost(), fmt.Sprintf("%d", hostPort))
	if healthPath != "" {
		path := healthPath
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+path, nil)
		if err != nil {
			return err
		}
		resp, err := (&http.Client{Timeout: 2 * time.Second}).Do(req)
		if err != nil {
			return err
		}
		resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 400 {
			return nil
		}
		return fmt.Errorf("health HTTP %d on %s", resp.StatusCode, addr)
	}
	conn, err := net.DialTimeout("tcp", addr, 2*time.Second)
	if err != nil {
		return err
	}
	conn.Close()
	return nil
}

func defaultHealthCheck(ctx context.Context, hostPort int, healthPath string) error {
	if hostPort <= 0 {
		return nil
	}
	addr := net.JoinHostPort(probeHost(), fmt.Sprintf("%d", hostPort))
	deadline := time.Now().Add(15 * time.Second)

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := probeHealthOnce(ctx, hostPort, healthPath); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
	return fmt.Errorf("health check timed out on %s", addr)
}

// waitForStagedHealth probes a staging container until healthy or until the container crashes / times out.
func (m *Manager) waitForStagedHealth(ctx context.Context, containerID string, hostPort int, healthPath string) error {
	if hostPort <= 0 {
		return nil
	}
	addr := net.JoinHostPort(probeHost(), fmt.Sprintf("%d", hostPort))
	deadline := time.Now().Add(15 * time.Second)

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if m.Docker != nil && containerID != "" {
			if st, err := m.Docker.ContainerState(ctx, containerID); err == nil && st.HasCrashed() {
				return m.formatStagedFailure(ctx, containerID, fmt.Errorf("staging container crashed before passing health check"))
			}
		}
		if err := probeHealthOnce(ctx, hostPort, healthPath); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
	return m.formatStagedFailure(ctx, containerID, fmt.Errorf("health check timed out on %s", addr))
}

// rolloutTimeout bounds docker pull/run for a single deployment rollout.
const rolloutTimeout = 30 * time.Minute

// ScheduleUpdateToDigest starts a rollout without blocking the caller (HTTP handlers, poller ticks).
func (m *Manager) ScheduleUpdateToDigest(id, targetDigest, trigger string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), rolloutTimeout)
		defer cancel()
		_, _ = m.UpdateToDigest(ctx, id, targetDigest, trigger)
	}()
}

// StartPoller runs the background 5-minute registry polling loop until ctx is cancelled.
func (m *Manager) StartPoller(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			for _, d := range m.Store.ListDeployments() {
				if d.Status == StatusStopped {
					continue
				}
				if _, digest, err := m.CheckDeployment(ctx, d.ID); err == nil && digest != "" {
					m.ScheduleUpdateToDigest(d.ID, digest, "auto")
				}
			}
		}
	}
}

// CheckDeployment queries the registry for a newer digest. When policy is not manual and a
// newer digest exists, rolloutDigest is set; the caller must start the rollout with
// ScheduleUpdateToDigest (or UpdateToDigest with a long-lived context), not the HTTP context.
func (m *Manager) CheckDeployment(ctx context.Context, id string) (Deployment, string, error) {
	d, err := m.Store.GetDeployment(id)
	if err != nil {
		return Deployment{}, "", err
	}

	var cred RegistryCredential
	if d.RegistryCredentialID != "" {
		if c, err := m.Store.GetRegistry(d.RegistryCredentialID); err == nil {
			cred = c
		}
	}

	remoteDigest, err := m.Registry.GetManifestDigest(ctx, cred, d.Image, d.Tag)
	now := time.Now().UTC()
	d.LastCheckedAt = &now
	if err != nil {
		d.LastError = err.Error()
		_, _ = m.Store.UpdateDeployment(d)
		return d, "", err
	}
	d.LastError = ""

	if remoteDigest == "" || remoteDigest == d.CurrentDigest {
		_, _ = m.Store.UpdateDeployment(d)
		return d, "", nil
	}

	if d.UpdatePolicy == PolicyManual {
		d.Status = StatusUpdateAvailable
		updated, err := m.Store.UpdateDeployment(d)
		return updated, "", err
	}

	updated, err := m.Store.UpdateDeployment(d)
	if err != nil {
		return d, "", err
	}
	return updated, remoteDigest, nil
}

func (m *Manager) lockDeploymentRollout(id string) func() {
	m.rolloutMapMu.Lock()
	if m.rolloutMu == nil {
		m.rolloutMu = make(map[string]*sync.Mutex)
	}
	mu, ok := m.rolloutMu[id]
	if !ok {
		mu = &sync.Mutex{}
		m.rolloutMu[id] = mu
	}
	m.rolloutMapMu.Unlock()
	mu.Lock()
	return mu.Unlock
}

func ephemeralPortMappings(ports []PortMapping) []PortMapping {
	out := make([]PortMapping, len(ports))
	for i, p := range ports {
		out[i] = p
		out[i].HostPort = 0
	}
	return out
}

// UpdateToDigest performs a zero-downtime health-check & swap update to targetDigest (or latest tag if empty).
func (m *Manager) UpdateToDigest(ctx context.Context, id, targetDigest, trigger string) (Deployment, error) {
	unlock := m.lockDeploymentRollout(id)
	defer unlock()
	return m.updateToDigest(ctx, id, targetDigest, trigger)
}

func (m *Manager) updateToDigest(ctx context.Context, id, targetDigest, trigger string) (Deployment, error) {
	d, err := m.Store.GetDeployment(id)
	if err != nil {
		return Deployment{}, err
	}

	prevDigest := d.CurrentDigest
	prevContainer := d.ContainerID
	d.Status = StatusUpdating
	d.LastError = ""
	_, _ = m.Store.UpdateDeployment(d)

	imageRef := d.Image
	if targetDigest != "" {
		imageRef = d.Image + "@" + targetDigest
	} else if d.Tag != "" {
		imageRef = d.Image + ":" + d.Tag
	}

	var cred RegistryCredential
	if d.RegistryCredentialID != "" {
		if c, err := m.Store.GetRegistry(d.RegistryCredentialID); err == nil {
			cred = c
		}
	}
	if err := m.Docker.Login(ctx, cred); err != nil {
		return m.failRollout(d, prevDigest, targetDigest, trigger, err)
	}

	if err := m.Docker.Pull(ctx, imageRef); err != nil {
		return m.failRollout(d, prevDigest, targetDigest, trigger, err)
	}

	envList, err := m.resolveEnv(ctx, d.EnvVars)
	if err != nil {
		return m.failRollout(d, prevDigest, targetDigest, trigger, err)
	}

	// Abort if the deployment was deleted while pulling the image.
	if fresh, err := m.Store.GetDeployment(id); err != nil {
		return Deployment{}, err
	} else {
		d = fresh
	}

	_ = m.Docker.RemoveOrphanDeploymentContainers(ctx, d.ID, prevContainer)

	labels := map[string]string{
		LabelDeploymentID:         d.ID,
		"obelisk.deployment.name": d.Name,
	}
	if d.ProjectID != "" {
		labels["obelisk.project.id"] = d.ProjectID
	}

	var checkPorts []int
	var stagedID string

	limitsFn := func() ResourceLimits {
		return ResourceLimits{
			MemoryLimitMB: d.MemoryLimitMB,
			CPULimit:      d.CPULimit,
		}
	}

	if len(d.Ports) > 0 {
		stageName := fmt.Sprintf("obelisk-dep-%s-%d-stage", d.ID, time.Now().Unix())
		stagedID, err = m.Docker.Run(ctx, stageName, imageRef, ephemeralPortMappings(d.Ports), envList, d.Volumes, labels, StageRestartPolicy, limitsFn())
		if err != nil {
			return m.failRollout(d, prevDigest, targetDigest, trigger, err)
		}
		var firstPortErr error
		for _, p := range d.Ports {
			cp, pErr := m.Docker.PublishedTCPPort(ctx, stagedID, p.ContainerPort)
			if pErr != nil {
				if firstPortErr == nil {
					firstPortErr = pErr
				}
				continue
			}
			checkPorts = append(checkPorts, cp)
		}
		if len(checkPorts) == 0 {
			err = m.formatStagedFailure(ctx, stagedID, firstPortErr)
			m.removeStaged(ctx, stagedID)
			return m.failRollout(d, prevDigest, targetDigest, trigger, err)
		}
	}

	containerName := fmt.Sprintf("obelisk-dep-%s-%d", d.ID, time.Now().Unix())
	var newContainerID string
	if len(d.Ports) == 0 {
		newContainerID, err = m.runProductionContainer(ctx, containerName, imageRef, nil, envList, d.Volumes, labels, limitsFn)
		if err != nil {
			return m.failRollout(d, prevDigest, targetDigest, trigger, err)
		}
	} else {
		var healthErr error
		for _, cp := range checkPorts {
			healthErr = m.waitForStagedHealth(ctx, stagedID, cp, d.HealthCheckPath)
			if healthErr == nil {
				break
			}
		}
		if healthErr != nil {
			m.removeStaged(ctx, stagedID)
			if prevDigest != "" && trigger != "rollback" {
				d.LastError = healthErr.Error()
				_, _ = m.Store.UpdateDeployment(d)
				_, _ = m.Store.AddRolloutEvent(RolloutEvent{
					DeploymentID: d.ID,
					FromDigest:   prevDigest,
					ToDigest:     targetDigest,
					Trigger:      trigger,
					Status:       "failed",
					Error:        healthErr.Error(),
				})
				return m.updateToDigest(ctx, d.ID, prevDigest, "rollback")
			}
			return m.failRollout(d, prevDigest, targetDigest, trigger, healthErr)
		}
		m.removeStaged(ctx, stagedID)
		if prevContainer != "" {
			_ = m.Docker.StopAndRemove(ctx, prevContainer)
		}
		newContainerID, err = m.runProductionContainer(ctx, containerName, imageRef, d.Ports, envList, d.Volumes, labels, limitsFn)
		if err != nil {
			return m.failRollout(d, prevDigest, targetDigest, trigger, err)
		}
	}

	now := time.Now().UTC()
	d.ContainerID = newContainerID
	if targetDigest != "" {
		d.CurrentDigest = targetDigest
	}
	if trigger == "rollback" {
		d.Status = StatusRolledBack
	} else {
		d.Status = StatusRunning
	}
	d.LastUpdatedAt = &now
	if trigger != "rollback" {
		d.LastError = ""
	}
	updated, err := m.Store.UpdateDeployment(d)
	if err != nil {
		return Deployment{}, err
	}

	evStatus := "success"
	if trigger == "rollback" {
		evStatus = "rolled_back"
	}
	_, _ = m.Store.AddRolloutEvent(RolloutEvent{
		DeploymentID: d.ID,
		FromDigest:   prevDigest,
		ToDigest:     targetDigest,
		Trigger:      trigger,
		Status:       evStatus,
	})
	return updated, nil
}

// RollbackDeployment rolls back to the specified digest or the most recent previous digest in history.
func (m *Manager) RollbackDeployment(ctx context.Context, id, targetDigest string) (Deployment, error) {
	if targetDigest == "" {
		events := m.Store.ListRolloutEvents(id)
		for _, ev := range events {
			if ev.FromDigest != "" {
				targetDigest = ev.FromDigest
				break
			}
		}
	}
	if targetDigest == "" {
		return Deployment{}, fmt.Errorf("no previous digest available to rollback")
	}
	return m.UpdateToDigest(ctx, id, targetDigest, "rollback")
}

func (m *Manager) failRollout(d Deployment, prevDigest, targetDigest, trigger string, err error) (Deployment, error) {
	d.Status = StatusFailed
	d.LastError = err.Error()
	_, _ = m.Store.UpdateDeployment(d)
	_, _ = m.Store.AddRolloutEvent(RolloutEvent{
		DeploymentID: d.ID,
		FromDigest:   prevDigest,
		ToDigest:     targetDigest,
		Trigger:      trigger,
		Status:       "failed",
		Error:        err.Error(),
	})
	return d, err
}

func isDockerPortBindError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "port is already allocated") ||
		strings.Contains(msg, "bind for 0.0.0.0") ||
		strings.Contains(msg, "address already in use")
}

func (m *Manager) runProductionContainer(ctx context.Context, name, imageRef string, ports []PortMapping, env []string, volumes []VolumeMount, labels map[string]string, limitsFn func() ResourceLimits) (string, error) {
	var last error
	for attempt := 0; attempt < 6; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(time.Duration(attempt) * 400 * time.Millisecond):
			}
		}
		id, err := m.Docker.Run(ctx, name, imageRef, ports, env, volumes, labels, ProductionRestartPolicy, limitsFn())
		if err == nil {
			return id, nil
		}
		last = err
		if !isDockerPortBindError(err) {
			break
		}
	}
	return "", last
}

func (m *Manager) resolveEnv(ctx context.Context, vars []EnvVar) ([]string, error) {
	out := make([]string, 0, len(vars))
	for _, v := range vars {
		if v.Key == "" {
			continue
		}
		val := v.Value
		if v.SecretRef != "" && m.Secrets != nil {
			resolved, err := m.Secrets(ctx, v.SecretRef)
			if err != nil {
				return nil, fmt.Errorf("resolve secret %s for %s: %w", v.SecretRef, v.Key, err)
			}
			val = resolved
		}
		if v.SecretRef == "" && val == "" {
			continue
		}
		out = append(out, v.Key+"="+val)
	}
	return out, nil
}
