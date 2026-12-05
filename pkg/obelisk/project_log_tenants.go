package obelisk

import (
	"fmt"
	"strings"
)

// ProjectLogTenantAllowlist returns explicit tenant names for an instance ref.
// The second value is true when the project stores a scope for that ref (including an
// empty list). When false, discovery exports every tenant on the instance.
func ProjectLogTenantAllowlist(p Project, instanceRef string) ([]string, bool) {
	if len(p.InstanceLogTenants) == 0 {
		return nil, false
	}
	names, ok := p.InstanceLogTenants[instanceRef]
	if !ok {
		return nil, false
	}
	return NormalizeDatabaseNameList(names), true
}

// NormalizeProjectInstanceLogTenants trims keys/names and drops entries for non-members.
func NormalizeProjectInstanceLogTenants(p *Project) {
	if p == nil || len(p.InstanceLogTenants) == 0 {
		return
	}
	member := ProjectInstanceSet(*p)
	clean := make(map[string][]string, len(p.InstanceLogTenants))
	for ref, names := range p.InstanceLogTenants {
		ref = strings.TrimSpace(ref)
		if ref == "" || !member[ref] {
			continue
		}
		if norm := NormalizeDatabaseNameList(names); len(norm) > 0 {
			clean[ref] = norm
		}
	}
	if len(clean) == 0 {
		p.InstanceLogTenants = nil
		return
	}
	p.InstanceLogTenants = clean
}

// ValidateProjectLogTenantScopes checks instance_log_tenants keys and names against spec
// and optional federated catalog rows on gateways.
func ValidateProjectLogTenantScopes(spec Spec, p Project, federated []ServiceInstance) error {
	if len(p.InstanceLogTenants) == 0 {
		return nil
	}
	member := ProjectInstanceSet(p)
	for ref, names := range p.InstanceLogTenants {
		ref = strings.TrimSpace(ref)
		if ref == "" {
			return fmt.Errorf("empty instance ref in instance_log_tenants")
		}
		if !member[ref] {
			return fmt.Errorf("instance_log_tenants key %q is not in instance_ids", ref)
		}
		if IsExposureMemberRef(ref) {
			return fmt.Errorf("instance_log_tenants does not apply to %q", ref)
		}
		typ, id, ok := parseInstanceRef(ref)
		if !ok {
			return fmt.Errorf("invalid instance ref %q", ref)
		}
		inst, found := LookupProjectInstance(spec, typ, id, federated)
		if !found {
			return fmt.Errorf("unknown instance %q", ref)
		}
		if !IsVictoriaLogsEngine(inst.Type) {
			return fmt.Errorf("instance_log_tenants applies only to victorialogs, not %q", ref)
		}
		if len(names) == 0 {
			return fmt.Errorf("instance %q must list at least one log tenant", ref)
		}
		allowed := logTenantNameSet(DesiredLogTenants(inst))
		for _, name := range NormalizeDatabaseNameList(names) {
			if _, ok := allowed[name]; !ok {
				return fmt.Errorf("log tenant %q is not configured on instance %q", name, ref)
			}
		}
	}
	return nil
}

func logTenantNameSet(tenants []LogTenant) map[string]struct{} {
	set := make(map[string]struct{}, len(tenants))
	for _, t := range tenants {
		n := strings.TrimSpace(strings.ToLower(t.Name))
		if n != "" {
			set[n] = struct{}{}
		}
	}
	return set
}

// ScopeInstanceLogTenants filters log tenant connections to allowed names.
func ScopeInstanceLogTenants(spec Spec, inst ServiceInstance, ic InstanceConnection, allowed []string) InstanceConnection {
	if !IsVictoriaLogsEngine(inst.Type) || len(allowed) == 0 {
		return ic
	}
	set := make(map[string]struct{}, len(allowed))
	for _, name := range allowed {
		set[strings.ToLower(name)] = struct{}{}
	}
	var tenants []LogTenantConnection
	for _, t := range ic.LogTenants {
		if _, ok := set[strings.ToLower(t.Name)]; ok {
			tenants = append(tenants, t)
		}
	}
	ic.LogTenants = tenants
	base := victoriaLogsHTTPBase(spec, inst)
	var allowedTenants []LogTenant
	for _, t := range DesiredLogTenants(inst) {
		if _, ok := set[strings.ToLower(t.Name)]; ok {
			allowedTenants = append(allowedTenants, t)
		}
	}
	ic.Use = logTenantUseBlock(base, allowedTenants)
	if ic.InCluster != nil {
		scoped := *ic.InCluster
		var inTenants []LogTenantConnection
		for _, t := range scoped.LogTenants {
			if _, ok := set[strings.ToLower(t.Name)]; ok {
				inTenants = append(inTenants, t)
			}
		}
		scoped.LogTenants = inTenants
		ic.InCluster = &scoped
	}
	return ic
}