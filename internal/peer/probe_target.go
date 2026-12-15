package peer

import (
	"net"
	"strings"
)

// GatewayCanProbeHost reports whether a gateway should TCP-probe tailnetHost.
// Peers sometimes advertise an in-cluster Kubernetes pod name (os.Hostname() inside
// the controller pod). That name is not reachable from a remote gateway and probing
// it produces false "degraded" readings while heartbeats are healthy.
func GatewayCanProbeHost(tailnetHost string) bool {
	host := strings.TrimSpace(tailnetHost)
	if host == "" {
		return false
	}
	if net.ParseIP(host) != nil {
		return true
	}
	lower := strings.ToLower(host)
	if strings.HasSuffix(lower, ".ts.net") || strings.HasSuffix(lower, ".ts.net.") {
		return true
	}
	if strings.HasSuffix(lower, ".svc.cluster.local") || strings.HasSuffix(lower, ".svc") {
		return false
	}
	if strings.HasPrefix(host, "obelisk-controller-") {
		return false
	}
	return true
}