package adminapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// diskUsageInfo reports filesystem space for / in bytes.
type diskUsageInfo struct {
	TotalBytes int64 `json:"total_bytes"`
	UsedBytes  int64 `json:"used_bytes"`
	AvailBytes int64 `json:"avail_bytes"`
}

// diskCleanupCategory describes one cleanable (or protected) disk category.
type diskCleanupCategory struct {
	ID              string `json:"id"`
	Label           string `json:"label"`
	Description     string `json:"description"`
	Risk            string `json:"risk"` // safe | review | protected
	DefaultSelected bool   `json:"default_selected"`
	Available       bool   `json:"available"`
	Reason          string `json:"reason,omitempty"`
	Bytes           int64  `json:"bytes"`
	ItemCount       int    `json:"item_count,omitempty"`
}

// diskScanResponse is returned by GET /api/v1/system/disk/scan.
type diskScanResponse struct {
	ScannedAt  string                `json:"scanned_at"`
	Disk       diskUsageInfo         `json:"disk"`
	Categories []diskCleanupCategory `json:"categories"`
}

// diskCleanupRequest is the body of POST /api/v1/system/disk/cleanup.
type diskCleanupRequest struct {
	Categories    []string `json:"categories"`
	JournalKeepMB int      `json:"journal_keep_mb,omitempty"`
}

// diskCleanupCategoryResult tracks progress and outcome for one category.
type diskCleanupCategoryResult struct {
	ID             string `json:"id"`
	Label          string `json:"label"`
	State          string `json:"state"` // pending | running | done | skipped | failed
	ReclaimedBytes int64  `json:"reclaimed_bytes"`
	Message        string `json:"message,omitempty"`
	DurationMs     int64  `json:"duration_ms,omitempty"`
}

// diskCleanupJobSnapshot is returned by status and start endpoints.
type diskCleanupJobSnapshot struct {
	State               string                      `json:"state"` // idle | running | done | failed
	Percent             int                         `json:"percent"`
	Phase               string                      `json:"phase"`
	Message             string                      `json:"message"`
	CurrentCategory     string                      `json:"current_category,omitempty"`
	StartedAt           string                      `json:"started_at,omitempty"`
	FinishedAt          string                      `json:"finished_at,omitempty"`
	BeforeDisk          diskUsageInfo               `json:"before_disk"`
	AfterDisk           diskUsageInfo               `json:"after_disk"`
	TotalReclaimedBytes int64                       `json:"total_reclaimed_bytes"`
	Results             []diskCleanupCategoryResult `json:"results,omitempty"`
	Error               string                      `json:"error,omitempty"`
}

var (
	diskCleanupMu   sync.Mutex
	diskCleanupSnap = diskCleanupJobSnapshot{State: "idle", Phase: "idle", Percent: 0}
)

var allowedDiskCategories = map[string]struct {
	label   string
	timeout time.Duration
}{
	"docker_build_cache": {label: "Docker build cache", timeout: 10 * time.Minute},
	"k3s_unused_images":  {label: "Unused k3s images", timeout: 10 * time.Minute},
	"docker_images":      {label: "Unused Docker images", timeout: 5 * time.Minute},
	"journal_logs":       {label: "Systemd journal logs", timeout: 2 * time.Minute},
	"apt_cache":          {label: "APT package cache", timeout: 2 * time.Minute},
	"tmp_files":          {label: "Old /tmp files (>7d)", timeout: 2 * time.Minute},
}

func getDiskCleanupSnapshot() diskCleanupJobSnapshot {
	diskCleanupMu.Lock()
	defer diskCleanupMu.Unlock()
	cp := diskCleanupSnap
	if len(diskCleanupSnap.Results) > 0 {
		cp.Results = make([]diskCleanupCategoryResult, len(diskCleanupSnap.Results))
		copy(cp.Results, diskCleanupSnap.Results)
	}
	return cp
}

