package deployments

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const maxRolloutHistoryPerDeployment = 5

var (
	ErrNotFound = errors.New("not found")
)

type stateFile struct {
	Registries  []RegistryCredential `json:"registries"`
	Deployments []Deployment         `json:"deployments"`
	Rollouts    []RolloutEvent       `json:"rollouts"`
}

// Store persists registry credentials, deployments, and rollout history in a JSON file.
type Store struct {
	mu    sync.RWMutex
	path  string
	state stateFile
}

// NewStore loads or initializes a Store at the given file path.
func NewStore(path string) (*Store, error) {
	s := &Store{path: path}
	if err := s.load(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) load() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		s.state = stateFile{}
		return nil
	}
	if err != nil {
		return fmt.Errorf("read deployments state: %w", err)
	}
	if len(data) == 0 {
		s.state = stateFile{}
		return nil
	}
	if err := json.Unmarshal(data, &s.state); err != nil {
		return fmt.Errorf("parse deployments state: %w", err)
	}
	return nil
}

func (s *Store) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o750); err != nil {
		return fmt.Errorf("mkdir deployments state: %w", err)
	}
	data, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal deployments state: %w", err)
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("write deployments state: %w", err)
	}
	return os.Rename(tmp, s.path)
}

func newID(prefix string) string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return prefix + "_" + hex.EncodeToString(b)
}

// ListRegistries returns all stored registry credentials (unredacted for internal use).
func (s *Store) ListRegistries() []RegistryCredential {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]RegistryCredential, len(s.state.Registries))
	copy(out, s.state.Registries)
	return out
}

// GetRegistry returns a single registry credential by ID.
func (s *Store) GetRegistry(id string) (RegistryCredential, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, r := range s.state.Registries {
		if r.ID == id {
			return r, nil
		}
	}
	return RegistryCredential{}, ErrNotFound
}

// CreateRegistry adds a new registry credential.
func (s *Store) CreateRegistry(c RegistryCredential) (RegistryCredential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if c.ID == "" {
		c.ID = newID("reg")
	}
	if c.CreatedAt.IsZero() {
		c.CreatedAt = time.Now().UTC()
	}
	s.state.Registries = append(s.state.Registries, c)
	if err := s.saveLocked(); err != nil {
		return RegistryCredential{}, err
	}
	return c, nil
}

// DeleteRegistry removes a registry credential by ID.
func (s *Store) DeleteRegistry(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, r := range s.state.Registries {
		if r.ID == id {
			s.state.Registries = append(s.state.Registries[:i], s.state.Registries[i+1:]...)
			return s.saveLocked()
		}
	}
	return ErrNotFound
}

// ListDeployments returns all deployments.
func (s *Store) ListDeployments() []Deployment {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Deployment, len(s.state.Deployments))
	copy(out, s.state.Deployments)
	return out
}

// GetDeployment returns a deployment by ID.
func (s *Store) GetDeployment(id string) (Deployment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, d := range s.state.Deployments {
		if d.ID == id {
			return d, nil
		}
	}
	return Deployment{}, ErrNotFound
}

// CreateDeployment persists a new deployment.
func (s *Store) CreateDeployment(d Deployment) (Deployment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d.ID == "" {
		d.ID = newID("dep")
	}
	if d.Tag == "" {
		d.Tag = "latest"
	}
	if d.UpdatePolicy == "" {
		d.UpdatePolicy = PolicyAutoDigest
	}
	if d.PollIntervalSeconds <= 0 {
		d.PollIntervalSeconds = 300
	}
	if d.Status == "" {
		d.Status = StatusStopped
	}
	if d.CreatedAt.IsZero() {
		d.CreatedAt = time.Now().UTC()
	}
	s.state.Deployments = append(s.state.Deployments, d)
	if err := s.saveLocked(); err != nil {
		return Deployment{}, err
	}
	return d, nil
}

// UpdateDeployment replaces an existing deployment by ID.
func (s *Store) UpdateDeployment(d Deployment) (Deployment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, existing := range s.state.Deployments {
		if existing.ID == d.ID {
			s.state.Deployments[i] = d
			if err := s.saveLocked(); err != nil {
				return Deployment{}, err
			}
			return d, nil
		}
	}
	return Deployment{}, ErrNotFound
}

// DeleteDeployment removes a deployment and its rollout history.
func (s *Store) DeleteDeployment(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	found := false
	for i, d := range s.state.Deployments {
		if d.ID == id {
			s.state.Deployments = append(s.state.Deployments[:i], s.state.Deployments[i+1:]...)
			found = true
			break
		}
	}
	if !found {
		return ErrNotFound
	}
	filtered := s.state.Rollouts[:0]
	for _, r := range s.state.Rollouts {
		if r.DeploymentID != id {
			filtered = append(filtered, r)
		}
	}
	s.state.Rollouts = filtered
	return s.saveLocked()
}

// AddRolloutEvent appends a rollout event and trims history to maxRolloutHistoryPerDeployment.
func (s *Store) AddRolloutEvent(ev RolloutEvent) (RolloutEvent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ev.ID == "" {
		ev.ID = newID("rol")
	}
	if ev.Timestamp.IsZero() {
		ev.Timestamp = time.Now().UTC()
	}
	// Prepend newest first
	s.state.Rollouts = append([]RolloutEvent{ev}, s.state.Rollouts...)

	count := 0
	trimmed := make([]RolloutEvent, 0, len(s.state.Rollouts))
	for _, r := range s.state.Rollouts {
		if r.DeploymentID == ev.DeploymentID {
			count++
			if count > maxRolloutHistoryPerDeployment {
				continue
			}
		}
		trimmed = append(trimmed, r)
	}
	s.state.Rollouts = trimmed
	if err := s.saveLocked(); err != nil {
		return RolloutEvent{}, err
	}
	return ev, nil
}

// ListRolloutEvents returns rollout events for a deployment, newest first.
func (s *Store) ListRolloutEvents(deploymentID string) []RolloutEvent {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []RolloutEvent
	for _, r := range s.state.Rollouts {
		if r.DeploymentID == deploymentID {
			out = append(out, r)
		}
	}
	return out
}
