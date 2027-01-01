package adminapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/credentials"
	"github.com/hsoni92/obelisk/internal/deployments"
	"github.com/hsoni92/obelisk/internal/peer"
	"github.com/hsoni92/obelisk/internal/vault"
)

func (s *Server) deploymentsManager() (*deployments.Manager, error) {
	var initErr error
	s.deploymentsOnce.Do(func() {
		dir := filepath.Dir(s.ConfigPath)
		if dir == "" || dir == "." {
			dir = os.TempDir()
		}
		store, err := deployments.NewStore(filepath.Join(dir, "deployments.json"))
		if err != nil {
			initErr = err
			return
		}
		s.deploymentsMgr = deployments.NewManager(
			store,
			deployments.NewRegistryClient(),
			&deployments.CLIDockerRunner{},
			s.resolveDeploymentSecret,
		)
	})
	if initErr != nil {
		return nil, initErr
	}
	if s.deploymentsMgr == nil {
		return nil, errors.New("deployments manager unavailable")
	}
	return s.deploymentsMgr, nil
}

func (s *Server) deploymentMetricsStore() *deployments.MetricsStore {
	dir := filepath.Dir(s.ConfigPath)
	if dir == "" || dir == "." {
		dir = os.TempDir()
	}
	return deployments.NewMetricsStore(filepath.Join(dir, "deployment-metrics"))
}

// sampleDeploymentMetricsOnce collects a single CPU/mem/disk/uptime snapshot for all running deployments.
func (s *Server) sampleDeploymentMetricsOnce(ctx context.Context) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		return
	}
	deps := mgr.Store.ListDeployments()
	idByContainer := make(map[string]string, len(deps))
	var containerIDs []string
	for _, d := range deps {
		if d.ContainerID == "" || d.Status == deployments.StatusStopped {
			continue
		}
		idByContainer[d.ContainerID] = d.ID
		containerIDs = append(containerIDs, d.ContainerID)
	}
	if len(containerIDs) == 0 {
		return
	}
	sampleCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	snaps := deployments.CollectDockerMetrics(sampleCtx, containerIDs)
	mstore := s.deploymentMetricsStore()
	now := time.Now().UTC().Unix()
	for cid, snap := range snaps {
		depID, ok := idByContainer[cid]
		if !ok {
			continue
		}
		_ = mstore.Record(depID, deployments.MetricSample{
			Timestamp:  now,
			CPUPercent: snap.CPUPercent,
			MemUsedMB:  snap.MemUsedMB,
			MemLimitMB: snap.MemLimitMB,
			MemPercent: snap.MemPercent,
			DiskUsedMB: snap.DiskUsedMB,
			UptimeSec:  snap.UptimeSec,
		})
	}
}

// RunDeploymentReaper keeps crash-looping and leaked deployment containers in
// check until ctx is cancelled, and periodically samples container metrics.
func (s *Server) RunDeploymentReaper(ctx context.Context) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		return
	}
	go func() {
		s.sampleDeploymentMetricsOnce(ctx)
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.sampleDeploymentMetricsOnce(ctx)
			}
		}
	}()
	go mgr.StartHibernateLoop(ctx, deployments.DefaultHibernateSweepInterval)
	mgr.StartReaper(ctx, deployments.DefaultReapInterval)
}

func (s *Server) resolveDeploymentSecret(ctx context.Context, ref string) (string, error) {
	parsed, err := deployments.ParseVaultSecretRef(ref)
	if err != nil {
		return "", err
	}
	store, err := s.vaultStore()
	if err != nil {
		return "", err
	}
	sec, err := store.GetSecret(ctx, parsed.Project, parsed.Env, parsed.Name)
	if err != nil {
		if errors.Is(err, vault.ErrNotFound) {
			return "", fmt.Errorf("vault secret not found: %s", ref)
		}
		if errors.Is(err, vault.ErrLocked) {
			return "", fmt.Errorf("vault locked: unlock blueprint to resolve %s", ref)
		}
		return "", err
	}
	return sec.Value, nil
}

func writeDeployJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) handleListRegistries(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	regs := mgr.Store.ListRegistries()
	out := make([]deployments.RegistryCredential, len(regs))
	for i, reg := range regs {
		out[i] = reg.Redacted()
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"registries": out})
}

func (s *Server) handleCreateRegistry(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var req deployments.RegistryCredential
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if req.Provider == "" || req.Token == "" {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "provider and token are required"})
		return
	}
	if req.Username == "" {
		id, err := mgr.Registry.ResolveIdentity(r.Context(), req.Provider, req.Username, req.Token)
		if err != nil {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		req.Username = id.Username
	}
	if req.Name == "" {
		req.Name = fmt.Sprintf("%s (%s)", req.Provider, req.Username)
	}
	created, err := mgr.Store.CreateRegistry(req)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusCreated, created.Redacted())
}

