package deployments

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	MetricsRetention = 24 * time.Hour
	// Prune when a per-deployment JSONL file grows past this size (~2x a full 24h window at 60s interval).
	maxMetricsFileBytes = 512 * 1024
)

// MetricSample is a single point in a deployment container's 24h rolling time series.
type MetricSample struct {
	Timestamp  int64   `json:"t"`
	CPUPercent float64 `json:"cpu"`
	MemUsedMB  float64 `json:"mem_mb"`
	MemLimitMB float64 `json:"mem_limit_mb"`
	MemPercent float64 `json:"mem_pct"`
	DiskUsedMB float64 `json:"disk_mb"`
	UptimeSec  int64   `json:"uptime_s"`
}

// DeploymentMetrics is the API payload for a deployment's current metrics and 24h history.
type DeploymentMetrics struct {
	DeploymentID string         `json:"deployment_id"`
	ContainerID  string         `json:"container_id,omitempty"`
	UptimeSec    int64          `json:"uptime_s"`
	Latest       *MetricSample  `json:"latest,omitempty"`
	History      []MetricSample `json:"history"`
}

// MetricsStore persists per-deployment container metrics as compact append-only JSONL files.
type MetricsStore struct {
	mu  sync.Mutex
	dir string
}

// NewMetricsStore creates a MetricsStore rooted at dir.
func NewMetricsStore(dir string) *MetricsStore {
	return &MetricsStore{dir: dir}
}

func (s *MetricsStore) filePath(deploymentID string) string {
	safe := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, deploymentID)
	return filepath.Join(s.dir, safe+".jsonl")
}

// Record appends a sample for deploymentID and prunes samples older than 24h when needed.
func (s *MetricsStore) Record(deploymentID string, sample MetricSample) error {
	if deploymentID == "" {
		return nil
	}
	if sample.Timestamp == 0 {
		sample.Timestamp = time.Now().UTC().Unix()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := os.MkdirAll(s.dir, 0o750); err != nil {
		return fmt.Errorf("mkdir metrics dir: %w", err)
	}
	p := s.filePath(deploymentID)
	line, err := json.Marshal(sample)
	if err != nil {
		return err
	}
	line = append(line, '\n')

	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("open metrics file: %w", err)
	}
	_, werr := f.Write(line)
	cerr := f.Close()
	if werr != nil {
		return werr
	}
	if cerr != nil {
		return cerr
	}

	if fi, err := os.Stat(p); err == nil && fi.Size() > maxMetricsFileBytes {
		_ = s.pruneLocked(p, time.Now().UTC().Add(-MetricsRetention).Unix())
	}
	return nil
}

// Read returns all samples for deploymentID within the rolling window (default 24h).
func (s *MetricsStore) Read(deploymentID string, window time.Duration) ([]MetricSample, error) {
	if window <= 0 || window > MetricsRetention {
		window = MetricsRetention
	}
	cutoff := time.Now().UTC().Add(-window).Unix()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.readLocked(s.filePath(deploymentID), cutoff)
}

func (s *MetricsStore) readLocked(path string, cutoff int64) ([]MetricSample, error) {
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	defer f.Close()

	var out []MetricSample
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		raw := bytes.TrimSpace(sc.Bytes())
		if len(raw) == 0 {
			continue
		}
		var sample MetricSample
		if err := json.Unmarshal(raw, &sample); err != nil {
			continue
		}
		if sample.Timestamp >= cutoff {
			out = append(out, sample)
		}
	}
	return out, sc.Err()
}

