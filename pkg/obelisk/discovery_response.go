package obelisk

import (
	"strings"
	"time"
)

// ProjectDiscovery is the GET /discover/v1/projects/{id} JSON body.
type ProjectDiscovery struct {
	SchemaVersion int `json:"schema_version"`
	Project       struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"project"`
	Profile    string               `json:"profile"`
	ObservedAt string               `json:"observed_at"`
	Notes      string               `json:"notes,omitempty"`
	Instances  []InstanceConnection `json:"instances"`
}

// ProjectDiscoveryOptions supplies optional gateway federation inputs for discovery.
type ProjectDiscoveryOptions struct {
	// Connections, when set, is used instead of BuildConnections(spec, states) alone.
	Connections *Connections
	// Federated holds peer-advertised instances for database/tenant scoping lookups.
	Federated []ServiceInstance
}

// BuildProjectDiscovery filters connection output to project membership.
// audience may be ConnectionAudienceInCluster to promote in-cluster URLs to the top level.
func BuildProjectDiscovery(
	spec Spec,
	p Project,
	states map[string]string,
	observedAt time.Time,
	extras ProjectDiscoveryExtras,
	audience string,
	opts ...ProjectDiscoveryOptions,
) ProjectDiscovery {
	var o ProjectDiscoveryOptions
	if len(opts) > 0 {
		o = opts[0]
	}
	var full Connections
	if o.Connections != nil {
		full = *o.Connections
	} else {
		full = BuildConnections(spec, states)
	}
	want := ProjectInstanceSet(p)
	var inst []InstanceConnection
	for _, ic := range full.Instances {
		key := ic.Type + "/" + ic.ID
		if !want[key] {
			continue
		}
		if states != nil {
			if st := states[key]; st != "" {
				_ = st // reserved for future state field on InstanceConnection
			}
		}
		if allowed, scoped := ProjectDatabaseAllowlist(p, key); scoped {
			if dbInst, ok := LookupProjectInstance(spec, ic.Type, ic.ID, o.Federated); ok {
				ic = ScopeInstanceConnection(spec, dbInst, ic, allowed)
			}
		}
		if allowed, scoped := ProjectLogTenantAllowlist(p, key); scoped {
			if vlInst, ok := LookupProjectInstance(spec, ic.Type, ic.ID, o.Federated); ok {
				ic = ScopeInstanceLogTenants(spec, vlInst, ic, allowed)
			}
		}
		inst = append(inst, InstanceConnectionForAudience(ic, audience))
	}
	for _, ref := range p.InstanceIDs {
		if !want[ref] {
			continue
		}
		if IsExposureMemberRef(ref) {
			if ic, ok := buildExposureConnection(ref, extras); ok {
				inst = append(inst, InstanceConnectionForAudience(ic, audience))
			}
			continue
		}
		if IsDeploymentMemberRef(ref) {
			if info, ok := extras.Deployments[ref]; ok {
				if ic, ok := buildDeploymentConnection(info); ok {
					inst = append(inst, InstanceConnectionForAudience(ic, audience))
				}
			}
		}
	}
	var out ProjectDiscovery
	out.SchemaVersion = 1
	out.Project.ID = p.ID
	out.Project.Name = p.Name
	out.Profile = spec.Deployment.Profile
	if observedAt.IsZero() {
		observedAt = time.Now().UTC()
	}
	out.ObservedAt = observedAt.UTC().Format(time.RFC3339)
	out.Notes = full.Notes
	if strings.EqualFold(strings.TrimSpace(audience), ConnectionAudienceInCluster) && full.InClusterNotes != "" {
		out.Notes = full.InClusterNotes
	}
	if len(inst) == 0 && len(p.InstanceIDs) > 0 {
		if out.Notes != "" {
			out.Notes += " "
		}
		out.Notes += "No enabled instances in this project; check Services."
	}
	out.Instances = inst
	return out
}
