package vault

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
)

const (
	metaKeyRevision       = "revision"
	metaKeyLastPushedRev  = "last_pushed_revision"
)

func migrateMetaTable(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS vault_meta (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	)`)
	return err
}

func importLegacyMetaFile(configPath string, db *sql.DB) error {
	b, err := os.ReadFile(metaPath(configPath))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var m localMetaFile
	if err := json.Unmarshal(b, &m); err != nil {
		return nil
	}
	cur, _ := readMetaInt(db, metaKeyRevision)
	if m.Revision > cur {
		if err := writeMetaInt(db, metaKeyRevision, m.Revision); err != nil {
			return err
		}
	}
	return os.Rename(metaPath(configPath), metaPath(configPath)+".migrated")
}

type localMetaFile struct {
	Revision int `json:"revision"`
}

func readMetaInt(db *sql.DB, key string) (int, error) {
	var v string
	err := db.QueryRow(`SELECT value FROM vault_meta WHERE key=?`, key).Scan(&v)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return 0, err
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, err
	}
	return n, nil
}

func writeMetaInt(db *sql.DB, key string, value int) error {
	_, err := db.Exec(`
		INSERT INTO vault_meta(key, value) VALUES(?, ?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
		key, strconv.Itoa(value))
	return err
}

func bumpRevisionTx(tx *sql.Tx) (int, error) {
	if _, err := tx.Exec(`INSERT INTO vault_meta(key, value) VALUES(?, '0') ON CONFLICT(key) DO NOTHING`,
		metaKeyRevision); err != nil {
		return 0, err
	}
	var v string
	if err := tx.QueryRow(`SELECT value FROM vault_meta WHERE key=?`, metaKeyRevision).Scan(&v); err != nil {
		return 0, err
	}
	rev, err := strconv.Atoi(v)
	if err != nil {
		return 0, err
	}
	rev++
	if _, err := tx.Exec(`UPDATE vault_meta SET value=? WHERE key=?`, strconv.Itoa(rev), metaKeyRevision); err != nil {
		return 0, err
	}
	return rev, nil
}

func revisionFromDB(configPath string) (int, error) {
	var rev int
	err := withDBRead(configPath, func(db *sql.DB) error {
		var inner error
		rev, inner = readMetaInt(db, metaKeyRevision)
		return inner
	})
	return rev, err
}

func lastPushedFromDB(configPath string) (int, error) {
	var rev int
	err := withDBRead(configPath, func(db *sql.DB) error {
		var inner error
		rev, inner = readMetaInt(db, metaKeyLastPushedRev)
		return inner
	})
	return rev, err
}

func withDBRead(configPath string, fn func(*sql.DB) error) error {
	mu := configLock(configPath)
	mu.Lock()
	defer mu.Unlock()
	db, err := openDB(configPath)
	if err != nil {
		return err
	}
	defer db.Close()
	return fn(db)
}

// Revision returns the monotonic vault revision (stored in SQLite).
func Revision(configPath string) (int, error) {
	return revisionFromDB(configPath)
}

// LastPushedRevision is the revision last included in a verified blueprint push.
func LastPushedRevision(configPath string) (int, error) {
	return lastPushedFromDB(configPath)
}

// PushPending reports whether local vault changes may not yet be on GitHub.
func PushPending(configPath string) bool {
	cur, err := Revision(configPath)
	if err != nil {
		return false
	}
	pushed, err := LastPushedRevision(configPath)
	if err != nil {
		return cur > 0
	}
	return cur > pushed
}

// SetRevision aligns meta after restore (single transaction with DB replace).
func SetRevision(configPath string, rev int) error {
	return withDBWrite(configPath, func(db *sql.DB) error {
		if err := writeMetaInt(db, metaKeyRevision, rev); err != nil {
			return err
		}
		if pushed, _ := readMetaInt(db, metaKeyLastPushedRev); pushed > rev {
			return writeMetaInt(db, metaKeyLastPushedRev, rev)
		}
		return nil
	})
}

// MarkRevisionPushed records a successful mirror push through the given revision.
func MarkRevisionPushed(configPath string, rev int) error {
	return withDBWrite(configPath, func(db *sql.DB) error {
		cur, err := readMetaInt(db, metaKeyRevision)
		if err != nil {
			return err
		}
		if rev > cur {
			return fmt.Errorf("pushed vault revision %d ahead of local %d", rev, cur)
		}
		return writeMetaInt(db, metaKeyLastPushedRev, rev)
	})
}

func withDBWrite(configPath string, fn func(*sql.DB) error) error {
	mu := configLock(configPath)
	mu.Lock()
	defer mu.Unlock()
	db, err := openDB(configPath)
	if err != nil {
		return err
	}
	defer db.Close()
	return fn(db)
}

// RevisionString is a stable hash input helper for sync bookkeeping.
func RevisionString(configPath string) string {
	rev, err := Revision(configPath)
	if err != nil || rev < 0 {
		return "0"
	}
	return strconv.Itoa(rev)
}