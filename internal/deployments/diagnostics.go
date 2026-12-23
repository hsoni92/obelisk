package deployments

import (
	"context"
	"fmt"
	"strings"
)

// ContainerState summarizes runtime state from docker inspect.
type ContainerState struct {
	Status       string
	ExitCode     int
	Error        string
	Restarting   bool
	RestartCount int
}

// HasCrashed reports whether the container exited non-zero or is in a restart loop.
func (s ContainerState) HasCrashed() bool {
	if s.Restarting || strings.EqualFold(s.Status, "restarting") {
		return true
	}
	if strings.EqualFold(s.Status, "exited") && s.ExitCode != 0 {
		return true
	}
	return false
}

func (s ContainerState) summary() string {
	status := strings.TrimSpace(s.Status)
	if status == "" {
		status = "unknown"
	}
	msg := fmt.Sprintf("container state: %s", status)
	if s.ExitCode != 0 {
		msg += fmt.Sprintf(" (exit code %d)", s.ExitCode)
	}
	if s.RestartCount > 0 {
		msg += fmt.Sprintf(", restart count %d", s.RestartCount)
	}
	if e := strings.TrimSpace(s.Error); e != "" {
		msg += "; " + e
	}
	return msg
}

// formatStagedFailure turns a health-check error into an actionable message using
// container state and recent logs from the staging container.
func (m *Manager) formatStagedFailure(ctx context.Context, containerID string, healthErr error) error {
	if healthErr == nil {
		return nil
	}
	var parts []string
	parts = append(parts, healthErr.Error())

	if containerID != "" && m.Docker != nil {
		if st, err := m.Docker.ContainerState(ctx, containerID); err == nil {
			if st.HasCrashed() || st.RestartCount > 0 || strings.EqualFold(st.Status, "exited") {
				parts = append(parts, st.summary())
			}
		}
		if logs, err := m.Docker.Logs(ctx, containerID, 80); err == nil {
			if excerpt := excerptContainerLogs(logs, 24); excerpt != "" {
				parts = append(parts, "recent container output:\n"+excerpt)
			}
		}
	}
	return fmt.Errorf("%s", strings.Join(parts, "\n\n"))
}

func excerptContainerLogs(raw string, maxLines int) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || maxLines <= 0 {
		return ""
	}
	lines := strings.Split(raw, "\n")
	// Prefer error-like lines when the log is long.
	var picked []string
	for _, line := range lines {
		lower := strings.ToLower(line)
		if strings.Contains(lower, "error") || strings.Contains(lower, "fatal") ||
			strings.Contains(lower, "exception") || strings.Contains(lower, "required") ||
			strings.Contains(lower, "panic") {
			picked = append(picked, strings.TrimSpace(line))
		}
	}
	if len(picked) == 0 {
		if len(lines) > maxLines {
			lines = lines[len(lines)-maxLines:]
		}
		return strings.Join(lines, "\n")
	}
	if len(picked) > maxLines {
		picked = picked[len(picked)-maxLines:]
	}
	return strings.Join(picked, "\n")
}