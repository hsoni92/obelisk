package obelisk

import "testing"

func TestProjectsReferencingInstance(t *testing.T) {
	spec := DefaultSpec("local")
	spec.Instances = []ServiceInstance{
		{ID: "a", Type: "postgres", Enabled: true},
		{ID: "b", Type: "redis", Enabled: true},
	}
	spec.Projects = []Project{
		{ID: "p1", Name: "web", InstanceIDs: []string{"postgres/a", "redis/b"}},
		{ID: "p2", Name: "analytics", InstanceIDs: []string{"postgres/a"}},
	}
	got := ProjectsReferencingInstance(spec, "postgres/a")
	if len(got) != 2 {
		t.Fatalf("got %d projects", len(got))
	}
	if InstanceDeleteBlocked(spec, spec.Instances[0]) != "projects" {
		t.Fatal(InstanceDeleteBlocked(spec, spec.Instances[0]))
	}
	spec.Instances[0].Locked = true
	if InstanceDeleteBlocked(spec, spec.Instances[0]) != "projects" {
		t.Fatal("project membership should dominate")
	}
	spec.Projects = nil
	if InstanceDeleteBlocked(spec, spec.Instances[0]) != "locked" {
		t.Fatal(InstanceDeleteBlocked(spec, spec.Instances[0]))
	}
	spec.Instances[0].Locked = false
	if InstanceDeleteBlocked(spec, spec.Instances[0]) != "" {
		t.Fatal(InstanceDeleteBlocked(spec, spec.Instances[0]))
	}
}