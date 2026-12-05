package obelisk

import "strings"

// KnownProjectInstanceRefs returns type/id keys for local spec instances and optional
// gateway federated catalog rows (peer-advertised; not persisted in obelisk.yaml).
func KnownProjectInstanceRefs(spec Spec, federated []ServiceInstance) map[string]bool {
	known := map[string]bool{}
	for _, inst := range spec.Instances {
		known[inst.StateKey()] = true
		known[inst.Type+"/"+inst.ID] = true
	}
	for _, inst := range federated {
		known[inst.StateKey()] = true
		known[inst.Type+"/"+inst.ID] = true
	}
	return known
}

// LookupProjectInstance finds a local yaml instance or a federated catalog row.
func LookupProjectInstance(spec Spec, typ, id string, federated []ServiceInstance) (ServiceInstance, bool) {
	if inst, _, ok := FindInstanceByTypeAndID(&spec, typ, id); ok {
		return inst, true
	}
	typ = strings.TrimSpace(typ)
	id = strings.TrimSpace(id)
	for _, inst := range federated {
		if inst.Type == typ && inst.ID == id {
			return inst, true
		}
	}
	return ServiceInstance{}, false
}