func (s *Server) handleResolveRegistry(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var req struct {
		Provider deployments.RegistryProvider `json:"provider"`
		Username string                       `json:"username"`
		Token    string                       `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	id, err := mgr.Registry.ResolveIdentity(r.Context(), req.Provider, req.Username, req.Token)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, id)
}

func (s *Server) handleDeleteRegistry(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	if err := mgr.Store.DeleteRegistry(id); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, deployments.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeDeployJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleListRegistryImages(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	cred, err := mgr.Store.GetRegistry(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "registry not found"})
		return
	}
	meta, err := mgr.Registry.ListImageMetadata(r.Context(), cred)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	images := make([]string, 0, len(meta))
	for _, m := range meta {
		images = append(images, m.Name)
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{
		"images":     images,
		"image_meta": meta,
	})
}

func (s *Server) handleListRegistryTags(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	cred, err := mgr.Store.GetRegistry(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "registry not found"})
		return
	}
	image := strings.TrimSpace(r.URL.Query().Get("image"))
	if image == "" {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "image query param required"})
		return
	}
	tags, err := mgr.Registry.ListTags(r.Context(), cred, image)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"tags": tags})
}

func deploymentInspectQuery(r *http.Request) (image, tag string, ok bool) {
	image = strings.TrimSpace(r.URL.Query().Get("image"))
	tag = strings.TrimSpace(r.URL.Query().Get("tag"))
	if image == "" {
		return "", "", false
	}
	return image, tag, true
}

func (s *Server) handleInspectRegistryImage(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	cred, err := mgr.Store.GetRegistry(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "registry not found"})
		return
	}
	image, tag, ok := deploymentInspectQuery(r)
	if !ok {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "image query param required"})
		return
	}
	info, err := mgr.Registry.InspectImage(r.Context(), cred, image, tag)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, info)
}

func (s *Server) handleInspectPublicImage(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	image, tag, ok := deploymentInspectQuery(r)
	if !ok {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "image query param required"})
		return
	}
	cred := deployments.RegistryCredential{Provider: deployments.InferRegistryProvider(image)}
	info, err := mgr.Registry.InspectImage(r.Context(), cred, image, tag)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, info)
}

type deploymentView struct {
	deployments.Deployment
	Remote   bool   `json:"remote,omitempty"`
	PeerID   string `json:"peer_id,omitempty"`
	PeerName string `json:"peer_name,omitempty"`
}

func newPeerForwardReverseProxy(upstreamHost string, rt http.RoundTripper, path, rawQuery string, prepare func(*http.Request)) *httputil.ReverseProxy {
	target := &url.URL{Scheme: "http", Host: upstreamHost}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = rt
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.URL.Path = path
		req.URL.RawPath = ""
		req.URL.RawQuery = rawQuery
		req.Host = target.Host
		req.Header.Del("Accept-Encoding")
		if prepare != nil {
			prepare(req)
		}
	}
	return proxy
}

func (s *Server) proxyDeploymentToPeerIfRequested(w http.ResponseWriter, r *http.Request) bool {
	peerID := strings.TrimSpace(r.URL.Query().Get("peer_id"))
	if peerID == "" {
		return false
	}
	rt, upstreamHost, err := s.peerAdminProxyRoundTripper(peerID, r.URL.Path)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return true
	}
	q := r.URL.Query()
	q.Del("peer_id")
	rawQuery := q.Encode()
	if isDeploymentWebSocketUpgrade(r) {
		proxy := newPeerForwardReverseProxy(upstreamHost, rt, r.URL.Path, rawQuery, func(req *http.Request) {
			s.setPeerAuthHeader(req, peerID)
		})
		proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
			writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("peer request failed: %v", err)})
		}
		proxy.ServeHTTP(w, r)
		return true
	}
	targetURL := fmt.Sprintf("http://%s%s", upstreamHost, r.URL.Path)
	if rawQuery != "" {
		targetURL += "?" + rawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, targetURL, r.Body)
	if err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return true
	}
	s.setPeerAuthHeader(req, peerID)
	for k, vals := range r.Header {
		switch strings.ToLower(k) {
		case "host", "connection", "content-length", "accept-encoding":
			continue
		}
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	client := &http.Client{Transport: rt, Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("peer request failed: %v", err)})
		return true
	}
	defer resp.Body.Close()
	for k, vals := range resp.Header {
		switch strings.ToLower(k) {
		case "connection", "transfer-encoding", "content-length":
			continue
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(resp.Body, 10<<20))
	return true
}

func (s *Server) setPeerAuthHeader(req *http.Request, peerID string) {
	reg, err := peer.LoadRegistry(config.EnsureReadablePath(s.ConfigPath))
	if err != nil {
		return
	}
	if rec, ok := reg.Peer(peerID); ok && rec.TokenHash != "" {
		req.Header.Set(peerTokenHashHeader, rec.TokenHash)
	}
}

func (s *Server) fetchPeerDeployments(ctx context.Context, peerID string) ([]deployments.Deployment, error) {
	rt, upstreamHost, err := s.peerAdminProxyRoundTripper(peerID, "/api/v1/deployments")
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, fmt.Sprintf("http://%s/api/v1/deployments?local_only=1", upstreamHost), nil)
	if err != nil {
		return nil, err
	}
	s.setPeerAuthHeader(req, peerID)
	resp, err := (&http.Client{Transport: rt, Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("unexpected status %d", resp.StatusCode)
	}
	var peerData struct {
		Deployments []deployments.Deployment `json:"deployments"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&peerData); err != nil {
		return nil, err
	}
	return peerData.Deployments, nil
}

