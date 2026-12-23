package vault

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

var ErrLocked = errors.New("vault crypto is locked")
var ErrNotFound = errors.New("not found")
var ErrAuth = errors.New("unauthorized")

// KeyFunc returns the blueprint-derived master key when crypto is unlocked.
type KeyFunc func() (key []byte, ok bool)

type Store struct {
	ConfigPath string
	Key        KeyFunc
	OnChange   func()

	mu sync.Mutex
	db *sql.DB
}

func Open(configPath string, key KeyFunc, onChange func()) (*Store, error) {
	db, err := openDB(configPath)
	if err != nil {
		return nil, err
	}
	return &Store{ConfigPath: configPath, Key: key, OnChange: onChange, db: db}, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	err := s.db.Close()
	s.db = nil
	return err
}

// Reload reopens the SQLite database (after blueprint import restores vault.snap).
func (s *Store) Reload() error {
	if s == nil {
		return nil
	}
	configLock(s.ConfigPath).Lock()
	defer configLock(s.ConfigPath).Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db != nil {
		_ = s.db.Close()
	}
	db, err := openDB(s.ConfigPath)
	if err != nil {
		return err
	}
	s.db = db
	return nil
}

// Unlocked reports whether blueprint crypto key material is available.
func (s *Store) Unlocked() bool {
	_, err := s.masterKey()
	return err == nil
}

func (s *Store) masterKey() ([]byte, error) {
	if s.Key == nil {
		return nil, ErrLocked
	}
	key, ok := s.Key()
	if !ok || len(key) == 0 {
		return nil, ErrLocked
	}
	return key, nil
}

func (s *Store) notify() {
	if s.OnChange != nil {
		s.OnChange()
	}
}

func (s *Store) mutate(ctx context.Context, fn func(tx *sql.Tx) error) error {
	configLock(s.ConfigPath).Lock()
	defer configLock(s.ConfigPath).Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(tx); err != nil {
		return err
	}
	if _, err := bumpRevisionTx(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.notify()
	return nil
}

type Project struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
}

type Environment struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
}

type Secret struct {
	Name        string `json:"name"`
	Value       string `json:"value,omitempty"`
	Description string `json:"description,omitempty"`
	UpdatedAt   string `json:"updated_at,omitempty"`
}

func slug(s string) string {
	s = strings.TrimSpace(strings.ToLower(s))
	s = strings.ReplaceAll(s, " ", "-")
	return s
}

func (s *Store) ListProjects(ctx context.Context) ([]Project, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, created_at FROM vault_projects ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Project
	for rows.Next() {
		var p Project
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// DefaultEnvironments are created with every new project.
var DefaultEnvironments = []string{"development", "staging", "production"}

func (s *Store) CreateProject(ctx context.Context, name string) (Project, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Project{}, fmt.Errorf("name required")
	}
	id := slug(name)
	if id == "" {
		id = uuid.NewString()
	}
	now := time.Now().UTC().Format(time.RFC3339)
	p := Project{ID: id, Name: name, CreatedAt: now}
	err := s.mutate(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO vault_projects(id, name, created_at) VALUES(?,?,?)`, id, name, now)
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return fmt.Errorf("project already exists")
			}
			return err
		}
		for _, envName := range DefaultEnvironments {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO vault_environments(id, project_id, name, created_at) VALUES(?,?,?,?)`,
				id+"/"+slug(envName), id, envName, now); err != nil {
				return err
			}
		}
		return nil
	})
	return p, err
}

// DeleteProject removes a project with its environments, secrets and API
// tokens (tokens are not FK-linked, so they are revoked explicitly).
func (s *Store) DeleteProject(ctx context.Context, projectID string) error {
	return s.mutate(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM vault_projects WHERE id=?`, projectID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM vault_tokens WHERE project_id=?`, projectID)
		return err
	})
}

// DeleteEnvironment removes an environment with its secrets and any tokens scoped to it.
func (s *Store) DeleteEnvironment(ctx context.Context, projectID, envName string) error {
	env, err := s.envBySlug(ctx, projectID, envName)
	if err != nil {
		return err
	}
	return s.mutate(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM vault_environments WHERE id=?`, env.ID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM vault_tokens WHERE env_id=?`, env.ID)
		return err
	})
}

