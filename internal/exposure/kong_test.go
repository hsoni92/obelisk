package exposure

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
	"gopkg.in/yaml.v3"
)

const kongBaseFixture = `_format_version: "3.0"
_transform: true
services:
  - name: admin-api
    url: http://obelisk-controller:8080
    routes:
      - name: admin-api
        paths: ["/api"]
        strip_path: false
  - name: rustfs-s3
    url: http://obelisk-rustfs:9000
    routes:
      - name: rustfs-s3
        paths: ["/s3"]
`

func TestMergeRustFSRoutes_DisabledRemovesRoute(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "default", Type: "rustfs", Enabled: false,
	}}
	out, err := mergeRustFSRoutes([]byte(kongBaseFixture), spec)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if strings.Contains(s, "rustfs-s3") {
		t.Fatalf("expected rustfs route removed, got:\n%s", s)
	}
}

func TestMergeRustFSRoutes_EnabledAddsRoute(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "default", Type: "rustfs", Enabled: true,
	}}
	base := `_format_version: "3.0"
_transform: true
services:
  - name: admin-api
    url: http://obelisk-controller:8080
    routes:
      - name: admin-api
        paths: ["/api"]
`
	out, err := mergeRustFSRoutes([]byte(base), spec)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if !strings.Contains(s, "url: http://obelisk-rustfs:9000") {
		t.Fatalf("missing rustfs upstream:\n%s", s)
	}
	if !strings.Contains(s, "s3-default.") {
		t.Fatalf("missing rustfs virtual host:\n%s", s)
	}
	if !strings.Contains(s, "preserve_host: true") {
		t.Fatalf("missing preserve_host:\n%s", s)
	}
}

func TestMergeInstanceRoutes_PreservesGatewayStreamingAndTimeouts(t *testing.T) {
	base, err := os.ReadFile(filepath.Join("..", "..", "deploy", "helm", "platform", "files", "kong-dbless.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	out, err := mergeInstanceRoutes(base, obelisk.DefaultSpec("vps"), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	var doc kongDeclarative
	if err := yaml.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	var svc *kongService
	for i := range doc.Services {
		if doc.Services[i].Name == "openrouter-gateway" {
			svc = &doc.Services[i]
		}
	}
	if svc == nil {
		t.Fatalf("openrouter-gateway service missing:\n%s", out)
	}
	if svc.ReadTimeout != 600000 || svc.WriteTimeout != 600000 {
		t.Fatalf("gateway timeouts dropped: read=%d write=%d", svc.ReadTimeout, svc.WriteTimeout)
	}
	found := map[string]bool{}
	for _, r := range svc.Routes {
		if r.RequestBuffering == nil || *r.RequestBuffering || r.ResponseBuffering == nil || *r.ResponseBuffering {
			t.Fatalf("route %s must disable request/response buffering: %+v", r.Name, r)
		}
		if r.Name == "openrouter" && (r.StripPath == nil || !*r.StripPath) {
			t.Fatalf("openrouter route must strip public path prefixes: %+v", r)
		}
		if r.Name == "openrouter-v1" && (r.StripPath == nil || *r.StripPath) {
			t.Fatalf("openrouter-v1 route must keep /v1: %+v", r)
		}
		found[r.Name] = true
	}
	if !found["openrouter"] || !found["openrouter-v1"] {
		t.Fatalf("gateway routes missing: %v", found)
	}
	changed := strings.Replace(string(out), "response_buffering: false", "response_buffering: true", 1)
	if kongYAMLSemanticallyEqual(out, []byte(changed)) {
		t.Fatal("semantic equality must notice buffering changes")
	}
}

func TestKongYAMLSemanticallyEqual_IgnoresFormatting(t *testing.T) {
	a := `services:
  - name: admin-api
    url: http://obelisk-controller:8080
    routes:
      - name: admin-api
        paths: ["/api"]
`
	b := "services:\n  - name: admin-api\n    url: http://obelisk-controller:8080\n    routes:\n      - {name: admin-api, paths: [/api]}\n"
	if !kongYAMLSemanticallyEqual([]byte(a), []byte(b)) {
		t.Fatal("expected semantic equality")
	}
}

func TestMergeRustFSRoutes_NonDefaultInstancePath(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "iarchive01", Type: "rustfs", Enabled: true,
	}}
	out, err := mergeRustFSRoutes([]byte(`_format_version: "3.0"
_transform: true
services: []
`), spec)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if !strings.Contains(s, "obelisk-rustfs-iarchive01:9000") {
		t.Fatalf("missing release-specific upstream:\n%s", s)
	}
	if !strings.Contains(s, "s3-iarchive01.") {
		t.Fatalf("missing instance host:\n%s", s)
	}
}