func (s *Server) handleListDeployments(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	local := mgr.Store.ListDeployments()
	out := make([]deploymentView, 0, len(local))
	for _, d := range local {
		out = append(out, deploymentView{Deployment: d})
	}

	if r.URL.Query().Get("local_only") != "1" {
		if reg, err := peer.LoadRegistry(config.EnsureReadablePath(s.ConfigPath)); err == nil {
			for _, p := range reg.ListPeers() {
				if !p.Admitted {
					continue
				}
				peerDeps, err := s.fetchPeerDeployments(r.Context(), p.ID)
				if err != nil {
					log.Printf("deployments: failed to list remote deployments from peer %s: %v", p.ID, err)
					continue
				}
				for _, d := range peerDeps {
					out = append(out, deploymentView{
						Deployment: d,
						Remote:     true,
						PeerID:     p.ID,
						PeerName:   peer.DisplayName(p),
					})
				}
			}
		}
	}

	baseURL := credentials.DefaultAdminPublicURL(r.Context())
	for i := range out {
		out[i].Deployment = withDeploymentPublicURL(baseURL, out[i].Deployment)
		out[i].Deployment.APIKeys = nil
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"deployments": out})
}

func (s *Server) handleCreateDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var req deployments.Deployment
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if req.Name == "" || req.Image == "" {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "name and image are required"})
		return
	}
	if req.MemoryLimitMB < 0 || req.CPULimit < 0 {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "memory_limit_mb and cpu_limit must be non-negative"})
		return
	}
	if err := assignAutoHostPorts(mgr.Store.ListDeployments(), req.Ports); err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if err := deployments.ValidateDeploymentKind(req.Kind); err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	req.Kind = deployments.NormalizeDeploymentKind(req.Kind)
	created, err := mgr.Store.CreateDeployment(req)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Kick off initial pull & start asynchronously so creation returns immediately.
	go func(id string) {
		ctx, cancel := context.WithTimeout(context.Background(), deploymentRolloutTimeout)
		defer cancel()
		_, _ = mgr.UpdateToDigest(ctx, id, "", "manual")
	}(created.ID)

	writeDeployJSON(w, http.StatusCreated, created)
}

func (s *Server) handleGetDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	dep, err := mgr.Store.GetDeployment(id)
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	dep = withDeploymentPublicURL(credentials.DefaultAdminPublicURL(r.Context()), dep)
	dep.APIKeys = nil
	rollouts := mgr.Store.ListRolloutEvents(id)
	writeDeployJSON(w, http.StatusOK, map[string]any{
		"deployment": dep,
		"rollouts":   rollouts,
	})
}

