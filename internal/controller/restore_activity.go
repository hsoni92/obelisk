package controller

import (
	"sync"
	"time"
)

const ReasonBackupRestore = "backup_restore"

type restoreActivity struct {
	InProgress bool
	StartedAt  time.Time
	LastOK     bool
	LastError  string
}

var (
	restoreActMu sync.RWMutex
	restoreAct   = map[string]*restoreActivity{}
)

// BeginBackupRestore marks an instance as actively restoring from a backup snapshot.
func BeginBackupRestore(stateKey string) {
	restoreActMu.Lock()
	restoreAct[stateKey] = &restoreActivity{InProgress: true, StartedAt: time.Now().UTC()}
	restoreActMu.Unlock()
}

// FinishBackupRestore clears the in-progress flag and records success or failure for UI hints.
func FinishBackupRestore(stateKey string, ok bool, errMsg string) {
	restoreActMu.Lock()
	defer restoreActMu.Unlock()
	if ok {
		delete(restoreAct, stateKey)
		return
	}
	restoreAct[stateKey] = &restoreActivity{
		InProgress: false,
		LastOK:     false,
		LastError:  errMsg,
	}
}

// BackupRestorePresentation overrides observed state while restore runs or after a failure.
func BackupRestorePresentation(stateKey string) (state, reason, reasonCode string, ok bool) {
	restoreActMu.RLock()
	a := restoreAct[stateKey]
	restoreActMu.RUnlock()
	if a == nil {
		return "", "", "", false
	}
	if a.InProgress {
		return "restoring", "Restoring data from the selected backup snapshot", ReasonBackupRestore, true
	}
	if a.LastError != "" {
		return "degraded", "Backup restore failed: " + a.LastError, ReasonBackupRestore, true
	}
	return "", "", "", false
}