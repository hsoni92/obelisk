package vault

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

func openDB(configPath string) (*sql.DB, error) {
	if err := ensureDir(dataDir(configPath)); err != nil {
		return nil, err
	}
	path := dbPath(configPath)
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)")
	if err != nil {
		return nil, err
	}
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := migrate(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := migrateMetaTable(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := importLegacyMetaFile(configPath, db); err != nil {
		_ = db.Close()
		return nil, err
	}
	_ = os.Chmod(path, 0o600)
	_ = filepath.Dir(path) // satisfy linter if unused
	return db, nil
}

func migrate(db *sql.DB) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS vault_projects (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS vault_environments (
			id TEXT PRIMARY KEY,
			project_id TEXT NOT NULL REFERENCES vault_projects(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			created_at TEXT NOT NULL,
			UNIQUE(project_id, name)
		)`,
		`CREATE TABLE IF NOT EXISTS vault_secrets (
			id TEXT PRIMARY KEY,
			env_id TEXT NOT NULL REFERENCES vault_environments(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			nonce BLOB NOT NULL,
			ciphertext BLOB NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL,
			UNIQUE(env_id, name)
		)`,
		`CREATE TABLE IF NOT EXISTS vault_tokens (
			id TEXT PRIMARY KEY,
			project_id TEXT NOT NULL,
			env_id TEXT NOT NULL DEFAULT '',
			token_hash BLOB NOT NULL,
			label TEXT NOT NULL DEFAULT '',
			read_only INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL
		)`,
	}
	for _, q := range stmts {
		if _, err := db.Exec(q); err != nil {
			return fmt.Errorf("vault schema: %w", err)
		}
	}
	return nil
}