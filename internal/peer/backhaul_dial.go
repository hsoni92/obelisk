package peer

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const nativeEdgeStreamPort = 8443

// HTTPBackhaulDialTarget is the TCP address the peer opens when the gateway
// forwards a yamux stream for HTTP/Kong traffic.
func HTTPBackhaulDialTarget(namespace string, httpPort int) string {
	if custom := strings.TrimSpace(os.Getenv("OBELISK_HTTP_BACKHAUL_DIAL")); custom != "" {
		return custom
	}
	if namespace == "" {
		namespace = "obelisk"
	}
	if httpPort <= 0 {
		httpPort = obelisk.AdminHTTPPort()
	}
	return fmt.Sprintf("obelisk-kong.%s.svc.cluster.local:%d", namespace, httpPort)
}

// NativeBackhaulDialTarget is the TCP address for L4 native-edge forwarding on the peer.
func NativeBackhaulDialTarget(namespace string) string {
	if custom := strings.TrimSpace(os.Getenv("OBELISK_NATIVE_BACKHAUL_DIAL")); custom != "" {
		return custom
	}
	if namespace == "" {
		namespace = "obelisk"
	}
	return fmt.Sprintf("obelisk-native-edge.%s.svc.cluster.local:%d", namespace, nativeEdgeStreamPort)
}

// ControllerServiceHost is the in-cluster DNS name of the gateway controller Service.
func ControllerServiceHost(namespace string) string {
	if namespace == "" {
		namespace = "obelisk"
	}
	return fmt.Sprintf("obelisk-controller.%s.svc.cluster.local", namespace)
}

// GatewayTunnelDialAddr is the host:port local peers use for outbound yamux (public by default).
func GatewayTunnelDialAddr() string {
	if v := strings.TrimSpace(os.Getenv("OBELISK_TUNNEL_PUBLIC_ADDR")); v != "" {
		return v
	}
	host := strings.TrimSpace(os.Getenv("OBELISK_PUBLIC_HOST"))
	if host == "" {
		host = strings.TrimSpace(obelisk.PublicHost())
	}
	port := 7443
	if p := strings.TrimSpace(os.Getenv("OBELISK_TUNNEL_PORT")); p != "" {
		if n, err := strconv.Atoi(p); err == nil && n > 0 {
			port = n
		}
	}
	if strings.Contains(host, ":") {
		return host
	}
	return fmt.Sprintf("%s:%d", host, port)
}