func (s *Store) envBySlug(ctx context.Context, projectID, envName string) (Environment, error) {
	envName = strings.TrimSpace(envName)
	var e Environment
	err := s.db.QueryRowContext(ctx,
		`SELECT id, project_id, name, created_at FROM vault_environments WHERE project_id=? AND name=?`,
		projectID, envName,
	).Scan(&e.ID, &e.ProjectID, &e.Name, &e.CreatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Environment{}, ErrNotFound
		}
		return Environment{}, err
	}
	return e, nil
}

func (s *Store) ListEnvironments(ctx context.Context, projectID string) ([]Environment, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, project_id, name, created_at FROM vault_environments WHERE project_id=? ORDER BY name`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Environment
	for rows.Next() {
		var e Environment
		if err := rows.Scan(&e.ID, &e.ProjectID, &e.Name, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (s *Store) CreateEnvironment(ctx context.Context, projectID, name string) (Environment, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Environment{}, fmt.Errorf("name required")
	}
	id := projectID + "/" + slug(name)
	now := time.Now().UTC().Format(time.RFC3339)
	e := Environment{ID: id, ProjectID: projectID, Name: name, CreatedAt: now}
	err := s.mutate(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx,
			`INSERT INTO vault_environments(id, project_id, name, created_at) VALUES(?,?,?,?)`,
			id, projectID, name, now)
		return err
	})
	return e, err
}

func (s *Store) ListSecrets(ctx context.Context, projectID, envName string, includeValues bool) ([]Secret, error) {
	env, err := s.envBySlug(ctx, projectID, envName)
	if err != nil {
		return nil, err
	}
	key, err := s.masterKey()
	if includeValues && err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx,
		`SELECT name, nonce, ciphertext, description, updated_at FROM vault_secrets WHERE env_id=? ORDER BY name`, env.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Secret
	for rows.Next() {
		var name, desc, updated string
		var nonce, ct []byte
		if err := rows.Scan(&name, &nonce, &ct, &desc, &updated); err != nil {
			return nil, err
		}
		sec := Secret{Name: name, Description: desc, UpdatedAt: updated}
		if includeValues {
			plain, err := openValue(key, nonce, ct, valueAAD(env.ID, name))
			if err != nil {
				return nil, err
			}
			sec.Value = string(plain)
		}
		out = append(out, sec)
	}
	return out, rows.Err()
}

func (s *Store) PutSecret(ctx context.Context, projectID, envName, name, value, description string) error {
	name = strings.TrimSpace(name)
	if name == "" || value == "" {
		return fmt.Errorf("name and value required")
	}
	env, err := s.envBySlug(ctx, projectID, envName)
	if err != nil {
		return err
	}
	key, err := s.masterKey()
	if err != nil {
		return err
	}
	nonce, ct, err := sealValue(key, []byte(value), valueAAD(env.ID, name))
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	id := env.ID + "/" + name
	return s.mutate(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO vault_secrets(id, env_id, name, nonce, ciphertext, description, updated_at)
			VALUES(?,?,?,?,?,?,?)
			ON CONFLICT(env_id, name) DO UPDATE SET
				nonce=excluded.nonce, ciphertext=excluded.ciphertext,
				description=excluded.description, updated_at=excluded.updated_at`,
			id, env.ID, name, nonce, ct, strings.TrimSpace(description), now)
		return err
	})
}

func (s *Store) GetSecret(ctx context.Context, projectID, envName, name string) (Secret, error) {
	env, err := s.envBySlug(ctx, projectID, envName)
	if err != nil {
		return Secret{}, err
	}
	key, err := s.masterKey()
	if err != nil {
		return Secret{}, err
	}
	var desc, updated string
	var nonce, ct []byte
	err = s.db.QueryRowContext(ctx,
		`SELECT nonce, ciphertext, description, updated_at FROM vault_secrets WHERE env_id=? AND name=?`,
		env.ID, name,
	).Scan(&nonce, &ct, &desc, &updated)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Secret{}, ErrNotFound
		}
		return Secret{}, err
	}
	plain, err := openValue(key, nonce, ct, valueAAD(env.ID, name))
	if err != nil {
		return Secret{}, err
	}
	return Secret{Name: name, Value: string(plain), Description: desc, UpdatedAt: updated}, nil
}

