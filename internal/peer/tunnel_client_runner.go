package peer

import (
	"context"
	"strings"
	"sync"
)

var tunnelRunner struct {
	mu      sync.Mutex
	cancel  context.CancelFunc
	lifetime context.Context
	peerID  string
	token   string
	addr    string
}

// BindTunnelLifetime ties the outbound tunnel client to the controller process lifetime.
func BindTunnelLifetime(ctx context.Context) {
	tunnelRunner.mu.Lock()
	tunnelRunner.lifetime = ctx
	tunnelRunner.mu.Unlock()
}

// SyncTunnelClient keeps one outbound yamux session to the gateway after a successful advertise.
func SyncTunnelClient(_ context.Context, peerID, token, gatewayAddr string) {
	peerID = strings.TrimSpace(peerID)
	token = strings.TrimSpace(token)
	gatewayAddr = strings.TrimSpace(gatewayAddr)
	if peerID == "" || token == "" || gatewayAddr == "" {
		return
	}

	tunnelRunner.mu.Lock()
	defer tunnelRunner.mu.Unlock()

	if tunnelRunner.cancel != nil &&
		tunnelRunner.peerID == peerID &&
		tunnelRunner.token == token &&
		tunnelRunner.addr == gatewayAddr {
		return
	}
	if tunnelRunner.cancel != nil {
		tunnelRunner.cancel()
	}

	parent := tunnelRunner.lifetime
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithCancel(parent)
	tunnelRunner.cancel = cancel
	tunnelRunner.peerID = peerID
	tunnelRunner.token = token
	tunnelRunner.addr = gatewayAddr

	client := NewTunnelClient(peerID, token, gatewayAddr, nil)
	go client.Run(ctx)
}