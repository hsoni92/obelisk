package peer

import (
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// FederatedInstances returns enabled peer-advertised service rows for gateway catalogs.
func FederatedInstances(spec obelisk.Spec, reg *Registry) []obelisk.ServiceInstance {
	if !obelisk.IsGateway(spec) || reg == nil {
		return nil
	}
	var out []obelisk.ServiceInstance
	for _, ft := range reg.FederatedTargets(spec, 0) {
		out = append(out, ft.Inst)
	}
	return out
}

// AppendFederatedConnections adds gateway-facing URL blocks for advertised peer instances.
func AppendFederatedConnections(spec obelisk.Spec, reg *Registry, base obelisk.Connections) obelisk.Connections {
	if !obelisk.IsGateway(spec) || reg == nil {
		return base
	}
	for _, ft := range reg.FederatedTargets(spec, 0) {
		if !ft.Inst.Enabled {
			continue
		}
		mini := obelisk.Spec{
			Deployment: spec.Deployment,
			Instances:  []obelisk.ServiceInstance{ft.Inst},
		}
		built := obelisk.BuildConnections(mini, nil)
		if len(built.Instances) == 0 {
			continue
		}
		ic := built.Instances[0]
		ic.Origin = "federated"
		ic.PeerID = ft.PeerID
		ic.Reachable = boolPtr(ft.Reachable)
		base.Instances = append(base.Instances, ic)
	}
	if len(base.Instances) > 0 && obelisk.ConnectionEdgeEnabled(spec) {
		base.Notes = base.Notes + " Federated rows use gateway hostnames; TLS is L4 passthrough to the peer (OQ1). Unreachable peers stay listed but are not proxied (OQ5)."
	}
	return base
}

func boolPtr(v bool) *bool { return &v }
