package peer

import (
	"context"
	"sync"
)

// IdentityUpdateInfo captures a peer's current release build and any active update Job.
type IdentityUpdateInfo struct {
	InstalledBuild    int
	LatestBuild       int
	UpdateAvailable   bool
	UpdatePhase       string
	UpdateTargetBuild int
	UpdateError       string
}

var (
	hooksMu              sync.RWMutex
	identityUpdateHook   func() IdentityUpdateInfo
	updateCommandHandler func(ctx context.Context, targetBuild int)
)

// SetIdentityUpdateHook registers a callback used by CollectIdentity to attach
// the appliance's installed build and update Job state.
func SetIdentityUpdateHook(fn func() IdentityUpdateInfo) {
	hooksMu.Lock()
	identityUpdateHook = fn
	hooksMu.Unlock()
}

func getIdentityUpdateInfo() (IdentityUpdateInfo, bool) {
	hooksMu.RLock()
	fn := identityUpdateHook
	hooksMu.RUnlock()
	if fn == nil {
		return IdentityUpdateInfo{}, false
	}
	return fn(), true
}

// SetUpdateCommandHandler registers the callback executed when the gateway returns
// a non-zero DesiredUpdateBuild in an authenticated AdvertiseResponse.
func SetUpdateCommandHandler(fn func(ctx context.Context, targetBuild int)) {
	hooksMu.Lock()
	updateCommandHandler = fn
	hooksMu.Unlock()
}

func getUpdateCommandHandler() func(ctx context.Context, targetBuild int) {
	hooksMu.RLock()
	fn := updateCommandHandler
	hooksMu.RUnlock()
	return fn
}