func TestMergeRustFSRoutes_AutoIDPath(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "ia1b2c3d4e5f", Type: "rustfs", Enabled: true,
	}}
	out, err := mergeRustFSRoutes([]byte(`_format_version: "3.0"
_transform: true
services: []
`), spec)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if !strings.Contains(s, "s3-ia1b2c3d4e5f.") {
		t.Fatalf("expected id in host:\n%s", s)
	}
	if !strings.Contains(s, "route-rustfs-ia1b2c3d4e5f") {
		t.Fatalf("expected route service name:\n%s", s)
	}
}

func TestMergeInstanceRoutes_NoNativeTCPInKong(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "vps.example.com")
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "pqr", Type: "redis", Enabled: true,
	}}
	out, err := mergeInstanceRoutes([]byte(`_format_version: "3.0"
_transform: true
services: []
`), spec, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if strings.Contains(s, "route-tcp-redis-pqr") {
		t.Fatalf("native redis must use nginx edge, not Kong stream:\n%s", s)
	}
}

func TestMergeInstanceRoutes_MempalaceMCPProbeReturns405(t *testing.T) {
	t.Setenv("OBELISK_PUBLIC_HOST", "vps.example.com")
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "sleek-ox", Type: "mempalace", Enabled: true,
	}}
	out, err := mergeInstanceRoutes([]byte(`_format_version: "3.0"
_transform: true
services: []
`), spec, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	var doc kongDeclarative
	if err := yaml.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	var svc *kongService
	for i := range doc.Services {
		if doc.Services[i].Name == "route-mempalace-sleek-ox" {
			svc = &doc.Services[i]
		}
	}
	if svc == nil {
		t.Fatalf("mempalace service missing:\n%s", out)
	}
	var probe, generic *kongRoute
	for i := range svc.Routes {
		switch svc.Routes[i].Name {
		case "route-mempalace-sleek-ox-mcp-probe":
			probe = &svc.Routes[i]
		case "route-mempalace-sleek-ox":
			generic = &svc.Routes[i]
		}
	}
	if probe == nil || generic == nil {
		t.Fatalf("expected probe and generic routes on the mempalace service:\n%s", out)
	}
	if !stringSliceEqual(probe.Paths, []string{"~/mcp$"}) {
		t.Fatalf("probe must match exactly /mcp, got %v", probe.Paths)
	}
	if !stringSliceEqual(probe.Methods, []string{"GET", "DELETE"}) {
		t.Fatalf("probe must only match GET/DELETE, got %v", probe.Methods)
	}
	if len(generic.Methods) != 0 {
		t.Fatalf("generic route must keep all methods so POST reaches MemPalace, got %v", generic.Methods)
	}
	names := map[string]map[string]any{}
	for _, p := range probe.Plugins {
		names[p.Name] = p.Config
	}
	if names["request-termination"]["status_code"] != 405 {
		t.Fatalf("probe must terminate with 405, got %v", names["request-termination"])
	}
	if names["response-transformer"] == nil {
		t.Fatalf("probe must add the Allow header via response-transformer")
	}
}

func TestKongHTTPServiceForInstance_LightpandaRewritesHost(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Instances = []obelisk.ServiceInstance{{
		ID: "crazy-tern", Type: "lightpanda", Enabled: true,
	}}
	out, err := mergeInstanceRoutes([]byte(`_format_version: "3.0"
_transform: true
services: []
`), spec, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	var doc kongDeclarative
	if err := yaml.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	var svc *kongService
	for i := range doc.Services {
		if doc.Services[i].Name == "route-lightpanda-crazy-tern" {
			svc = &doc.Services[i]
		}
	}
	if svc == nil {
		t.Fatalf("lightpanda service missing:\n%s", out)
	}
	if len(svc.Plugins) != 1 || svc.Plugins[0].Name != "request-transformer" {
		t.Fatalf("expected request-transformer plugin, got %+v", svc.Plugins)
	}
	if !strings.Contains(string(out), "Host:localhost:9222") {
		t.Fatalf("expected Host:localhost:9222 rewrite, got:\n%s", string(out))
	}
}
