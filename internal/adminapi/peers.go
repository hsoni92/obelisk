package adminapi

import (
	"encoding/json"
	"net"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/peer"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type peerResignRequest struct {
	PeerID       string `json:"peer_id"`
	PairingNonce string `json:"pairing_nonce,omitempty"`
}

func (s *Server) handlePeerResign(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !obelisk.IsGateway(spec) {
		http.Error(w, "not a gateway appliance", http.StatusForbidden)
		return
	}
	var req peerResignRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	peerID := strings.TrimSpace(req.PeerID)
	if peerID == "" {
		http.Error(w, "peer_id required", http.StatusBadRequest)
		return
	}
	bearer := ""
	if h := r.Header.Get("Authorization"); strings.HasPrefix(strings.ToLower(h), "bearer ") {
		bearer = strings.TrimSpace(h[7:])
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	removeErr := reg.RemovePeerWithToken(peerID, bearer)
	if removeErr != nil && bearer == "" {
		// A local withdrawing a request that was never approved has no token yet.
		removeErr = reg.RemovePending(peerID, req.PairingNonce)
	}
	if err := removeErr; err != nil {
		if strings.Contains(err.Error(), "not found") {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}
	rec := s.reconciler(cfg)
	_ = rec.ReconcileExposurePeers(r.Context(), cfg)
	writeJSON(w, map[string]any{"ok": true, "peer_id": peerID})
}

func (s *Server) handlePeerAdvertise(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !obelisk.IsGateway(spec) {
		http.Error(w, "not a gateway appliance", http.StatusForbidden)
		return
	}
	var req peer.AdvertiseRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if strings.EqualFold(strings.TrimSpace(req.DeploymentRole), obelisk.DeploymentRoleGateway) {
		http.Error(w, "gateway appliances cannot register as peers (OQ3)", http.StatusBadRequest)
		return
	}
	bearer := ""
	if h := r.Header.Get("Authorization"); strings.HasPrefix(strings.ToLower(h), "bearer ") {
		bearer = strings.TrimSpace(h[7:])
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	autoAdmit := obelisk.PeerGatewayAutoAdmit(spec)
	resp, err := reg.ApplyAdvertisementFrom(req, bearer, autoAdmit, remoteHost(r))
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}
	if resp.Accepted {
		resp.EdgeBaseDomain = obelisk.PublicEdgeBaseDomain()
		resp.TunnelGateway = peer.GatewayTunnelDialAddr()
		if s.TunnelHub != nil && s.TunnelHub.IsConnected(strings.TrimSpace(req.PeerID)) {
			if rec, ok := reg.Peer(strings.TrimSpace(req.PeerID)); ok {
				_ = s.TunnelHub.EnsurePeerBackhaulForwarders(rec)
			}
		}
		rec := s.reconciler(cfg)
		_ = rec.ReconcileExposurePeers(r.Context(), cfg)
	}
	writeJSON(w, resp)
}

func (s *Server) handleDeletePeer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		http.Error(w, "peer id required", http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !obelisk.IsGateway(spec) {
		http.Error(w, "not a gateway appliance", http.StatusForbidden)
		return
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := reg.RemovePeer(id); err != nil {
		if strings.Contains(err.Error(), "not found") {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	rec := s.reconciler(cfg)
	_ = rec.ReconcileExposurePeers(r.Context(), cfg)
	writeJSON(w, map[string]any{"ok": true, "peer_id": id})
}

func (s *Server) handleAdmitPeer(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		http.Error(w, "peer id required", http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !obelisk.IsGateway(spec) {
		http.Error(w, "not a gateway appliance", http.StatusForbidden)
		return
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := reg.ApprovePeer(id); err != nil {
		code := http.StatusBadRequest
		if strings.Contains(err.Error(), "not found") {
			code = http.StatusNotFound
		}
		http.Error(w, err.Error(), code)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "peer_id": id})
}

func (s *Server) handleDenyPeer(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		http.Error(w, "peer id required", http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !obelisk.IsGateway(spec) {
		http.Error(w, "not a gateway appliance", http.StatusForbidden)
		return
	}
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := reg.DenyPeer(id); err != nil {
		code := http.StatusBadRequest
		if strings.Contains(err.Error(), "not found") {
			code = http.StatusNotFound
		}
		http.Error(w, err.Error(), code)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "peer_id": id})
}

// remoteHost is the caller's IP as seen by this server.
func remoteHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return strings.TrimSpace(r.RemoteAddr)
	}
	return host
}

func (s *Server) handleListPeers(w http.ResponseWriter, r *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	reg, err := peer.LoadRegistry(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	peers := reg.ListPeers()
	if s.TunnelHub != nil {
		for i := range peers {
			peers[i].TunnelConnected = s.TunnelHub.IsConnected(peers[i].ID)
		}
	}
	writeJSON(w, map[string]any{"peers": peers, "pairing_requests": reg.ListPairingRequests()})
}
