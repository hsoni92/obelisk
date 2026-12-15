package peer

import "sync"

var (
	defaultHubMu sync.RWMutex
	defaultHub   *TunnelHub
)

// SetDefaultTunnelHub registers the process-wide gateway tunnel hub for federation resolve.
func SetDefaultTunnelHub(h *TunnelHub) {
	defaultHubMu.Lock()
	defaultHub = h
	defaultHubMu.Unlock()
}

// DefaultTunnelHub returns the gateway tunnel hub when running in the controller process.
func DefaultTunnelHub() *TunnelHub {
	defaultHubMu.RLock()
	defer defaultHubMu.RUnlock()
	return defaultHub
}