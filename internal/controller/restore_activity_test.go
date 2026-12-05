package controller

import "testing"

func TestBackupRestorePresentation(t *testing.T) {
	key := "silverbullet/notes"
	BeginBackupRestore(key)
	st, reason, code, ok := BackupRestorePresentation(key)
	if !ok || st != "restoring" || reason == "" || code != ReasonBackupRestore {
		t.Fatalf("in progress: ok=%v st=%q reason=%q code=%q", ok, st, reason, code)
	}
	FinishBackupRestore(key, true, "")
	if _, _, _, ok := BackupRestorePresentation(key); ok {
		t.Fatal("expected no overlay after success")
	}
	BeginBackupRestore(key)
	FinishBackupRestore(key, false, "timeout")
	st, reason, _, ok = BackupRestorePresentation(key)
	if !ok || st != "degraded" || reason == "" {
		t.Fatalf("failed: ok=%v st=%q reason=%q", ok, st, reason)
	}
}