func updateDiskCleanupJob(fn func(*diskCleanupJobSnapshot)) {
	diskCleanupMu.Lock()
	defer diskCleanupMu.Unlock()
	fn(&diskCleanupSnap)
}

func (s *Server) handleDiskScan(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()

	resp := scanDiskUsage(ctx)
	writeJSON(w, resp)
}

func (s *Server) handleDiskCleanupStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, getDiskCleanupSnapshot())
}

func (s *Server) handleDiskCleanupStart(w http.ResponseWriter, r *http.Request) {
	var req diskCleanupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	var selected []string
	seen := map[string]bool{}
	for _, id := range req.Categories {
		id = strings.TrimSpace(id)
		if _, ok := allowedDiskCategories[id]; !ok {
			http.Error(w, fmt.Sprintf("unsupported cleanup category: %q", id), http.StatusBadRequest)
			return
		}
		if !seen[id] {
			seen[id] = true
			selected = append(selected, id)
		}
	}
	if len(selected) == 0 {
		http.Error(w, "select at least one cleanup category", http.StatusBadRequest)
		return
	}

	keepMB := req.JournalKeepMB
	if keepMB <= 0 {
		keepMB = 500
	}
	if keepMB < 50 {
		keepMB = 50
	}
	if keepMB > 10000 {
		keepMB = 10000
	}

	snap, started := s.startAsyncDiskCleanup(selected, keepMB)
	if !started {
		w.WriteHeader(http.StatusConflict)
		writeJSON(w, snap)
		return
	}
	w.WriteHeader(http.StatusAccepted)
	writeJSON(w, snap)
}

func (s *Server) startAsyncDiskCleanup(categories []string, journalKeepMB int) (diskCleanupJobSnapshot, bool) {
	diskCleanupMu.Lock()
	if diskCleanupSnap.State == "running" {
		snap := diskCleanupSnap
		diskCleanupMu.Unlock()
		return snap, false
	}

	before := readRootDiskUsage(context.Background())
	results := make([]diskCleanupCategoryResult, 0, len(categories))
	for _, id := range categories {
		results = append(results, diskCleanupCategoryResult{
			ID:    id,
			Label: allowedDiskCategories[id].label,
			State: "pending",
		})
	}

	diskCleanupSnap = diskCleanupJobSnapshot{
		State:      "running",
		Percent:    2,
		Phase:      "starting",
		Message:    fmt.Sprintf("Preparing to clean %d category(s)…", len(categories)),
		StartedAt:  time.Now().UTC().Format(time.RFC3339),
		BeforeDisk: before,
		AfterDisk:  before,
		Results:    results,
	}
	snap := diskCleanupSnap
	diskCleanupMu.Unlock()

	go func() {
		total := len(categories)
		var anyFailed bool
		for i, id := range categories {
			meta := allowedDiskCategories[id]
			pctStart := 5 + (i*90)/total
			updateDiskCleanupJob(func(j *diskCleanupJobSnapshot) {
				j.Percent = pctStart
				j.Phase = id
				j.CurrentCategory = id
				j.Message = fmt.Sprintf("Cleaning %s…", meta.label)
				j.Results[i].State = "running"
			})

			catBefore := readRootDiskUsage(context.Background())
			start := time.Now()
			ctx, cancel := context.WithTimeout(context.Background(), meta.timeout)
			state, msg := runDiskCleaner(ctx, id, journalKeepMB)
			cancel()
			dur := time.Since(start).Milliseconds()
			catAfter := readRootDiskUsage(context.Background())

			var reclaimed int64
			if catAfter.AvailBytes > catBefore.AvailBytes {
				reclaimed = catAfter.AvailBytes - catBefore.AvailBytes
			}
			if state == "failed" {
				anyFailed = true
			}

			pctDone := 5 + ((i+1)*90)/total
			updateDiskCleanupJob(func(j *diskCleanupJobSnapshot) {
				j.Percent = pctDone
				j.AfterDisk = catAfter
				j.Results[i].State = state
				j.Results[i].ReclaimedBytes = reclaimed
				j.Results[i].Message = msg
				j.Results[i].DurationMs = dur
				if catAfter.AvailBytes > j.BeforeDisk.AvailBytes {
					j.TotalReclaimedBytes = catAfter.AvailBytes - j.BeforeDisk.AvailBytes
				}
			})
		}

		finalDisk := readRootDiskUsage(context.Background())
		var totalReclaimed int64
		if finalDisk.AvailBytes > before.AvailBytes {
			totalReclaimed = finalDisk.AvailBytes - before.AvailBytes
		}
		finished := time.Now().UTC().Format(time.RFC3339)

		finalState := "done"
		finalMsg := fmt.Sprintf("Cleanup finished. Reclaimed %s.", humanBytesSimple(totalReclaimed))
		if anyFailed {
			finalState = "done"
			finalMsg = fmt.Sprintf("Cleanup completed with warnings. Reclaimed %s.", humanBytesSimple(totalReclaimed))
		}
		s.recordAudit("Disk cleanup", finalState, finalMsg)

		updateDiskCleanupJob(func(j *diskCleanupJobSnapshot) {
			j.State = finalState
			j.Phase = "done"
			j.Percent = 100
			j.CurrentCategory = ""
			j.Message = finalMsg
			j.FinishedAt = finished
			j.AfterDisk = finalDisk
			j.TotalReclaimedBytes = totalReclaimed
		})
	}()

	return snap, true
}

