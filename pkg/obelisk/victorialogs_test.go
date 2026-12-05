package obelisk

import "testing"

func TestDesiredLogTenantsBootstrap(t *testing.T) {
	inst := ServiceInstance{
		Type: "victorialogs",
		LogTenants: []LogTenant{
			{Name: "app", AccountID: 1, ProjectID: 2},
		},
	}
	got := DesiredLogTenants(inst)
	if len(got) != 2 || got[0].Name != "default" || got[1].Name != "app" {
		t.Fatalf("tenants=%+v", got)
	}
}

func TestValidateProjectLogTenantScopes(t *testing.T) {
	spec := Spec{
		Instances: []ServiceInstance{{
			ID:   "main",
			Type: "victorialogs",
			LogTenants: []LogTenant{
				{Name: "app", AccountID: 1, ProjectID: 0},
			},
		}},
	}
	p := Project{
		InstanceIDs: []string{"victorialogs/main"},
		InstanceLogTenants: map[string][]string{
			"victorialogs/main": {"app"},
		},
	}
	if err := ValidateProjectLogTenantScopes(spec, p, nil); err != nil {
		t.Fatal(err)
	}
	p.InstanceLogTenants["victorialogs/main"] = []string{"missing"}
	if err := ValidateProjectLogTenantScopes(spec, p, nil); err == nil {
		t.Fatal("expected unknown tenant error")
	}
}