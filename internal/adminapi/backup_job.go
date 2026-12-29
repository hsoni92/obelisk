package adminapi

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/backup"
	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/controller"
)

type backupJobSnapshot struct {
	State        string   `json:"state"` // idle | running | done | failed
	Percent      int      `json:"percent"`
	Phase        string   `json:"phase"`
	Message      string   `json:"message"`
	StartedAt    string   `json:"started_at,omitempty"`
	FinishedAt   string   `json:"finished_at,omitempty"`
	Uploads      int      `json:"uploads,omitempty"`
	DataObjects  []string `json:"data_objects,omitempty"`
	DataSkipped  []string `json:"data_skipped,omitempty"`
	Errors       []string `json:"errors,omitempty"`
	ErrorMessage string   `json:"error,omitempty"`
}

var (
	backupJobMu   sync.Mutex
	backupJobSnap = backupJobSnapshot{State: "idle", Phase: "idle", Percent: 0}
)

func getBackupJobSnapshot() backupJobSnapshot {
	backupJobMu.Lock()
	defer backupJobMu.Unlock()
	return backupJobSnap
}

func updateBackupJob(fn func(*backupJobSnapshot)) {
	backupJobMu.Lock()
	defer backupJobMu.Unlock()
	fn(&backupJobSnap)
}

func (s *Server) handleGetBackupRunStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, getBackupJobSnapshot())
}

func (s *Server) startAsyncBackupRun() (backupJobSnapshot, bool, error) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, loadErr := config.Load(cfg)
	if loadErr != nil {
		return backupJobSnapshot{}, false, loadErr
	}
	runner := backup.Runner{ConfigPath: s.ConfigPath}
	ready, msg, err := runner.Ready()
	if err != nil {
		return backupJobSnapshot{}, false, err
	}
	if !ready {
		return backupJobSnapshot{}, false, fmt.Errorf("backup not configured: %s", msg)
	}

	backupJobMu.Lock()
	if backupJobSnap.State == "running" {
		snap := backupJobSnap
		backupJobMu.Unlock()
		return snap, false, nil
	}
	backupJobSnap = backupJobSnapshot{
		State:     "running",
		Percent:   2,
		Phase:     "starting",
		Message:   "Inspecting running services…",
		StartedAt: time.Now().UTC().Format(time.RFC3339),
	}
	snap := backupJobSnap
	backupJobMu.Unlock()

	go func() {
		ctx := context.Background()
		rec := controller.Reconciler{ConfigPath: cfg, HelmRoot: s.HelmRoot}
		states := rec.ObserveServiceStates(ctx, spec)
		r := backup.Runner{
			ConfigPath:     s.ConfigPath,
			InstanceStates: states,
			ProgressFn: func(p backup.RunProgress) {
				updateBackupJob(func(j *backupJobSnapshot) {
					j.Percent = p.Percent
					j.Phase = p.Phase
					j.Message = p.Message
				})
			},
		}
		out, runErr := r.RunNow(ctx)
		finished := time.Now().UTC().Format(time.RFC3339)
		if runErr != nil {
			errMsg := runErr.Error()
			s.recordAudit("Backup", "failed", errMsg)
			updateBackupJob(func(j *backupJobSnapshot) {
				j.State = "failed"
				j.Phase = "failed"
				j.ErrorMessage = errMsg
				j.Message = errMsg
				j.Uploads = out.UploadedDestinations
				j.DataObjects = out.DataObjects
				j.DataSkipped = out.DataSkipped
				j.Errors = out.Errors
				j.FinishedAt = finished
			})
			return
		}
		summary := fmt.Sprintf(
			"uploaded %d data object(s) to %d destination(s)",
			len(out.DataObjects),
			out.UploadedDestinations,
		)
		if len(out.DataSkipped) > 0 {
			summary += fmt.Sprintf("; %d skipped", len(out.DataSkipped))
		}
		s.recordAudit("Backup", "completed", summary)
		updateBackupJob(func(j *backupJobSnapshot) {
			j.State = "done"
			j.Percent = 100
			j.Phase = "done"
			j.Message = summary
			j.Uploads = out.UploadedDestinations
			j.DataObjects = out.DataObjects
			j.DataSkipped = out.DataSkipped
			j.Errors = out.Errors
			j.ErrorMessage = ""
			j.FinishedAt = finished
		})
	}()

	return snap, true, nil
}