func (s *Store) DeleteSecret(ctx context.Context, projectID, envName, name string) error {
	env, err := s.envBySlug(ctx, projectID, envName)
	if err != nil {
		return err
	}
	return s.mutate(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM vault_secrets WHERE env_id=? AND name=?`, env.ID, name)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

func (s *Store) ExportDotenv(ctx context.Context, projectID, envName string) (string, error) {
	secrets, err := s.ListSecrets(ctx, projectID, envName, true)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	for _, sec := range secrets {
		line := fmt.Sprintf("%s=%s\n", sec.Name, dotenvEscape(sec.Value))
		b.WriteString(line)
	}
	return b.String(), nil
}

func dotenvEscape(v string) string {
	if strings.ContainsAny(v, "\n\"'#") || strings.Contains(v, " ") {
		v = strings.ReplaceAll(v, `\`, `\\`)
		v = strings.ReplaceAll(v, `"`, `\"`)
		v = strings.ReplaceAll(v, "\n", `\n`)
		return `"` + v + `"`
	}
	return v
}

// RegenerateProjectToken replaces the project's single read token; the previous token stops working.
func (s *Store) RegenerateProjectToken(ctx context.Context, projectID string) (plain string, err error) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return "", fmt.Errorf("project_id required")
	}
	secret := make([]byte, 24)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	plain = "obk_vault_" + fmt.Sprintf("%x", secret)
	hash := sha256.Sum256([]byte(plain))
	id := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)
	if err = s.mutate(ctx, func(tx *sql.Tx) error {
		if _, ierr := tx.ExecContext(ctx, `DELETE FROM vault_tokens WHERE project_id=?`, projectID); ierr != nil {
			return ierr
		}
		_, ierr := tx.ExecContext(ctx,
			`INSERT INTO vault_tokens(id, project_id, env_id, token_hash, label, read_only, created_at) VALUES(?,?,?,?,?,1,?)`,
			id, projectID, "", hash[:], "", now)
		return ierr
	}); err != nil {
		return "", err
	}
	return plain, nil
}

func (s *Store) authorizeToken(ctx context.Context, bearer, projectID, envName string, write bool) error {
	if !strings.HasPrefix(bearer, "obk_vault_") {
		return ErrAuth
	}
	sum := sha256.Sum256([]byte(bearer))
	var tokProject, tokEnv string
	var readOnly int
	err := s.db.QueryRowContext(ctx,
		`SELECT project_id, env_id, read_only FROM vault_tokens WHERE token_hash=?`, sum[:],
	).Scan(&tokProject, &tokEnv, &readOnly)
	if err != nil {
		return ErrAuth
	}
	if tokProject != projectID {
		return ErrAuth
	}
	// Project token (empty env_id) is valid for every environment in the project.
	// Legacy per-environment tokens remain supported until rotated.
	if tokEnv != "" {
		env, err := s.envBySlug(ctx, projectID, envName)
		if err != nil {
			return ErrAuth
		}
		if tokEnv != env.ID {
			return ErrAuth
		}
	}
	if write && readOnly != 0 {
		return ErrAuth
	}
	return nil
}

// CheckToken is used by the external vault API.
func (s *Store) CheckToken(ctx context.Context, bearer, projectID, envName string, write bool) error {
	return s.authorizeToken(ctx, bearer, projectID, envName, write)
}

// TokenInfo describes a validated vault token without exposing its secret value.
type TokenInfo struct {
	ID       string `json:"id"`
	Project  string `json:"project"`
	Env      string `json:"env,omitempty"`
	ReadOnly bool   `json:"read_only"`
}

// LookupToken validates bearer and returns non-secret metadata for OpenBao/Vault
// token introspection endpoints (/v1/auth/token/lookup-self).
func (s *Store) LookupToken(ctx context.Context, bearer string) (TokenInfo, error) {
	if !strings.HasPrefix(bearer, "obk_vault_") {
		return TokenInfo{}, ErrAuth
	}
	sum := sha256.Sum256([]byte(bearer))
	var info TokenInfo
	var readOnly int
	err := s.db.QueryRowContext(ctx,
		`SELECT id, project_id, env_id, read_only FROM vault_tokens WHERE token_hash=?`, sum[:],
	).Scan(&info.ID, &info.Project, &info.Env, &readOnly)
	if err != nil {
		return TokenInfo{}, ErrAuth
	}
	info.ReadOnly = readOnly != 0
	return info, nil
}