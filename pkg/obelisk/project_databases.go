package obelisk

import (
	"fmt"
	"strings"
)

// ProjectDatabaseAllowlist returns explicit logical-database names for an instance ref.
// The second value is true when the project stores a scope for that ref (including an
// empty list). When false, discovery exports every logical database on the instance.
func ProjectDatabaseAllowlist(p Project, instanceRef string) ([]string, bool) {
	if len(p.InstanceDatabases) == 0 {
		return nil, false
	}
	names, ok := p.InstanceDatabases[instanceRef]
	if !ok {
		return nil, false
	}
	return NormalizeDatabaseNameList(names), true
}

// NormalizeProjectInstanceDatabases trims keys/names and drops entries for instances
// that are not project members.
func NormalizeProjectInstanceDatabases(p *Project) {
	if p == nil || len(p.InstanceDatabases) == 0 {
		return
	}
	member := ProjectInstanceSet(*p)
	clean := make(map[string][]string, len(p.InstanceDatabases))
	for ref, names := range p.InstanceDatabases {
		ref = strings.TrimSpace(ref)
		if ref == "" || !member[ref] {
			continue
		}
		if norm := NormalizeDatabaseNameList(names); len(norm) > 0 {
			clean[ref] = norm
		}
	}
	if len(clean) == 0 {
		p.InstanceDatabases = nil
		return
	}
	p.InstanceDatabases = clean
}

