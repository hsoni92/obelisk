package deployments

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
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

func cloneDeployment(d Deployment) Deployment {
	if d.APIKeys != nil {
		keys := make([]DeploymentAPIKey, len(d.APIKeys))
		copy(keys, d.APIKeys)
		d.APIKeys = keys
	}
	return d
}

// ListDeployments returns all deployments.
func (s *Store) ListDeployments() []Deployment {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Deployment, len(s.state.Deployments))
	for i, d := range s.state.Deployments {
		out[i] = cloneDeployment(d)
	}
	return out
}

// GetDeployment returns a deployment by ID.
func (s *Store) GetDeployment(id string) (Deployment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, d := range s.state.Deployments {
		if d.ID == id {
			return cloneDeployment(d), nil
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
	d.Kind = NormalizeDeploymentKind(d.Kind)
	if d.HibernateEnabled && d.HibernateIdleSeconds <= 0 {
		d.HibernateIdleSeconds = DefaultHibernateIdleSeconds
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
			d.Kind = NormalizeDeploymentKind(d.Kind)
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

func hashAPIKey(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// CreateAPIKey generates a new bearer token for a deployment, returning the raw token once.
func (s *Store) CreateAPIKey(deploymentID, label string) (DeploymentAPIKey, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Deployments {
		if s.state.Deployments[i].ID != deploymentID {
			continue
		}
		b := make([]byte, 24)
		if _, err := rand.Read(b); err != nil {
			return DeploymentAPIKey{}, "", fmt.Errorf("generate api key: %w", err)
		}
		token := "obk_dep_" + hex.EncodeToString(b)
		key := DeploymentAPIKey{
			ID:        newID("dk"),
			Label:     label,
			Prefix:    token[:16],
			Hash:      hashAPIKey(token),
			Token:     token,
			CreatedAt: time.Now().UTC(),
		}
		s.state.Deployments[i].APIKeys = append(s.state.Deployments[i].APIKeys, key)
		if err := s.saveLocked(); err != nil {
			return DeploymentAPIKey{}, "", err
		}
		key.Hash = ""
		key.Token = ""
		return key, token, nil
	}
	return DeploymentAPIKey{}, "", ErrNotFound
}

// ListAPIKeys returns redacted API keys for a deployment.
func (s *Store) ListAPIKeys(deploymentID string) ([]DeploymentAPIKey, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, d := range s.state.Deployments {
		if d.ID != deploymentID {
			continue
		}
		out := make([]DeploymentAPIKey, len(d.APIKeys))
		for i, k := range d.APIKeys {
			k.Hash = ""
			k.Token = ""
			out[i] = k
		}
		return out, nil
	}
	return nil, ErrNotFound
}

// RevokeAPIKey removes an API key from a deployment.
func (s *Store) RevokeAPIKey(deploymentID, keyID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Deployments {
		if s.state.Deployments[i].ID != deploymentID {
			continue
		}
		keys := s.state.Deployments[i].APIKeys
		for j, k := range keys {
			if k.ID == keyID {
				s.state.Deployments[i].APIKeys = append(keys[:j], keys[j+1:]...)
				return s.saveLocked()
			}
		}
		return ErrNotFound
	}
	return ErrNotFound
}

// VerifyAPIKey validates a bearer token against a deployment's API keys and updates usage counters.
func (s *Store) VerifyAPIKey(deploymentID, rawToken string) bool {
	if rawToken == "" {
		return false
	}
	candidate := hashAPIKey(rawToken)
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Deployments {
		if s.state.Deployments[i].ID != deploymentID {
			continue
		}
		for j := range s.state.Deployments[i].APIKeys {
			k := &s.state.Deployments[i].APIKeys[j]
			if k.Hash != "" && subtle.ConstantTimeCompare([]byte(k.Hash), []byte(candidate)) == 1 {
				now := time.Now().UTC()
				k.LastUsedAt = &now
				k.RequestCount++
				_ = s.saveLocked()
				return true
			}
		}
		return false
	}
	return false
}
