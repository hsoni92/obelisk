package obelisk

import (
	"fmt"
	"os"
	"strings"
)

const BootstrapLogTenantName = "default"

// LogTenant is a named VictoriaLogs multitenancy scope (AccountID / ProjectID headers).
type LogTenant struct {
	Name      string `yaml:"name" json:"name"`
	AccountID uint32 `yaml:"account_id" json:"account_id"`
	ProjectID uint32 `yaml:"project_id" json:"project_id"`
}

// InstanceVictoriaLogsSettings holds operator-tunable VictoriaLogs server flags.
type InstanceVictoriaLogsSettings struct {
	RetentionPeriod        string `yaml:"retention_period,omitempty" json:"retention_period,omitempty"`
	MaxDiskSpaceUsageBytes string `yaml:"max_disk_space_usage_bytes,omitempty" json:"max_disk_space_usage_bytes,omitempty"`
}

// LogTenantConnection is one tenant block for discovery / admin copy-paste.
type LogTenantConnection struct {
	Name       string `json:"name"`
	AccountID  uint32 `json:"account_id"`
	ProjectID  uint32 `json:"project_id"`
	InsertURL  string `json:"insert_url,omitempty"`
	SelectURL  string `json:"select_url,omitempty"`
}

// IsVictoriaLogsEngine reports types that support logical log tenants.
func IsVictoriaLogsEngine(typ string) bool {
	return typ == "victorialogs"
}

// DefaultVictoriaLogsSettings matches VictoriaLogs product defaults (7d) plus 2GiB disk cap.
func DefaultVictoriaLogsSettings() InstanceVictoriaLogsSettings {
	return InstanceVictoriaLogsSettings{
		RetentionPeriod:        "7d",
		MaxDiskSpaceUsageBytes: "2GiB",
	}
}

// ResolvedVictoriaLogsSettings returns effective retention flags for Helm.
func ResolvedVictoriaLogsSettings(inst ServiceInstance) InstanceVictoriaLogsSettings {
	def := DefaultVictoriaLogsSettings()
	if !IsVictoriaLogsEngine(inst.Type) {
		return def
	}
	if inst.VictoriaLogs == nil {
		return def
	}
	out := *inst.VictoriaLogs
	if strings.TrimSpace(out.RetentionPeriod) == "" {
		out.RetentionPeriod = def.RetentionPeriod
	}
	if strings.TrimSpace(out.MaxDiskSpaceUsageBytes) == "" {
		out.MaxDiskSpaceUsageBytes = def.MaxDiskSpaceUsageBytes
	}
	return out
}

// NormalizeVictoriaLogsInstance fills retention defaults and trims tenant rows.
func NormalizeVictoriaLogsInstance(inst *ServiceInstance) {
	if inst == nil || !IsVictoriaLogsEngine(inst.Type) {
		return
	}
	if inst.VictoriaLogs == nil {
		v := DefaultVictoriaLogsSettings()
		inst.VictoriaLogs = &v
	} else {
		r := ResolvedVictoriaLogsSettings(*inst)
		inst.VictoriaLogs = &r
	}
	var tenants []LogTenant
	seen := map[string]struct{}{}
	for _, t := range inst.LogTenants {
		name := strings.TrimSpace(strings.ToLower(t.Name))
		if name == "" || name == BootstrapLogTenantName {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		tenants = append(tenants, LogTenant{Name: name, AccountID: t.AccountID, ProjectID: t.ProjectID})
	}
	inst.LogTenants = tenants
}

// ValidateLogTenantName checks a logical tenant slug (not bootstrap).
func ValidateLogTenantName(name string) error {
	name = strings.TrimSpace(strings.ToLower(name))
	if name == "" {
		return fmt.Errorf("tenant name is required")
	}
	if name == BootstrapLogTenantName {
		return fmt.Errorf("use %q for the bootstrap tenant; it is always org 0 / project 0", BootstrapLogTenantName)
	}
	if !databaseNameRE.MatchString(name) {
		return fmt.Errorf("tenant name must match [a-z][a-z0-9_]{0,62}")
	}
	return nil
}

// DesiredLogTenants returns bootstrap + additional tenants (deduped by name).
func DesiredLogTenants(inst ServiceInstance) []LogTenant {
	if !IsVictoriaLogsEngine(inst.Type) {
		return nil
	}
	out := []LogTenant{{
		Name:      BootstrapLogTenantName,
		AccountID: 0,
		ProjectID: 0,
	}}
	seen := map[string]struct{}{BootstrapLogTenantName: {}}
	for _, t := range inst.LogTenants {
		name := strings.TrimSpace(strings.ToLower(t.Name))
		if name == "" || name == BootstrapLogTenantName {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, LogTenant{Name: name, AccountID: t.AccountID, ProjectID: t.ProjectID})
	}
	return out
}

func victoriaLogsHTTPBase(spec Spec, inst ServiceInstance) string {
	if !inst.Enabled {
		return ""
	}
	vpsEdge := VPSEdge(spec)
	if vpsEdge {
		if u := PublicHTTPEdgeURL(inst); u != "" {
			return strings.TrimRight(u, "/")
		}
	}
	if h := PublicEdgeHost(inst); h != "" && strings.TrimSpace(os.Getenv("OBELISK_DEV")) != "" {
		return "http://" + h + ":" + AdminHTTPPortString()
	}
	return fmt.Sprintf("http://%s:9428", inst.ReleaseName())
}

// BuildLogTenantConnections returns copy-ready tenant endpoints for an instance.
func BuildLogTenantConnections(spec Spec, inst ServiceInstance, tenants []LogTenant) []LogTenantConnection {
	base := victoriaLogsHTTPBase(spec, inst)
	if base == "" {
		return nil
	}
	var out []LogTenantConnection
	for _, t := range tenants {
		out = append(out, LogTenantConnection{
			Name:      t.Name,
			AccountID: t.AccountID,
			ProjectID: t.ProjectID,
			InsertURL: base + "/insert/jsonline",
			SelectURL: base + "/select/logsql/query",
		})
	}
	return out
}

func logTenantUseBlock(base string, tenants []LogTenant) string {
	if base == "" || len(tenants) == 0 {
		return ""
	}
	var lines []string
	lines = append(lines, fmt.Sprintf("VICTORIA_LOGS_URL=%s", base))
	for _, t := range tenants {
		lines = append(lines, fmt.Sprintf("# tenant %s (AccountID=%d ProjectID=%d)", t.Name, t.AccountID, t.ProjectID))
		lines = append(lines,
			fmt.Sprintf("AccountID: %d", t.AccountID),
			fmt.Sprintf("ProjectID: %d", t.ProjectID),
			fmt.Sprintf("INSERT_URL=%s/insert/jsonline", base),
			fmt.Sprintf("SELECT_URL=%s/select/logsql/query", base),
		)
	}
	return strings.Join(lines, "\n")
}