func (s *Server) handlePatchDeploymentByID(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	existing, err := mgr.Store.GetDeployment(id)
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	var patch struct {
		Tag                  *string                   `json:"tag"`
		UpdatePolicy         *deployments.UpdatePolicy `json:"update_policy"`
		HealthCheckPath      *string                   `json:"health_check_path"`
		OpenAPIPath          *string                   `json:"openapi_path"`
		AutoExpose           *bool                     `json:"auto_expose"`
		ProjectID            *string                   `json:"project_id"`
		HibernateEnabled     *bool                     `json:"hibernate_enabled"`
		HibernateIdleSeconds *int                      `json:"hibernate_idle_seconds"`
		MemoryLimitMB        *int                      `json:"memory_limit_mb"`
		CPULimit             *float64                  `json:"cpu_limit"`
		EnvVars              []deployments.EnvVar      `json:"env_vars"`
		Redeploy             *bool                     `json:"redeploy"`
		Kind                 *string                   `json:"kind"`
	}
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if patch.Tag != nil {
		existing.Tag = *patch.Tag
	}
	if patch.UpdatePolicy != nil {
		existing.UpdatePolicy = *patch.UpdatePolicy
	}
	if patch.HealthCheckPath != nil {
		existing.HealthCheckPath = *patch.HealthCheckPath
	}
	if patch.OpenAPIPath != nil {
		existing.OpenAPIPath = *patch.OpenAPIPath
	}
	if patch.AutoExpose != nil {
		existing.AutoExpose = *patch.AutoExpose
	}
	if patch.ProjectID != nil {
		existing.ProjectID = *patch.ProjectID
	}
	if patch.HibernateEnabled != nil {
		existing.HibernateEnabled = *patch.HibernateEnabled
	}
	if patch.HibernateIdleSeconds != nil {
		existing.HibernateIdleSeconds = *patch.HibernateIdleSeconds
	}
	if existing.HibernateEnabled && existing.HibernateIdleSeconds <= 0 {
		existing.HibernateIdleSeconds = deployments.DefaultHibernateIdleSeconds
	}
	if patch.MemoryLimitMB != nil {
		if *patch.MemoryLimitMB < 0 {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "memory_limit_mb must be non-negative"})
			return
		}
		existing.MemoryLimitMB = *patch.MemoryLimitMB
	}
	if patch.CPULimit != nil {
		if *patch.CPULimit < 0 {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": "cpu_limit must be non-negative"})
			return
		}
		existing.CPULimit = *patch.CPULimit
	}
	if patch.EnvVars != nil {
		existing.EnvVars = patch.EnvVars
	}
	if patch.Kind != nil {
		if err := deployments.ValidateDeploymentKind(*patch.Kind); err != nil {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		existing.Kind = deployments.NormalizeDeploymentKind(*patch.Kind)
	}
	updated, err := mgr.Store.UpdateDeployment(existing)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if patch.Redeploy != nil && *patch.Redeploy {
		s.scheduleDeploymentRollout(mgr, id)
		if refreshed, err := mgr.Store.GetDeployment(id); err == nil {
			updated = refreshed
		}
	}
	writeDeployJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	if dep, err := mgr.Store.GetDeployment(id); err == nil {
		if dep.ContainerID != "" {
			_ = mgr.Docker.StopAndRemove(r.Context(), dep.ContainerID)
		}
		// Also sweep staging and previous containers still carrying this deployment's label.
		_ = mgr.Docker.RemoveOrphanDeploymentContainers(r.Context(), id, "")
	}
	if err := mgr.Store.DeleteDeployment(id); err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handleCheckDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	dep, rolloutDigest, err := mgr.CheckDeployment(r.Context(), id)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if rolloutDigest != "" {
		dep = s.markDeploymentUpdating(mgr, id)
		mgr.ScheduleUpdateToDigest(id, rolloutDigest, "auto")
		writeDeployJSON(w, http.StatusAccepted, dep)
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

const deploymentRolloutTimeout = 30 * time.Minute

func (s *Server) handleUpdateDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	if _, err := mgr.Store.GetDeployment(id); err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	dep := s.markDeploymentUpdating(mgr, id)
	mgr.ScheduleUpdateToDigest(id, "", "manual")
	writeDeployJSON(w, http.StatusAccepted, dep)
}

func (s *Server) markDeploymentUpdating(mgr *deployments.Manager, id string) deployments.Deployment {
	dep, err := mgr.Store.GetDeployment(id)
	if err != nil {
		return deployments.Deployment{}
	}
	dep.Status = deployments.StatusUpdating
	dep.LastError = ""
	if updated, uerr := mgr.Store.UpdateDeployment(dep); uerr == nil {
		dep = updated
	}
	return dep
}

// scheduleDeploymentRollout marks the deployment updating and kicks off pull & swap
// asynchronously so client disconnects or HTTP timeouts do not cancel docker pull.
func (s *Server) scheduleDeploymentRollout(mgr *deployments.Manager, id string) {
	_ = s.markDeploymentUpdating(mgr, id)
	mgr.ScheduleUpdateToDigest(id, "", "manual")
}

func (s *Server) handleRollbackDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	dep, err := mgr.Store.GetDeployment(id)
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	var body struct {
		TargetDigest string `json:"target_digest"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	targetDigest := body.TargetDigest
	dep = s.markDeploymentUpdating(mgr, id)
	go func(id, targetDigest string) {
		ctx, cancel := context.WithTimeout(context.Background(), deploymentRolloutTimeout)
		defer cancel()
		_, _ = mgr.RollbackDeployment(ctx, id, targetDigest)
	}(id, targetDigest)
	writeDeployJSON(w, http.StatusAccepted, dep)
}

func (s *Server) handleDeploymentMetrics(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := r.PathValue("id")
	dep, err := mgr.Store.GetDeployment(id)
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	mstore := s.deploymentMetricsStore()
	history, err := mstore.Read(id, deployments.MetricsRetention)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	now := time.Now().UTC().Unix()
	if dep.ContainerID != "" && dep.Status != deployments.StatusStopped {
		if len(history) == 0 || now-history[len(history)-1].Timestamp >= 30 {
			sampleCtx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
			snaps := deployments.CollectDockerMetrics(sampleCtx, []string{dep.ContainerID})
			cancel()
			if snap, ok := snaps[dep.ContainerID]; ok {
				sample := deployments.MetricSample{
					Timestamp:  now,
					CPUPercent: snap.CPUPercent,
					MemUsedMB:  snap.MemUsedMB,
					MemLimitMB: snap.MemLimitMB,
					MemPercent: snap.MemPercent,
					DiskUsedMB: snap.DiskUsedMB,
					UptimeSec:  snap.UptimeSec,
				}
				_ = mstore.Record(id, sample)
				history = append(history, sample)
			}
		}
	}
	resp := deployments.DeploymentMetrics{
		DeploymentID: id,
		ContainerID:  dep.ContainerID,
		History:      history,
	}
	if resp.History == nil {
		resp.History = []deployments.MetricSample{}
	}
	if len(resp.History) > 0 {
		latest := resp.History[len(resp.History)-1]
		resp.Latest = &latest
		resp.UptimeSec = latest.UptimeSec
	}
	writeDeployJSON(w, http.StatusOK, resp)
}

func (s *Server) handleDeploymentLogs(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dep, err := mgr.Store.GetDeployment(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	if dep.ContainerID == "" {
		writeDeployJSON(w, http.StatusOK, map[string]string{"logs": ""})
		return
	}
	logs, err := mgr.Docker.Logs(r.Context(), dep.ContainerID, 150)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]string{"logs": logs})
}

type unmanagedContainer struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DeploymentID string `json:"deployment_id"`
	State        string `json:"state"`
	RestartCount int    `json:"restart_count"`
	CrashLooping bool   `json:"crash_looping"`
	CreatedAt    string `json:"created_at,omitempty"`
	Stage        bool   `json:"stage"`
	Remote       bool   `json:"remote,omitempty"`
	PeerID       string `json:"peer_id,omitempty"`
	PeerName     string `json:"peer_name,omitempty"`
}

func (s *Server) fetchPeerUnmanagedContainers(ctx context.Context, peerID string) ([]unmanagedContainer, error) {
	rt, upstreamHost, err := s.peerAdminProxyRoundTripper(peerID, "/api/v1/deployments/unmanaged")
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, fmt.Sprintf("http://%s/api/v1/deployments/unmanaged?local_only=1", upstreamHost), nil)
	if err != nil {
		return nil, err
	}
	s.setPeerAuthHeader(req, peerID)
	resp, err := (&http.Client{Transport: rt, Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("unexpected status %d", resp.StatusCode)
	}
	var peerData struct {
		Containers []unmanagedContainer `json:"containers"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&peerData); err != nil {
		return nil, err
	}
	return peerData.Containers, nil
}