func runDiskCleaner(ctx context.Context, id string, journalKeepMB int) (state, msg string) {
	switch id {
	case "docker_build_cache":
		if _, err := exec.LookPath("docker"); err != nil {
			return "skipped", "docker not installed"
		}
		out, err := runCmdCombined(ctx, "docker", "builder", "prune", "-a", "-f")
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", lastNonEmptyLine(out, "Build cache pruned")

	case "k3s_unused_images":
		if _, err := exec.LookPath("k3s"); err != nil {
			return "skipped", "k3s not installed"
		}
		out, err := runCmdCombined(ctx, "k3s", "crictl", "rmi", "--prune")
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", summarizeLines(out, "Unused k3s images pruned")

	case "docker_images":
		if _, err := exec.LookPath("docker"); err != nil {
			return "skipped", "docker not installed"
		}
		out, err := runCmdCombined(ctx, "docker", "image", "prune", "-f")
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", lastNonEmptyLine(out, "Unused Docker images pruned")

	case "journal_logs":
		if _, err := exec.LookPath("journalctl"); err != nil {
			return "skipped", "journalctl not installed"
		}
		arg := fmt.Sprintf("--vacuum-size=%dM", journalKeepMB)
		out, err := runCmdCombined(ctx, "journalctl", arg)
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", lastNonEmptyLine(out, fmt.Sprintf("Vacuumed journal to %d MB", journalKeepMB))

	case "apt_cache":
		if _, err := exec.LookPath("apt-get"); err != nil {
			return "skipped", "apt-get not installed"
		}
		out, err := runCmdCombined(ctx, "apt-get", "clean")
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", "APT cache cleared"

	case "tmp_files":
		out, err := runCmdCombined(ctx, "find", "/tmp", "-mindepth", "1", "-maxdepth", "2", "-type", "f", "-mtime", "+7", "-delete")
		if err != nil {
			return "failed", trimErrMsg(out, err)
		}
		return "done", "Removed files in /tmp older than 7 days"

	default:
		return "skipped", "unknown category"
	}
}

