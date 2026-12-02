package obelisk

import "strings"

// InstanceInUseProject names a project that references an instance.
type InstanceInUseProject struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ProjectsReferencingInstance lists projects whose membership includes stateKey (type/id).
func ProjectsReferencingInstance(spec Spec, stateKey string) []InstanceInUseProject {
	stateKey = strings.TrimSpace(stateKey)
	if stateKey == "" {
		return nil
	}
	var out []InstanceInUseProject
	for _, p := range spec.Projects {
		for _, ref := range p.InstanceIDs {
			if strings.TrimSpace(ref) == stateKey {
				out = append(out, InstanceInUseProject{ID: p.ID, Name: p.Name})
				break
			}
		}
	}
	return out
}

// InstanceProjectLocked is true when any project references the instance.
func InstanceProjectLocked(spec Spec, inst ServiceInstance) bool {
	return len(ProjectsReferencingInstance(spec, inst.StateKey())) > 0
}

// InstanceDeleteBlocked returns a blocking reason: "projects", "locked", or "".
func InstanceDeleteBlocked(spec Spec, inst ServiceInstance) string {
	if InstanceProjectLocked(spec, inst) {
		return "projects"
	}
	if inst.Locked {
		return "locked"
	}
	return ""
}