// handleListUnmanagedContainers lists Docker containers that Obelisk started
// for deployments it no longer tracks.
func (s *Server) handleListUnmanagedContainers(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dockerAvailable := true
	list, err := mgr.ListUnmanaged(r.Context())
	if err != nil {
		// No Docker on this host: nothing to show locally rather than an error banner.
		dockerAvailable = false
		list = nil
	}
	out := make([]unmanagedContainer, 0, len(list))
	for _, c := range list {
		item := unmanagedContainer{
			ID:           c.ID,
			Name:         c.Name,
			DeploymentID: c.DeploymentID,
			State:        c.State.Status,
			RestartCount: c.State.RestartCount,
			CrashLooping: c.State.HasCrashed(),
			Stage:        c.IsStage(),
		}
		if !c.CreatedAt.IsZero() {
			item.CreatedAt = c.CreatedAt.UTC().Format(time.RFC3339)
		}
		out = append(out, item)
	}
	if r.URL.Query().Get("local_only") != "1" {
		if reg, err := peer.LoadRegistry(config.EnsureReadablePath(s.ConfigPath)); err == nil {
			for _, p := range reg.ListPeers() {
				if !p.Admitted {
					continue
				}
				peerList, err := s.fetchPeerUnmanagedContainers(r.Context(), p.ID)
				if err != nil {
					log.Printf("deployments: failed to list unmanaged containers from peer %s: %v", p.ID, err)
					continue
				}
				for _, c := range peerList {
					c.Remote = true
					c.PeerID = p.ID
					c.PeerName = peer.DisplayName(p)
					out = append(out, c)
				}
			}
		}
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"containers": out, "docker_available": dockerAvailable})
}