func scanDiskUsage(ctx context.Context) diskScanResponse {
	resp := diskScanResponse{
		ScannedAt: time.Now().UTC().Format(time.RFC3339),
		Disk:      readRootDiskUsage(ctx),
	}

	var cats []diskCleanupCategory

	inCluster := os.Getenv("KUBERNETES_SERVICE_HOST") != ""

	// Docker build cache & images
	dockerOK := false
	dockerReason := "Docker not installed on this host"
	var buildCacheBytes, dockerImgReclaim int64
	var buildCacheCount, dockerImgCount int
	if _, err := exec.LookPath("docker"); err == nil {
		dCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
		out, err := runCmdCombined(dCtx, "docker", "system", "df", "--format", "{{json .}}")
		dErr := dCtx.Err()
		cancel()
		if err == nil {
			dockerOK = true
			dockerReason = ""
			for _, line := range strings.Split(out, "\n") {
				line = strings.TrimSpace(line)
				if line == "" {
					continue
				}
				var row struct {
					Type        string `json:"Type"`
					TotalCount  string `json:"TotalCount"`
					Reclaimable string `json:"Reclaimable"`
				}
				if json.Unmarshal([]byte(line), &row) != nil {
					continue
				}
				reclaimPart := strings.Fields(row.Reclaimable)
				var b int64
				if len(reclaimPart) > 0 {
					b = parseHumanBytes(reclaimPart[0])
				}
				cnt, _ := strconv.Atoi(strings.TrimSpace(row.TotalCount))
				switch row.Type {
				case "Build Cache":
					buildCacheBytes = b
					buildCacheCount = cnt
				case "Images":
					dockerImgReclaim = b
					dockerImgCount = cnt
				}
			}
		} else if dErr == context.DeadlineExceeded {
			dockerReason = "Docker scan timed out (exceeded 60s)"
		} else {
			dockerReason = "Docker unreachable: " + trimErrMsg(out, err)
		}
	}

	cats = append(cats, diskCleanupCategory{
		ID:              "docker_build_cache",
		Label:           "Docker build cache",
		Description:     "Clears all BuildKit build cache layers from local image builds.",
		Risk:            "safe",
		DefaultSelected: dockerOK && buildCacheBytes > 0,
		Available:       dockerOK,
		Reason:          dockerReason,
		Bytes:           buildCacheBytes,
		ItemCount:       buildCacheCount,
	})

	// k3s dangling/unused images
	k3sOK := false
	k3sReason := "k3s not installed on this host"
	if inCluster {
		k3sReason = "Requires host k3s access (not mounted in controller pod)"
	}
	var k3sDangling int
	var k3sBytes int64
	if _, err := exec.LookPath("k3s"); err == nil {
		kCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		out, err := runCmdCombined(kCtx, "k3s", "crictl", "images")
		kErr := kCtx.Err()
		cancel()
		if err == nil {
			k3sOK = true
			k3sReason = ""
			for i, line := range strings.Split(out, "\n") {
				if i == 0 || strings.TrimSpace(line) == "" {
					continue
				}
				fields := strings.Fields(line)
				if len(fields) >= 4 && (fields[0] == "<none>" || fields[1] == "<none>") {
					k3sDangling++
					k3sBytes += parseHumanBytes(fields[len(fields)-1])
				}
			}
		} else if kErr == context.DeadlineExceeded {
			k3sReason = "k3s image scan timed out (exceeded 20s)"
		} else {
			k3sReason = "k3s unreachable: " + trimErrMsg(out, err)
		}
	}

	cats = append(cats, diskCleanupCategory{
		ID:              "k3s_unused_images",
		Label:           "Unused k3s images",
		Description:     "Dangling (<none>) and unreferenced container images left behind by updates.",
		Risk:            "safe",
		DefaultSelected: k3sOK && k3sDangling > 0,
		Available:       k3sOK,
		Reason:          k3sReason,
		Bytes:           k3sBytes,
		ItemCount:       k3sDangling,
	})

	cats = append(cats, diskCleanupCategory{
		ID:              "docker_images",
		Label:           "Unused Docker images",
		Description:     "Dangling Docker images not attached to any running container.",
		Risk:            "safe",
		DefaultSelected: dockerOK && dockerImgReclaim > 0,
		Available:       dockerOK,
		Reason:          dockerReason,
		Bytes:           dockerImgReclaim,
		ItemCount:       dockerImgCount,
	})

	// systemd journal
	journalOK := false
	journalReason := "journalctl not available on this host"
	if inCluster {
		journalReason = "Requires host journal access (not mounted in controller pod)"
	}
	var journalBytes int64
	if _, err := exec.LookPath("journalctl"); err == nil {
		jCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		out, err := runCmdCombined(jCtx, "journalctl", "--disk-usage")
		cancel()
		if err == nil {
			journalOK = true
			journalReason = ""
			journalBytes = parseJournalUsage(out)
		} else {
			journalReason = "journalctl error: " + trimErrMsg(out, err)
		}
	}
	cats = append(cats, diskCleanupCategory{
		ID:              "journal_logs",
		Label:           "Systemd journal logs",
		Description:     "Vacuums archived journal logs down to the last 500 MB.",
		Risk:            "safe",
		DefaultSelected: journalOK && journalBytes > 500*1024*1024,
		Available:       journalOK,
		Reason:          journalReason,
		Bytes:           maxInt64(0, journalBytes-500*1024*1024),
	})

	// apt cache
	aptOK := false
	aptReason := "apt-get not available on this host"
	var aptBytes int64
	if inCluster {
		aptReason = "Requires host /var/cache/apt mount (controller pod has its own empty cache)"
	} else if _, err := exec.LookPath("apt-get"); err == nil {
		aptOK = true
		aptReason = ""
		aptBytes = dirSizeBytes(ctx, "/var/cache/apt")
	}
	cats = append(cats, diskCleanupCategory{
		ID:              "apt_cache",
		Label:           "APT package cache",
		Description:     "Cached .deb packages in /var/cache/apt.",
		Risk:            "safe",
		DefaultSelected: aptOK && aptBytes > 50*1024*1024,
		Available:       aptOK,
		Reason:          aptReason,
		Bytes:           aptBytes,
	})

	// /tmp old files
	if inCluster {
		cats = append(cats, diskCleanupCategory{
			ID:              "tmp_files",
			Label:           "Old /tmp files (>7d)",
			Description:     "Temporary files in /tmp not modified in over 7 days.",
			Risk:            "review",
			DefaultSelected: false,
			Available:       false,
			Reason:          "Requires host /tmp mount (controller pod has its own isolated /tmp)",
		})
	} else {
		tmpBytes := oldTmpBytes(ctx)
		cats = append(cats, diskCleanupCategory{
			ID:              "tmp_files",
			Label:           "Old /tmp files (>7d)",
			Description:     "Temporary files in /tmp not modified in over 7 days.",
			Risk:            "review",
			DefaultSelected: false,
			Available:       true,
			Bytes:           tmpBytes,
		})
	}

	// Protected items (informational only)
	if st, err := os.Stat("/swapfile"); err == nil {
		cats = append(cats, diskCleanupCategory{
			ID:        "protected_swapfile",
			Label:     "System swapfile (/swapfile)",
			Risk:      "protected",
			Available: false,
			Reason:    "Required system swap — never removed.",
			Bytes:     st.Size(),
		})
	}
	if _, err := os.Stat("/var/lib/rancher/k3s/storage"); err == nil {
		cats = append(cats, diskCleanupCategory{
			ID:        "protected_k3s_storage",
			Label:     "k3s persistent volumes",
			Risk:      "protected",
			Available: false,
			Reason:    "Application data (PVCs) — protected.",
			Bytes:     dirSizeBytes(ctx, "/var/lib/rancher/k3s/storage"),
		})
	}

	resp.Categories = cats
	return resp
}

