package obelisk

import (
	"strings"
	"testing"
	"time"
)

func TestBuildProjectDiscovery_FiltersMembership(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "db.example.com")
	spec := DefaultSpec("vps")
	spec.Instances = []ServiceInstance{
		{ID: "a", Type: "postgres", Enabled: true, Credentials: InstanceCredentials{Username: "u", Password: "p", Database: "d"}},
		{ID: "b", Type: "redis", Enabled: true, Credentials: InstanceCredentials{Password: "r"}},
	}
	spec.Projects = []Project{{
		ID:          "prj1",
		Name:        "app",
		InstanceIDs: []string{"postgres/a"},
	}}
	out := BuildProjectDiscovery(spec, spec.Projects[0], nil, time.Now(), ProjectDiscoveryExtras{}, "")
	if len(out.Instances) != 1 || out.Instances[0].Type != "postgres" {
		t.Fatalf("got %+v", out.Instances)
	}
}

func TestBuildProjectDiscovery_ExposureMember(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "edge.example.com")
	spec := DefaultSpec("vps")
	spec.OpenRouterGateway.Enabled = true
	spec.Projects = []Project{{
		ID:          "app",
		Name:        "app",
		InstanceIDs: []string{ExposureOpenRouterMember},
	}}
	out := BuildProjectDiscovery(spec, spec.Projects[0], nil, time.Now(), ProjectDiscoveryExtras{
		OpenRouterGatewayToken: "gw_secret",
	}, "")
	if len(out.Instances) != 1 || out.Instances[0].Type != "openrouter" {
		t.Fatalf("got %+v", out.Instances)
	}
	if !strings.Contains(out.Instances[0].Use, "gw_secret") {
		t.Fatalf("use=%q", out.Instances[0].Use)
	}
}

func TestBuildProjectDiscovery_FederatedMembership(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "178.105.35.230")
	spec := DefaultSpec("vps")
	spec.Deployment.Role = DeploymentRoleGateway
	fedID := FederatedInstanceID("obelisk-b6cb3a0ebb4e", "plump-ant")
	fed := []ServiceInstance{{
		Type: "qdrant", ID: fedID, Enabled: true,
		Credentials: InstanceCredentials{AccessKey: "secret-key"},
	}}
	mini := Spec{Deployment: spec.Deployment, Instances: fed}
	conns := BuildConnections(mini, nil)
	spec.Projects = []Project{{
		ID:          "prj1",
		Name:        "app",
		InstanceIDs: []string{"qdrant/" + fedID},
	}}
	out := BuildProjectDiscovery(spec, spec.Projects[0], nil, time.Now(), ProjectDiscoveryExtras{}, "", ProjectDiscoveryOptions{
		Connections: &conns,
		Federated:   fed,
	})
	if len(out.Instances) != 1 || out.Instances[0].Type != "qdrant" {
		t.Fatalf("got %+v", out.Instances)
	}
	if out.Instances[0].QdrantHTTP == "" {
		t.Fatalf("missing qdrant url %+v", out.Instances[0])
	}
}

func TestBuildProjectDiscovery_DeploymentKind(t *testing.T) {
	spec := DefaultSpec("vps")
	ref := DeploymentMemberRef("", "speech-west")
	spec.Projects = []Project{{
		ID:          "app",
		Name:        "app",
		InstanceIDs: []string{ref, DeploymentMemberRef("", "speech-east")},
	}}
	out := BuildProjectDiscovery(spec, spec.Projects[0], nil, time.Now(), ProjectDiscoveryExtras{
		Deployments: map[string]DeploymentDiscoveryInfo{
			ref: {
				Ref:       ref,
				ID:        "dep1",
				Name:      "speech-west",
				Kind:      "speech",
				PublicURL: "https://edge.example/speech-west",
			},
			DeploymentMemberRef("", "speech-east"): {
				Ref:       DeploymentMemberRef("", "speech-east"),
				ID:        "dep2",
				Name:      "speech-east",
				Kind:      "speech",
				PublicURL: "https://edge.example/speech-east",
			},
		},
	}, "")
	if len(out.Instances) != 2 {
		t.Fatalf("got %d instances", len(out.Instances))
	}
	for _, ic := range out.Instances {
		if ic.Kind != "speech" || ic.Type != "deployment" {
			t.Fatalf("instance %+v", ic)
		}
	}
	if out.Instances[0].ID == out.Instances[1].ID {
		t.Fatal("expected distinct deployment ids")
	}
}

func TestValidateProjectInstanceRefs(t *testing.T) {
	spec := DefaultSpec("vps")
	spec.Instances = []ServiceInstance{{ID: "x", Type: "redis", Enabled: true}}
	p := Project{Name: "p", ID: "1", InstanceIDs: []string{"redis/x"}}
	if err := ValidateProjectInstanceRefs(spec, p, nil); err != nil {
		t.Fatal(err)
	}
	p.InstanceIDs = []string{"postgres/missing"}
	if err := ValidateProjectInstanceRefs(spec, p, nil); err == nil {
		t.Fatal("expected error")
	}
	p.InstanceIDs = []string{ExposureOpenRouterMember}
	if err := ValidateProjectInstanceRefs(spec, p, nil); err != nil {
		t.Fatal(err)
	}
	fed := []ServiceInstance{{
		Type: "qdrant", ID: "peer-home-plump-ant", Enabled: true,
	}}
	p.InstanceIDs = []string{"qdrant/peer-home-plump-ant"}
	if err := ValidateProjectInstanceRefs(spec, p, fed); err != nil {
		t.Fatal(err)
	}
	if err := ValidateProjectInstanceRefs(spec, p, nil); err == nil {
		t.Fatal("expected error without federated catalog")
	}
}