func (s *Server) handleDeleteUnmanagedContainer(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	switch err := mgr.RemoveUnmanaged(r.Context(), r.PathValue("id")); {
	case err == nil:
		writeDeployJSON(w, http.StatusOK, map[string]string{"status": "removed"})
	case errors.Is(err, deployments.ErrNotFound):
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "no such unmanaged container"})
	default:
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	}
}

var defaultOpenAPIProbePaths = []string{
	"/openapi.json",
	"/swagger/v1/swagger.json",
	"/v3/api-docs",
	"/swagger.json",
	"/api-docs",
	"/docs/openapi.json",
}

func deploymentBaseURL(d deployments.Deployment) (string, error) {
	urls, err := deploymentBaseURLs(d)
	if err != nil {
		return "", err
	}
	return urls[0], nil
}

func deploymentBaseURLs(d deployments.Deployment) ([]string, error) {
	host := strings.TrimSpace(os.Getenv("OBELISK_HOST_IP"))
	if host == "" {
		host = "127.0.0.1"
	}
	var urls []string
	for _, p := range d.Ports {
		if p.HostPort > 0 {
			urls = append(urls, fmt.Sprintf("http://%s", net.JoinHostPort(host, fmt.Sprintf("%d", p.HostPort))))
		}
	}
	if len(urls) == 0 {
		return nil, errors.New("deployment has no mapped host port")
	}
	return urls, nil
}

func (s *Server) handleGetDeploymentOpenAPI(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	d, err := mgr.Store.GetDeployment(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	baseURLs, err := deploymentBaseURLs(d)
	if err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	paths := defaultOpenAPIProbePaths
	if custom := strings.TrimSpace(d.OpenAPIPath); custom != "" {
		if !strings.HasPrefix(custom, "/") {
			custom = "/" + custom
		}
		paths = []string{custom}
	}

	client := &http.Client{Timeout: 4 * time.Second}
	for _, baseURL := range baseURLs {
		for _, p := range paths {
			req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, baseURL+p, nil)
			if err != nil {
				continue
			}
			req.Header.Set("Accept", "application/json")
			resp, err := client.Do(req)
			if err != nil {
				continue
			}
			body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
			resp.Body.Close()
			if err != nil || resp.StatusCode != http.StatusOK {
				continue
			}
			var spec map[string]any
			if err := json.Unmarshal(body, &spec); err != nil {
				continue
			}
			if _, hasOpenAPI := spec["openapi"]; !hasOpenAPI {
				if _, hasSwagger := spec["swagger"]; !hasSwagger {
					if _, hasPaths := spec["paths"]; !hasPaths {
						continue
					}
				}
			}
			writeDeployJSON(w, http.StatusOK, map[string]any{
				"spec":      spec,
				"spec_path": p,
				"base_url":  baseURL,
			})
			return
		}
	}

	writeDeployJSON(w, http.StatusNotFound, map[string]any{
		"error":        "No OpenAPI specification found on this container",
		"probed_paths": paths,
	})
}

func withDeploymentPublicURL(baseURL string, d deployments.Deployment) deployments.Deployment {
	if d.Name == "" || len(d.Ports) == 0 || d.Ports[0].HostPort <= 0 {
		return d
	}
	if u, err := url.Parse(strings.TrimSpace(baseURL)); err == nil && u.Hostname() != "" {
		if ip := net.ParseIP(u.Hostname()); ip != nil && ip.To4() != nil {
			dashed := strings.ReplaceAll(ip.To4().String(), ".", "-")
			scheme := u.Scheme
			if scheme == "" {
				scheme = "http"
			}
			host := strings.ToLower(d.Name) + "." + dashed + ".sslip.io"
			if port := u.Port(); port != "" {
				host += ":" + port
			}
			d.PublicURL = scheme + "://" + host
			return d
		}
	}
	if baseURL != "" {
		d.PublicURL = strings.TrimRight(baseURL, "/") + "/apps/" + d.Name
	} else {
		d.PublicURL = "/apps/" + d.Name
	}
	return d
}

// appSubdomainName extracts a deployment name from a wildcard sslip.io Host header
// (e.g. "testhive-billing-service.178-105-35-230.sslip.io:9080" -> "testhive-billing-service").
func appSubdomainName(host string) (string, bool) {
	h := host
	if parsedHost, _, err := net.SplitHostPort(host); err == nil {
		h = parsedHost
	}
	h = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(h), "."))
	if !strings.HasSuffix(h, ".sslip.io") {
		return "", false
	}
	trimmed := strings.TrimSuffix(h, ".sslip.io")
	idx := strings.LastIndexByte(trimmed, '.')
	if idx <= 0 {
		return "", false
	}
	appName := trimmed[:idx]
	ipDashed := trimmed[idx+1:]
	if ip := net.ParseIP(strings.ReplaceAll(ipDashed, "-", ".")); ip == nil || ip.To4() == nil {
		return "", false
	}
	if appName == "" || strings.Contains(appName, ".") {
		return "", false
	}
	return appName, true
}