func readRootDiskUsage(ctx context.Context) diskUsageInfo {
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := runCmdCombined(c, "df", "-B1", "/")
	if err != nil {
		return diskUsageInfo{}
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if len(lines) < 2 {
		return diskUsageInfo{}
	}
	fields := strings.Fields(lines[len(lines)-1])
	if len(fields) < 4 {
		return diskUsageInfo{}
	}
	total, _ := strconv.ParseInt(fields[1], 10, 64)
	used, _ := strconv.ParseInt(fields[2], 10, 64)
	avail, _ := strconv.ParseInt(fields[3], 10, 64)
	return diskUsageInfo{TotalBytes: total, UsedBytes: used, AvailBytes: avail}
}

func dirSizeBytes(ctx context.Context, path string) int64 {
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := runCmdCombined(c, "du", "-sb", path)
	if err != nil {
		return 0
	}
	fields := strings.Fields(out)
	if len(fields) == 0 {
		return 0
	}
	n, _ := strconv.ParseInt(fields[0], 10, 64)
	return n
}

func oldTmpBytes(ctx context.Context) int64 {
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := runCmdCombined(c, "find", "/tmp", "-mindepth", "1", "-maxdepth", "2", "-type", "f", "-mtime", "+7", "-printf", "%s\n")
	if err != nil {
		return 0
	}
	var sum int64
	for _, line := range strings.Split(out, "\n") {
		if n, err := strconv.ParseInt(strings.TrimSpace(line), 10, 64); err == nil {
			sum += n
		}
	}
	return sum
}

func runCmdCombined(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	err := cmd.Run()
	return buf.String(), err
}

var humanBytesRe = regexp.MustCompile(`(?i)^\s*([0-9]+(?:\.[0-9]+)?)\s*([kmgtp]?i?b?)\s*$`)

func parseHumanBytes(s string) int64 {
	m := humanBytesRe.FindStringSubmatch(strings.TrimSpace(s))
	if len(m) != 3 {
		return 0
	}
	val, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return 0
	}
	unit := strings.ToLower(m[2])
	var mult float64 = 1
	switch unit {
	case "k", "kb":
		mult = 1e3
	case "ki", "kib":
		mult = 1024
	case "m", "mb":
		mult = 1e6
	case "mi", "mib":
		mult = 1024 * 1024
	case "g", "gb":
		mult = 1e9
	case "gi", "gib":
		mult = 1024 * 1024 * 1024
	case "t", "tb":
		mult = 1e12
	case "ti", "tib":
		mult = 1024 * 1024 * 1024 * 1024
	}
	return int64(val * mult)
}

