package obelisk

import (
	"strings"
	"testing"
	"time"
)

func TestBuildProjectDiscovery_ScopedDatabases(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "db.example.com")
	spec := DefaultSpec("vps")
	spec.Instances = []ServiceInstance{
		{
			ID: "a", Type: "postgres", Enabled: true,
			Credentials: InstanceCredentials{Username: "u", Password: "p", Database: "default"},
			Databases:   []string{"app2"},
		},
	}
	spec.Projects = []Project{{
		ID:          "prj1",
		Name:        "app",
		InstanceIDs: []string{"postgres/a"},
		InstanceDatabases: map[string][]string{
			"postgres/a": {"app2"},
		},
	}}
	out := BuildProjectDiscovery(spec, spec.Projects[0], nil, time.Now(), ProjectDiscoveryExtras{}, "")
	if len(out.Instances) != 1 {
		t.Fatalf("instances=%d", len(out.Instances))
	}
	ic := out.Instances[0]
	if len(ic.Databases) != 1 || ic.Databases[0].Name != "app2" {
		t.Fatalf("databases=%+v", ic.Databases)
	}
	if !strings.Contains(ic.Postgres, "/app2") {
		t.Fatalf("postgres=%q", ic.Postgres)
	}
	if strings.Contains(ic.Use, "default") {
		t.Fatalf("use should not mention default: %q", ic.Use)
	}
}

func TestValidateProjectDatabaseScopes(t *testing.T) {
	spec := DefaultSpec("vps")
	spec.Instances = []ServiceInstance{
		{ID: "a", Type: "postgres", Enabled: true, Databases: []string{"app"}},
	}
	p := Project{
		ID:          "1",
		Name:        "x",
		InstanceIDs: []string{"postgres/a"},
		InstanceDatabases: map[string][]string{
			"postgres/a": {"app", "ghost"},
		},
	}
	if err := ValidateProjectDatabaseScopes(spec, p, nil); err == nil {
		t.Fatal("expected unknown database error")
	}
	p.InstanceDatabases["postgres/a"] = []string{"app"}
	if err := ValidateProjectDatabaseScopes(spec, p, nil); err != nil {
		t.Fatal(err)
	}
}