func (s *Server) routeAppSubdomain(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name, ok := appSubdomainName(r.Host)
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		mgr, err := s.deploymentsManager()
		if err != nil {
			writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		var matched *deployments.Deployment
		for _, d := range mgr.Store.ListDeployments() {
			if strings.EqualFold(d.Name, name) {
				dCopy := d
				matched = &dCopy
				break
			}
		}
		if matched == nil {
			if r.URL.Query().Get("local_only") != "1" {
				rClone := r.Clone(r.Context())
				p := rClone.URL.Path
				if !strings.HasPrefix(p, "/") {
					p = "/" + p
				}
				rClone.URL.Path = "/apps/" + name + p
				if s.proxyAppToPeerByName(w, rClone, name) {
					return
				}
			}
			writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
			return
		}
		done, err := mgr.BeginRequest(r.Context(), matched.ID)
		if err != nil {
			writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("wake failed: %v", err)})
			return
		}
		defer done()
		targetPath := r.URL.Path
		if targetPath == "" {
			targetPath = "/"
		}
		proxyToDeployment(w, r, *matched, targetPath)
	})
}

func (s *Server) handleHibernateDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dep, err := mgr.HibernateDeployment(r.Context(), r.PathValue("id"))
	if err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, deployments.ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, deployments.ErrDeploymentBusy) {
			status = http.StatusConflict
		}
		writeDeployJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

func (s *Server) handleWakeDeployment(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dep, err := mgr.WakeDeployment(r.Context(), r.PathValue("id"))
	if err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, deployments.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeDeployJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

func (s *Server) handleProxyAppByName(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	name := r.PathValue("name")
	var matched *deployments.Deployment
	for _, d := range mgr.Store.ListDeployments() {
		if strings.EqualFold(d.Name, name) {
			dCopy := d
			matched = &dCopy
			break
		}
	}
	if matched == nil {
		if r.URL.Query().Get("local_only") != "1" {
			if s.proxyAppToPeerByName(w, r, name) {
				return
			}
		}
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	done, err := mgr.BeginRequest(r.Context(), matched.ID)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("wake failed: %v", err)})
		return
	}
	defer done()
	targetPath := "/" + strings.TrimPrefix(r.PathValue("path"), "/")
	proxyToDeployment(w, r, *matched, targetPath)
}

func (s *Server) proxyAppToPeerByName(w http.ResponseWriter, r *http.Request, name string) bool {
	reg, err := peer.LoadRegistry(config.EnsureReadablePath(s.ConfigPath))
	if err != nil {
		return false
	}
	for _, p := range reg.ListPeers() {
		if !p.Admitted {
			continue
		}
		peerDeps, err := s.fetchPeerDeployments(r.Context(), p.ID)
		if err != nil {
			continue
		}
		found := false
		for _, d := range peerDeps {
			if strings.EqualFold(d.Name, name) {
				found = true
				break
			}
		}
		if !found {
			continue
		}
		apiPath := "/api/v1/deployments"
		rt, upstreamHost, err := s.peerAdminProxyRoundTripper(p.ID, apiPath)
		if err != nil {
			writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return true
		}
		targetPath := r.URL.Path
		q := r.URL.Query()
		q.Set("local_only", "1")
		rawQuery := q.Encode()
		prepare := func(req *http.Request) { s.setPeerAuthHeader(req, p.ID) }
		if isDeploymentWebSocketUpgrade(r) {
			proxy := newPeerForwardReverseProxy(upstreamHost, rt, targetPath, rawQuery, prepare)
			proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
				writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("peer app request failed: %v", err)})
			}
			proxy.ServeHTTP(w, r)
			return true
		}
		targetURL := fmt.Sprintf("http://%s%s?%s", upstreamHost, targetPath, rawQuery)
		req, err := http.NewRequestWithContext(r.Context(), r.Method, targetURL, r.Body)
		if err != nil {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return true
		}
		prepare(req)
		for k, vals := range r.Header {
			switch strings.ToLower(k) {
			case "host", "connection", "content-length", "accept-encoding":
				continue
			}
			for _, v := range vals {
				req.Header.Add(k, v)
			}
		}
		resp, err := (&http.Client{Transport: rt, Timeout: 30 * time.Second}).Do(req)
		if err != nil {
			writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("peer app request failed: %v", err)})
			return true
		}
		defer resp.Body.Close()
		for k, vals := range resp.Header {
			switch strings.ToLower(k) {
			case "connection", "transfer-encoding", "content-length":
				continue
			}
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, io.LimitReader(resp.Body, 10<<20))
		return true
	}
	return false
}