// NormalizeDatabaseNameList lowercases, trims, and dedupes database names.
func NormalizeDatabaseNameList(names []string) []string {
	seen := map[string]struct{}{}
	var out []string
	for _, name := range names {
		name = strings.TrimSpace(strings.ToLower(name))
		if name == "" {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	return out
}

// ValidateProjectDatabaseScopes checks instance_databases keys and names against spec
// and optional federated catalog rows on gateways.
func ValidateProjectDatabaseScopes(spec Spec, p Project, federated []ServiceInstance) error {
	if len(p.InstanceDatabases) == 0 {
		return nil
	}
	member := ProjectInstanceSet(p)
	for ref, names := range p.InstanceDatabases {
		ref = strings.TrimSpace(ref)
		if ref == "" {
			return fmt.Errorf("empty instance ref in instance_databases")
		}
		if !member[ref] {
			return fmt.Errorf("instance_databases key %q is not in instance_ids", ref)
		}
		if IsExposureMemberRef(ref) {
			return fmt.Errorf("instance_databases does not apply to %q", ref)
		}
		typ, id, ok := parseInstanceRef(ref)
		if !ok {
			return fmt.Errorf("invalid instance ref %q", ref)
		}
		inst, found := LookupProjectInstance(spec, typ, id, federated)
		if !found {
			return fmt.Errorf("unknown instance %q", ref)
		}
		if !IsRelationalEngine(inst.Type) {
			return fmt.Errorf("instance_databases applies only to postgres/mysql/mongodb, not %q", ref)
		}
		if len(names) == 0 {
			return fmt.Errorf("instance %q must list at least one database", ref)
		}
		allowed := databaseNameSet(DesiredDatabaseNames(inst))
		for _, name := range NormalizeDatabaseNameList(names) {
			if _, ok := allowed[name]; !ok {
				return fmt.Errorf("database %q is not configured on instance %q", name, ref)
			}
		}
	}
	return nil
}

func parseInstanceRef(ref string) (typ, id string, ok bool) {
	ref = strings.TrimSpace(ref)
	i := strings.IndexByte(ref, '/')
	if i <= 0 || i >= len(ref)-1 {
		return "", "", false
	}
	return ref[:i], ref[i+1:], true
}

func databaseNameSet(names []string) map[string]struct{} {
	set := make(map[string]struct{}, len(names))
	for _, n := range names {
		n = strings.TrimSpace(strings.ToLower(n))
		if n != "" {
			set[n] = struct{}{}
		}
	}
	return set
}

// ScopeInstanceConnection filters relational connection fields to allowed logical databases.
func ScopeInstanceConnection(spec Spec, inst ServiceInstance, ic InstanceConnection, allowed []string) InstanceConnection {
	if !IsRelationalEngine(inst.Type) || len(allowed) == 0 {
		return ic
	}
	set := databaseNameSet(allowed)
	ic = scopeInstanceConnectionFields(spec, inst, ic, set)
	if ic.InCluster != nil {
		scoped := scopeConnectionBlock(spec, inst, *ic.InCluster, set)
		ic.InCluster = &scoped
	}
	return ic
}

func scopeInstanceConnectionFields(spec Spec, inst ServiceInstance, ic InstanceConnection, allowed map[string]struct{}) InstanceConnection {
	primary := primaryAllowedDatabase(inst, allowed)
	var dbs []DatabaseConnection
	for _, d := range ic.Databases {
		if _, ok := allowed[strings.ToLower(d.Name)]; ok {
			dbs = append(dbs, d)
		}
	}
	ic.Databases = dbs
	switch inst.Type {
	case "postgres":
		ic.Postgres = RelationalConnectionURL(spec, inst, primary)
	case "mysql":
		ic.MySQL = RelationalConnectionURL(spec, inst, primary)
	case "mongodb":
		ic.MongoDB = RelationalConnectionURL(spec, inst, primary)
	}
	ic.Use = relationalUseBlockFiltered(spec, inst, ic, allowed)
	return ic
}

func scopeConnectionBlock(spec Spec, inst ServiceInstance, b ConnectionBlock, allowed map[string]struct{}) ConnectionBlock {
	primary := primaryAllowedDatabase(inst, allowed)
	var dbs []DatabaseConnection
	for _, d := range b.Databases {
		if _, ok := allowed[strings.ToLower(d.Name)]; ok {
			dbs = append(dbs, d)
		}
	}
	b.Databases = dbs
	host := b.Host
	tlsOnly := b.TLS != nil && b.TLS.Enabled
	if host != "" {
		switch inst.Type {
		case "postgres":
			b.Postgres = relationalConnectionURLInCluster(inst, primary, host, tlsOnly)
		case "mysql":
			b.MySQL = relationalConnectionURLInCluster(inst, primary, host, tlsOnly)
		case "mongodb":
			b.MongoDB = relationalConnectionURLInCluster(inst, primary, host, tlsOnly)
		}
	} else {
		switch inst.Type {
		case "postgres":
			b.Postgres = RelationalConnectionURL(spec, inst, primary)
		case "mysql":
			b.MySQL = RelationalConnectionURL(spec, inst, primary)
		case "mongodb":
			b.MongoDB = RelationalConnectionURL(spec, inst, primary)
		}
	}
	ic := connectionBlockAsInstance(b)
	b.Use = relationalUseBlockFiltered(spec, inst, ic, allowed)
	return b
}

func primaryAllowedDatabase(inst ServiceInstance, allowed map[string]struct{}) string {
	for _, name := range DesiredDatabaseNames(inst) {
		if _, ok := allowed[strings.ToLower(name)]; ok {
			return name
		}
	}
	return BootstrapDatabase(inst)
}

func relationalUseBlockFiltered(spec Spec, inst ServiceInstance, ic InstanceConnection, allowed map[string]struct{}) string {
	var lines []string
	for _, name := range DesiredDatabaseNames(inst) {
		ln := strings.ToLower(name)
		if _, ok := allowed[ln]; !ok {
			continue
		}
		u := RelationalConnectionURL(spec, inst, name)
		if u == "" {
			continue
		}
		bootstrap := strings.ToLower(BootstrapDatabase(inst))
		if ln == bootstrap {
			lines = append(lines, fmt.Sprintf("# database %s (bootstrap)", ln), u)
		} else {
			lines = append(lines, fmt.Sprintf("# database %s", ln), u)
		}
	}
	if len(lines) == 0 {
		return ""
	}
	return strings.Join(lines, "\n")
}