package obelisk

import (
	"fmt"
	"os"
	"strings"
)

// InstanceAdminUISettings controls whether a service web console is reachable on the HTTP edge.
type InstanceAdminUISettings struct {
	EdgeEnabled *bool `yaml:"edge_enabled,omitempty" json:"edge_enabled,omitempty"`
}

// InstanceAdminUIView is API metadata for Services UI (open-in-new-tab, configure toggle).
type InstanceAdminUIView struct {
	Available    bool   `json:"available"`
	EdgeEnabled  bool   `json:"edge_enabled"`
	PublicURL    string `json:"public_url,omitempty"`
	InClusterURL string `json:"in_cluster_url,omitempty"`
}

type adminUICapability struct {
	Port int
	// primary: Kong HTTP edge for the type is the console; console: separate upstream port (e.g. RustFS).
	Kind string
}

var adminUICapableTypes = map[string]adminUICapability{
	"forgejo":      {Port: 3000, Kind: "primary"},
	"silverbullet": {Port: 3000, Kind: "primary"},
	"searxng":      {Port: 8080, Kind: "primary"},
	"browserless": {Port: 3000, Kind: "primary"},
	"lightpanda":  {Port: 9222, Kind: "primary"},
	"opensandbox": {Port: 8080, Kind: "primary"},
	"qdrant":      {Port: 6333, Kind: "primary"},
	"redpanda":    {Port: 8081, Kind: "primary"},
	"rustfs":      {Port: 9001, Kind: "console"},
}

// ServiceTypeHasAdminUI reports types with an operator-facing HTTP dashboard.
func ServiceTypeHasAdminUI(typ string) bool {
	_, ok := adminUICapableTypes[strings.ToLower(strings.TrimSpace(typ))]
	return ok
}

// AdminUIUpstreamPort is the in-cluster port for the admin console when present.
func AdminUIUpstreamPort(typ string) (int, bool) {
	c, ok := adminUICapableTypes[strings.ToLower(strings.TrimSpace(typ))]
	if !ok {
		return 0, false
	}
	return c.Port, true
}

// HTTPEdgeRequiresAdminUIEnabled is true when the Kong HTTP data route should be omitted unless admin UI is on.
func HTTPEdgeRequiresAdminUIEnabled(typ string) bool {
	c, ok := adminUICapableTypes[strings.ToLower(strings.TrimSpace(typ))]
	if !ok {
		return false
	}
	return c.Kind == "primary"
}

// AdminUIEdgeEnabled is the effective exposure flag for consoles on the HTTP edge.
func AdminUIEdgeEnabled(inst ServiceInstance) bool {
	if !ServiceTypeHasAdminUI(inst.Type) {
		return false
	}
	if inst.AdminUI.EdgeEnabled != nil {
		return *inst.AdminUI.EdgeEnabled
	}
	return true
}

// BuildInstanceAdminUIView returns URLs for the admin console when the instance is enabled.
func BuildInstanceAdminUIView(spec Spec, inst ServiceInstance) InstanceAdminUIView {
	port, ok := AdminUIUpstreamPort(inst.Type)
	if !ok || !inst.Enabled {
		return InstanceAdminUIView{Available: false}
	}
	edge := AdminUIEdgeEnabled(inst)
	view := InstanceAdminUIView{
		Available:   true,
		EdgeEnabled: edge,
		InClusterURL: fmt.Sprintf("http://%s:%d/", inst.ReleaseName(), port),
	}
	if edge && ConnectionEdgeEnabled(spec) && VPSEdge(spec) {
		view.PublicURL = AdminUIPublicURL(inst)
	}
	return view
}

// AdminUIPublicURL is the browser-facing console URL on the HTTP edge when exposed.
func AdminUIPublicURL(inst ServiceInstance) string {
	if inst.Type == "rustfs" {
		host := rustfsConsoleEdgeHost(inst)
		if host == "" {
			return ""
		}
		return publicHTTPEdgeURLForHost(host)
	}
	return PublicHTTPEdgeURL(inst)
}

func rustfsConsoleEdgeHost(inst ServiceInstance) string {
	if inst.Type != "rustfs" || inst.ID == "" {
		return ""
	}
	return fmt.Sprintf("console-s3-%s.%s", inst.ID, PublicEdgeBaseDomain())
}

// KongAdminUIEdgeHosts lists virtual hosts for a gated console route (RustFS console today).
func KongAdminUIEdgeHosts(inst ServiceInstance) []string {
	if inst.Type == "rustfs" {
		h := rustfsConsoleEdgeHost(inst)
		if h == "" {
			return nil
		}
		return []string{h}
	}
	return KongEdgeHosts(inst)
}

// KongAdminUIRouteServiceName is the Kong service name for an admin console route.
func KongAdminUIRouteServiceName(inst ServiceInstance) string {
	return fmt.Sprintf("route-admin-%s-%s", inst.Type, inst.ID)
}

func publicHTTPEdgeURLForHost(host string) string {
	if host == "" {
		return ""
	}
	if p := strings.TrimSpace(os.Getenv("OBELISK_HTTP_PORT")); p != "" {
		return fmt.Sprintf("http://%s:%s/", host, p)
	}
	return fmt.Sprintf("http://%s:%s/", host, AdminHTTPPortString())
}