func (s *Server) handleProxyDeploymentRequest(w http.ResponseWriter, r *http.Request) {
	if s.proxyDeploymentToPeerIfRequested(w, r) {
		return
	}
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	d, err := mgr.Store.GetDeployment(r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusNotFound, map[string]string{"error": "deployment not found"})
		return
	}
	done, err := mgr.BeginRequest(r.Context(), d.ID)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("wake failed: %v", err)})
		return
	}
	defer done()
	targetPath := "/" + strings.TrimPrefix(r.PathValue("path"), "/")
	proxyToDeployment(w, r, d, targetPath)
}

func isDeploymentWebSocketUpgrade(r *http.Request) bool {
	if r.Method != http.MethodGet {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(r.Header.Get("Upgrade")), "websocket") {
		return false
	}
	return httpConnectionIncludesUpgrade(r.Header)
}

func httpConnectionIncludesUpgrade(h http.Header) bool {
	for _, conn := range h.Values("Connection") {
		for _, part := range strings.Split(conn, ",") {
			if strings.EqualFold(strings.TrimSpace(part), "upgrade") {
				return true
			}
		}
	}
	return false
}

var (
	deploymentWSProxyTransport     *http.Transport
	deploymentWSProxyTransportOnce sync.Once
)

func deploymentWebSocketTransport() *http.Transport {
	deploymentWSProxyTransportOnce.Do(func() {
		deploymentWSProxyTransport = &http.Transport{
			Proxy: http.ProxyFromEnvironment,
			DialContext: (&net.Dialer{
				Timeout:   30 * time.Second,
				KeepAlive: 30 * time.Second,
			}).DialContext,
			ForceAttemptHTTP2:     false,
			ResponseHeaderTimeout: 0,
		}
	})
	return deploymentWSProxyTransport
}

func newDeploymentReverseProxy(baseURL, targetPath, rawQuery string) (*httputil.ReverseProxy, error) {
	target, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil {
		return nil, err
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = deploymentWebSocketTransport()
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.URL.Path = targetPath
		req.URL.RawPath = ""
		req.URL.RawQuery = rawQuery
		req.Host = target.Host
		req.Header.Del("Accept-Encoding")
	}
	return proxy, nil
}

func proxyToDeployment(w http.ResponseWriter, r *http.Request, d deployments.Deployment, targetPath string) {
	baseURL, err := deploymentBaseURL(d)
	if err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if isDeploymentWebSocketUpgrade(r) {
		proxy, err := newDeploymentReverseProxy(baseURL, targetPath, r.URL.RawQuery)
		if err != nil {
			writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		proxy.ServeHTTP(w, r)
		return
	}

	targetURL := baseURL + targetPath
	if r.URL.RawQuery != "" {
		targetURL += "?" + r.URL.RawQuery
	}

	req, err := http.NewRequestWithContext(r.Context(), r.Method, targetURL, r.Body)
	if err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	for k, vals := range r.Header {
		switch strings.ToLower(k) {
		case "host", "connection", "content-length", "accept-encoding", "cookie":
			continue
		}
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("upstream request failed: %v", err)})
		return
	}
	defer resp.Body.Close()

	for k, vals := range resp.Header {
		switch strings.ToLower(k) {
		case "connection", "transfer-encoding", "content-length":
			continue
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(resp.Body, 10<<20))
}

func assignAutoHostPorts(existing []deployments.Deployment, ports []deployments.PortMapping) error {
	used := make(map[int]bool)
	for _, d := range existing {
		for _, p := range d.Ports {
			if p.HostPort > 0 {
				used[p.HostPort] = true
			}
		}
	}
	for i := range ports {
		if ports[i].HostPort > 0 {
			used[ports[i].HostPort] = true
			continue
		}
		port, err := pickFreeHostPort(used)
		if err != nil {
			return err
		}
		ports[i].HostPort = port
		used[port] = true
	}
	return nil
}

func pickFreeHostPort(used map[int]bool) (int, error) {
	const minPort, maxPort = 20000, 59999
	hostIP := strings.TrimSpace(os.Getenv("OBELISK_HOST_IP"))
	for range 64 {
		candidate := minPort + rand.Intn(maxPort-minPort+1)
		if used[candidate] {
			continue
		}
		if hostIP != "" {
			conn, err := net.DialTimeout("tcp", net.JoinHostPort(hostIP, fmt.Sprintf("%d", candidate)), 200*time.Millisecond)
			if err == nil {
				_ = conn.Close()
				continue
			}
			if errors.Is(err, syscall.ECONNREFUSED) {
				return candidate, nil
			}
			continue
		}
		ln, err := net.Listen("tcp", fmt.Sprintf(":%d", candidate))
		if err != nil {
			continue
		}
		_ = ln.Close()
		return candidate, nil
	}
	return 0, errors.New("failed to allocate a free host port")
}
