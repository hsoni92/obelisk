package vault

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

// SnapshotBytes returns a consistent SQLite file image of the vault database.
func SnapshotBytes(configPath string) ([]byte, error) {
	mu := configLock(configPath)
	mu.Lock()
	defer mu.Unlock()
	return snapshotBytesLocked(configPath)
}

func snapshotBytesLocked(configPath string) ([]byte, error) {
	srcPath := dbPath(configPath)
	if _, err := os.Stat(srcPath); os.IsNotExist(err) {
		return nil, nil
	}
	if err := ensureDir(exportDir(configPath)); err != nil {
		return nil, err
	}
	tmp := filepath.Join(exportDir(configPath), "snap-tmp.db")
	_ = os.Remove(tmp)
	srcDB, err := sql.Open("sqlite", srcPath+"?mode=ro")
	if err != nil {
		return nil, err
	}
	defer srcDB.Close()
	if _, err := srcDB.Exec(fmt.Sprintf("VACUUM INTO %q", tmp)); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(tmp)
	_ = os.Remove(tmp)
	return b, err
}

// RestoreSnapshot replaces the local vault database from decrypted snapshot bytes.
func RestoreSnapshot(configPath string, snap []byte, revision int) error {
	mu := configLock(configPath)
	mu.Lock()
	defer mu.Unlock()
	if len(snap) == 0 {
		db, err := openDB(configPath)
		if err != nil {
			return err
		}
		defer db.Close()
		return writeMetaInt(db, metaKeyRevision, revision)
	}
	if err := ensureDir(dataDir(configPath)); err != nil {
		return err
	}
	tmp := dbPath(configPath) + ".restore"
	_ = os.Remove(tmp)
	if err := os.WriteFile(tmp, snap, 0o600); err != nil {
		return err
	}
	if err := verifySQLite(tmp); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dbPath(configPath)); err != nil {
		return err
	}
	db, err := openDB(configPath)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := writeMetaInt(db, metaKeyRevision, revision); err != nil {
		return err
	}
	return writeMetaInt(db, metaKeyLastPushedRev, revision)
}

func verifySQLite(path string) error {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return err
	}
	defer db.Close()
	return db.Ping()
}