func (s *MetricsStore) pruneLocked(path string, cutoff int64) error {
	samples, err := s.readLocked(path, cutoff)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(f)
	for _, sample := range samples {
		if err := enc.Encode(sample); err != nil {
			_ = f.Close()
			_ = os.Remove(tmp)
			return err
		}
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

// Delete removes stored metrics for a deleted deployment.
func (s *MetricsStore) Delete(deploymentID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = os.Remove(s.filePath(deploymentID))
}

// ContainerStatsSnapshot holds one-shot stats fetched from docker for a container.
type ContainerStatsSnapshot struct {
	CPUPercent float64
	MemUsedMB  float64
	MemLimitMB float64
	MemPercent float64
	DiskUsedMB float64
	UptimeSec  int64
}

// CollectDockerMetrics collects CPU, memory, disk, and uptime for all given container IDs
// using lightweight docker stats + docker inspect --size calls.
func CollectDockerMetrics(ctx context.Context, containerIDs []string) map[string]ContainerStatsSnapshot {
	result := make(map[string]ContainerStatsSnapshot, len(containerIDs))
	if len(containerIDs) == 0 {
		return result
	}

	// 1. Fetch CPU and memory usage in a single call.
	statsArgs := append([]string{"stats", "--no-stream", "--no-trunc", "--format", "{{.ID}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"}, containerIDs...)
	var statsOut bytes.Buffer
	statsCmd := exec.CommandContext(ctx, dockerBinary(), statsArgs...)
	statsCmd.Stdout = &statsOut
	if err := statsCmd.Run(); err == nil {
		for _, line := range strings.Split(statsOut.String(), "\n") {
			fields := strings.Split(strings.TrimSpace(line), "\t")
			if len(fields) < 4 {
				continue
			}
			id := fields[0]
			snap := result[id]
			snap.CPUPercent = parsePercent(fields[1])
			snap.MemUsedMB, snap.MemLimitMB = parseMemUsageMB(fields[2])
			snap.MemPercent = parsePercent(fields[3])
			result[id] = snap
		}
	}

	// 2. Fetch startedAt (uptime) and writable layer disk size (SizeRw) in a single call.
	inspArgs := append([]string{"inspect", "-s", "--format", "{{.Id}}\t{{.State.StartedAt}}\t{{.SizeRw}}"}, containerIDs...)
	var inspOut bytes.Buffer
	inspCmd := exec.CommandContext(ctx, dockerBinary(), inspArgs...)
	inspCmd.Stdout = &inspOut
	if err := inspCmd.Run(); err == nil {
		now := time.Now().UTC()
		for _, line := range strings.Split(inspOut.String(), "\n") {
			fields := strings.Split(strings.TrimSpace(line), "\t")
			if len(fields) < 3 {
				continue
			}
			id := fields[0]
			snap := result[id]
			if startedAt, err := time.Parse(time.RFC3339Nano, fields[1]); err == nil && !startedAt.IsZero() && startedAt.Before(now) {
				snap.UptimeSec = int64(now.Sub(startedAt).Seconds())
			}
			if sizeBytes, err := strconv.ParseInt(fields[2], 10, 64); err == nil && sizeBytes >= 0 {
				snap.DiskUsedMB = float64(sizeBytes) / (1024 * 1024)
			}
			result[id] = snap
		}
	}

	return result
}

func parsePercent(s string) float64 {
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "%"))
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0
	}
	return v
}

func parseMemUsageMB(s string) (usedMB, limitMB float64) {
	parts := strings.Split(s, "/")
	if len(parts) != 2 {
		return 0, 0
	}
	return parseByteSizeMB(parts[0]), parseByteSizeMB(parts[1])
}

func parseByteSizeMB(s string) float64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	units := []struct {
		suffix string
		mult   float64
	}{
		{"GiB", 1024},
		{"MiB", 1},
		{"KiB", 1.0 / 1024},
		{"GB", 1000},
		{"MB", 1},
		{"KB", 1.0 / 1000},
		{"B", 1.0 / (1024 * 1024)},
	}
	for _, u := range units {
		if strings.HasSuffix(s, u.suffix) {
			num := strings.TrimSpace(strings.TrimSuffix(s, u.suffix))
			if v, err := strconv.ParseFloat(num, 64); err == nil {
				return v * u.mult
			}
			return 0
		}
	}
	return 0
}
