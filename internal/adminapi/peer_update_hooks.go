package adminapi

import (
	"context"
	"fmt"
	"time"

	"github.com/hsoni92/obelisk/internal/peer"
)

// registerPeerUpdateHooks connects the peer advertiser to this appliance's
// release check and in-cluster update Job runner.
func (s *Server) registerPeerUpdateHooks() {
	peer.SetIdentityUpdateHook(func() peer.IdentityUpdateInfo {
		st := s.checkUpdate(false)
		info := peer.IdentityUpdateInfo{
			InstalledBuild:  st.InstalledBuild,
			LatestBuild:     st.LatestBuild,
			UpdateAvailable: st.UpdateAvailable,
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if apply := currentUpdateApply(ctx); apply != nil {
			info.UpdatePhase = apply.Phase
			info.UpdateTargetBuild = apply.TargetBuild
			info.UpdateError = apply.LogTail
		}
		return info
	})

	peer.SetUpdateCommandHandler(func(parent context.Context, targetBuild int) {
		ctx, cancel := context.WithTimeout(parent, 30*time.Second)
		defer cancel()
		st := s.checkUpdate(false)
		// Guard against redundant or downgrade commands from a stale registry entry.
		if st.InstalledBuild >= targetBuild {
			return
		}
		name, err := startUpdateJob(ctx, s.HelmRoot, targetBuild)
		if err != nil {
			s.recordAudit("Peer update", "failed", fmt.Sprintf("Gateway-requested update to build %d failed: %v", targetBuild, err))
			return
		}
		s.recordAudit("Peer update", "started", fmt.Sprintf("Gateway-requested update: build %d → %d (%s)", st.InstalledBuild, targetBuild, name))
	})
}