var journalUsageRe = regexp.MustCompile(`(?i)take up\s+([0-9]+(?:\.[0-9]+)?[kmgt]?i?b?)`)

func parseJournalUsage(out string) int64 {
	m := journalUsageRe.FindStringSubmatch(out)
	if len(m) < 2 {
		return 0
	}
	return parseHumanBytes(m[1])
}

func unavailableReason(ok bool, msg string) string {
	if ok {
		return ""
	}
	return msg
}

func lastNonEmptyLine(out, fallback string) string {
	lines := strings.Split(strings.TrimSpace(out), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if t := strings.TrimSpace(lines[i]); t != "" {
			return t
		}
	}
	return fallback
}

func summarizeLines(out, fallback string) string {
	count := 0
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) != "" {
			count++
		}
	}
	if count == 0 {
		return fallback
	}
	return fmt.Sprintf("%s (%d item(s))", fallback, count)
}

func trimErrMsg(out string, err error) string {
	msg := lastNonEmptyLine(out, err.Error())
	if len(msg) > 220 {
		return msg[:220] + "…"
	}
	return msg
}

func humanBytesSimple(b int64) string {
	const (
		KB = 1024
		MB = 1024 * KB
		GB = 1024 * MB
	)
	switch {
	case b >= GB:
		return fmt.Sprintf("%.1f GB", float64(b)/float64(GB))
	case b >= MB:
		return fmt.Sprintf("%.1f MB", float64(b)/float64(MB))
	case b >= KB:
		return fmt.Sprintf("%.1f KB", float64(b)/float64(KB))
	default:
		return fmt.Sprintf("%d B", b)
	}
}

func maxInt64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}
