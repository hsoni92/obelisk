package adminapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/cirunners"
	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/deployments"
	"github.com/hsoni92/obelisk/internal/peer"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type ciRunnerSecretsRequest struct {
	RegistrationToken string `json:"registration_token,omitempty"`
	GitHubURL         string `json:"github_url,omitempty"`
	GitHubPAT         string `json:"github_pat,omitempty"`
	GitLabToken       string `json:"gitlab_token,omitempty"`
	BuildkiteToken    string `json:"buildkite_agent_token,omitempty"`
}

type postCIRunnerRequest struct {
	obelisk.CIRunner
	Secrets ciRunnerSecretsRequest `json:"secrets"`
}

type ciRunnerView struct {
	obelisk.CIRunner
	Status   cirunners.RuntimeStatus `json:"status"`
	Remote   bool                    `json:"remote,omitempty"`
	PeerID   string                  `json:"peer_id,omitempty"`
	PeerName string                  `json:"peer_name,omitempty"`
}

type ciRunnersFeatureResponse struct {
	Enabled          bool `json:"enabled"`
	RunnerCount      int  `json:"runner_count"`
	ReconcilerActive bool `json:"reconciler_active"`
}

func (s *Server) ciRunnersManager() *cirunners.Manager {
	s.ciRunnersOnce.Do(func() {
		mgr := cirunners.NewManager(
			s.ConfigPath,
			&deployments.CLIDockerRunner{},
			s.resolveDeploymentSecret,
		)
		mgr.ResolveVaultEnv = s.resolveCIVaultEnv
		s.ciRunnersMgr = mgr
	})
	return s.ciRunnersMgr
}

func (s *Server) resolveCIVaultEnv(ctx context.Context, project, env string) (map[string]string, error) {
	store, err := s.vaultStore()
	if err != nil {
		return nil, err
	}
	secrets, err := store.ListSecrets(ctx, project, env, true)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(secrets))
	for _, sec := range secrets {
		out[sec.Name] = sec.Value
	}
	return out, nil
}

func (s *Server) reconcileCIRunnersNow(ctx context.Context) {
	mgr := s.ciRunnersManager()
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		return
	}
	creds, _, _ := cirunners.LoadCredentials(cfg)
	_ = mgr.Reconcile(ctx, spec, creds)
}

func (s *Server) buildCIRunnerView(cfg string, spec obelisk.Spec, runner obelisk.CIRunner) ciRunnerView {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	running, _ := cirunners.ListManagedFromDocker(ctx, s.ciRunnersManager().Docker)
	var match *cirunners.RunningRunner
	for i := range running {
		if running[i].ID == runner.ID {
			match = &running[i]
			break
		}
	}
	errMsg := s.ciRunnersManager().LastError(runner.ID)
	st := cirunners.ComputeStatus(runner, obelisk.CIRunnersFeatureEnabled(spec), match, errMsg)
	return ciRunnerView{CIRunner: runner, Status: st}
}

func (s *Server) proxyCIRunnerToPeerIfRequested(w http.ResponseWriter, r *http.Request) bool {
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
		case "host", "connection", "content-length", "accept-encoding", "x-obelisk-peer-token-hash":
			continue
		}
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	client := &http.Client{Transport: rt, Timeout: 60 * time.Second}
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

func (s *Server) fetchPeerCIRunners(ctx context.Context, peerID string) ([]ciRunnerView, error) {
	rt, upstreamHost, err := s.peerAdminProxyRoundTripper(peerID, "/api/v1/ci-runners")
	if err != nil {
		return nil, err
	}
	targetURL := fmt.Sprintf("http://%s/api/v1/ci-runners?local_only=1", upstreamHost)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	s.setPeerAuthHeader(req, peerID)
	client := &http.Client{Transport: rt, Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("peer returned %s", resp.Status)
	}
	var body struct {
		Runners []ciRunnerView `json:"runners"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&body); err != nil {
		return nil, err
	}
	return body.Runners, nil
}

func (s *Server) handleGetCIRunnersFeature(w http.ResponseWriter, _ *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, ciRunnersFeatureResponse{
		Enabled:          spec.Workflows.CIRunners.Enabled,
		RunnerCount:      len(spec.CIRunners),
		ReconcilerActive: s.ciRunnerReconcileLoopActive(),
	})
}

func (s *Server) handlePatchCIRunnersFeature(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	var req struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if req.Enabled != nil {
		spec.Workflows.CIRunners.Enabled = *req.Enabled
	}
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	featureOn := spec.Workflows.CIRunners.Enabled
	runnerCount := len(spec.CIRunners)
	s.mu.Unlock()
	if !featureOn {
		s.stopCIRunnerReconcileLoop()
	} else {
		s.syncCIRunnerReconcileLoop()
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	if !featureOn {
		_ = s.ciRunnersManager().TeardownAll(ctx)
	} else {
		s.reconcileCIRunnersNow(ctx)
	}
	writeJSON(w, ciRunnersFeatureResponse{
		Enabled:          featureOn,
		RunnerCount:      runnerCount,
		ReconcilerActive: s.ciRunnerReconcileLoopActive(),
	})
}

func (s *Server) handleListCIRunners(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	out := make([]ciRunnerView, 0, len(spec.CIRunners))
	for _, runner := range spec.CIRunners {
		out = append(out, s.buildCIRunnerView(cfg, spec, runner))
	}

	if r.URL.Query().Get("local_only") != "1" {
		if reg, err := peer.LoadRegistry(config.EnsureReadablePath(s.ConfigPath)); err == nil {
			for _, p := range reg.ListPeers() {
				if !p.Admitted {
					continue
				}
				peerRunners, err := s.fetchPeerCIRunners(r.Context(), p.ID)
				if err != nil {
					log.Printf("ci-runners: list peer %s: %v", p.ID, err)
					continue
				}
				for _, v := range peerRunners {
					v.Remote = true
					v.PeerID = p.ID
					v.PeerName = peer.DisplayName(p)
					out = append(out, v)
				}
			}
		}
	}
	writeJSON(w, map[string]any{"runners": out})
}

func (s *Server) handlePostCIRunner(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	var req postCIRunnerRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	if req.ID == "" || req.Provider == "" {
		http.Error(w, "id and provider required", http.StatusBadRequest)
		return
	}
	if req.Provider == obelisk.CIRunnerProviderGitHub && strings.TrimSpace(req.Secrets.GitHubURL) != "" && strings.TrimSpace(req.CIRunner.GitHubScope) == "" {
		if tgt, err := cirunners.ParseGitHubTarget(req.Secrets.GitHubURL); err == nil {
			req.CIRunner.GitHubScope = tgt.Scope
		}
	}
	obelisk.NormalizeCIRunner(&req.CIRunner)
	if err := obelisk.ValidateCIRunner(req.CIRunner); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !spec.Workflows.CIRunners.Enabled {
		s.mu.Unlock()
		http.Error(w, "enable CI runners first", http.StatusBadRequest)
		return
	}
	if obelisk.FindCIRunner(spec, req.ID) != nil {
		s.mu.Unlock()
		http.Error(w, "runner id already exists", http.StatusConflict)
		return
	}
	req.CIRunner.Enabled = true
	if len(req.Labels) == 0 && req.Provider == obelisk.CIRunnerProviderGitHub {
		req.CIRunner.Labels = obelisk.DefaultCIRunnerLabels(cirunners.HostArchLabel())
	}
	if len(req.Tags) == 0 && req.Provider == obelisk.CIRunnerProviderGitLab {
		req.CIRunner.Tags = []string{"obelisk", "docker", cirunners.HostArchLabel()}
	}
	if len(req.BuildkiteTags) == 0 && req.Provider == obelisk.CIRunnerProviderBuildkite {
		req.CIRunner.BuildkiteTags = []string{"obelisk", cirunners.HostArchLabel()}
	}
	spec.CIRunners = append(spec.CIRunners, req.CIRunner)

	creds, _, err := cirunners.LoadCredentials(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if creds.Runners == nil {
		creds.Runners = map[string]cirunners.RunnerSecrets{}
	}
	creds.Runners[req.ID] = secretsFromRequest(req.Secrets, req.Provider)
	if err := applyProviderSecretRequirements(req.Provider, creds.Runners[req.ID]); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := cirunners.SaveCredentials(cfg, creds); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	saved := req.CIRunner
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	s.reconcileCIRunnersNow(ctx)
	spec, _ = config.Load(cfg)
	writeJSON(w, s.buildCIRunnerView(cfg, spec, saved))
}

func secretsFromRequest(s ciRunnerSecretsRequest, provider string) cirunners.RunnerSecrets {
	out := cirunners.RunnerSecrets{
		RegistrationToken: strings.TrimSpace(s.RegistrationToken),
		GitHubURL:         strings.TrimSpace(s.GitHubURL),
		GitHubPAT:         strings.TrimSpace(s.GitHubPAT),
		GitLabToken:       strings.TrimSpace(s.GitLabToken),
		BuildkiteToken:    strings.TrimSpace(s.BuildkiteToken),
	}
	_ = provider
	return out
}

func applyProviderSecretRequirements(provider string, sec cirunners.RunnerSecrets) error {
	switch provider {
	case obelisk.CIRunnerProviderGitHub:
		if sec.GitHubURL == "" {
			return fmt.Errorf("github_url required")
		}
		if sec.RegistrationToken == "" && sec.GitHubPAT == "" {
			return fmt.Errorf("registration_token or github_pat required")
		}
	case obelisk.CIRunnerProviderGitLab:
		if sec.GitLabToken == "" {
			return fmt.Errorf("gitlab_token required")
		}
	case obelisk.CIRunnerProviderBuildkite:
		if sec.BuildkiteToken == "" {
			return fmt.Errorf("buildkite_agent_token required")
		}
	}
	return nil
}

func (s *Server) handlePatchCIRunner(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	id := r.PathValue("id")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	var patch struct {
		Enabled       *bool                    `json:"enabled"`
		Labels        []string                 `json:"labels"`
		Tags          []string                 `json:"tags"`
		BuildkiteTags []string                 `json:"buildkite_tags"`
		Resources     *obelisk.CIRunnerResources `json:"resources"`
		Secrets       *ciRunnerSecretsRequest  `json:"secrets"`
	}
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	runner := obelisk.FindCIRunner(spec, id)
	if runner == nil {
		s.mu.Unlock()
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if patch.Enabled != nil {
		runner.Enabled = *patch.Enabled
	}
	if patch.Labels != nil {
		runner.Labels = patch.Labels
	}
	if patch.Tags != nil {
		runner.Tags = patch.Tags
	}
	if patch.BuildkiteTags != nil {
		runner.BuildkiteTags = patch.BuildkiteTags
	}
	if patch.Resources != nil {
		runner.Resources = *patch.Resources
	}
	obelisk.NormalizeCIRunner(runner)
	if err := obelisk.ValidateCIRunner(*runner); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if patch.Secrets != nil {
		creds, _, err := cirunners.LoadCredentials(cfg)
		if err != nil {
			s.mu.Unlock()
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if creds.Runners == nil {
			creds.Runners = map[string]cirunners.RunnerSecrets{}
		}
		cur := creds.Runners[id]
		mergeSecrets(&cur, *patch.Secrets)
		creds.Runners[id] = cur
		if err := cirunners.SaveCredentials(cfg, creds); err != nil {
			s.mu.Unlock()
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	saved := *runner
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	s.reconcileCIRunnersNow(ctx)
	spec, _ = config.Load(cfg)
	writeJSON(w, s.buildCIRunnerView(cfg, spec, saved))
}

func mergeSecrets(dst *cirunners.RunnerSecrets, patch ciRunnerSecretsRequest) {
	if v := strings.TrimSpace(patch.RegistrationToken); v != "" {
		dst.RegistrationToken = v
	}
	if v := strings.TrimSpace(patch.GitHubURL); v != "" {
		dst.GitHubURL = v
	}
	if v := strings.TrimSpace(patch.GitHubPAT); v != "" {
		dst.GitHubPAT = v
	}
	if v := strings.TrimSpace(patch.GitLabToken); v != "" {
		dst.GitLabToken = v
	}
	if v := strings.TrimSpace(patch.BuildkiteToken); v != "" {
		dst.BuildkiteToken = v
	}
}

func (s *Server) handleDeleteCIRunner(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	id := r.PathValue("id")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var kept []obelisk.CIRunner
	found := false
	for _, r := range spec.CIRunners {
		if r.ID == id {
			found = true
			continue
		}
		kept = append(kept, r)
	}
	if !found {
		s.mu.Unlock()
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	spec.CIRunners = kept
	creds, _, err := cirunners.LoadCredentials(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	delete(creds.Runners, id)
	if err := cirunners.SaveCredentials(cfg, creds); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
	defer cancel()
	s.reconcileCIRunnersNow(ctx)
	writeJSON(w, map[string]any{"ok": true})
}

func (s *Server) handleGetCIRunner(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	id := r.PathValue("id")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	runner := obelisk.FindCIRunner(spec, id)
	if runner == nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	writeJSON(w, s.buildCIRunnerView(cfg, spec, *runner))
}

func (s *Server) handleCIRunnerLogs(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	id := r.PathValue("id")
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	running, err := cirunners.ListManagedFromDocker(ctx, s.ciRunnersManager().Docker)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	var cid string
	for _, rr := range running {
		if rr.ID == id {
			cid = rr.ContainerID
			break
		}
	}
	if cid == "" {
		http.Error(w, "runner container not running", http.StatusNotFound)
		return
	}
	docker := &deployments.CLIDockerRunner{}
	text, err := docker.Logs(ctx, cid, 200)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"logs": redactCILogs(text)})
}

func redactCILogs(s string) string {
	lines := strings.Split(s, "\n")
	for i, line := range lines {
		lines[i] = redactCILogLine(line)
	}
	return strings.Join(lines, "\n")
}

func redactCILogLine(line string) string {
	lower := strings.ToLower(strings.TrimSpace(line))
	if strings.HasPrefix(lower, "authorization:") {
		parts := strings.SplitN(line, ":", 2)
		if len(parts) == 2 {
			return parts[0] + ": ***"
		}
	}
	if strings.HasPrefix(lower, "bearer ") {
		return "Bearer ***"
	}
	if idx := strings.Index(line, "="); idx > 0 {
		key := strings.ToLower(line[:idx])
		if strings.Contains(key, "token") || strings.Contains(key, "secret") || strings.Contains(key, "pat") || strings.Contains(key, "password") {
			return line[:idx+1] + "***"
		}
	}
	return line
}

func (s *Server) handleCIRunnerReauthenticate(w http.ResponseWriter, r *http.Request) {
	if s.proxyCIRunnerToPeerIfRequested(w, r) {
		return
	}
	id := r.PathValue("id")
	var body ciRunnerSecretsRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	runner := obelisk.FindCIRunner(spec, id)
	if runner == nil {
		s.mu.Unlock()
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	creds, _, err := cirunners.LoadCredentials(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if creds.Runners == nil {
		creds.Runners = map[string]cirunners.RunnerSecrets{}
	}
	cur := creds.Runners[id]
	mergeSecrets(&cur, body)
	creds.Runners[id] = cur
	if err := applyProviderSecretRequirements(runner.Provider, cur); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := cirunners.SaveCredentials(cfg, creds); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	provider := runner.Provider
	runnerID := runner.ID
	saved := *runner
	s.mu.Unlock()
	if provider == obelisk.CIRunnerProviderGitLab {
		_ = os.Remove(filepath.Join(cirunners.WorkDir(s.ciRunnersLibRoot(), runnerID), "config.toml"))
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	s.reconcileCIRunnersNow(ctx)
	spec, _ = config.Load(cfg)
	writeJSON(w, s.buildCIRunnerView(cfg, spec, saved))
}

func (s *Server) ciRunnersLibRoot() string {
	if v := strings.TrimSpace(os.Getenv("OBELISK_LIB_DIR")); v != "" {
		return v
	}
	return filepath.Dir(config.EnsureReadablePath(s.ConfigPath))
}

// InitCIRunnerReconciler stores the parent context and starts the reconcile loop only when the feature is enabled.
func (s *Server) InitCIRunnerReconciler(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 30 * time.Second
	}
	s.ciRunnerLoopMu.Lock()
	s.ciRunnerLoopParent = ctx
	s.ciRunnerLoopEvery = interval
	s.ciRunnerLoopMu.Unlock()
	s.syncCIRunnerReconcileLoop()
}

func (s *Server) ciRunnerReconcileLoopActive() bool {
	s.ciRunnerLoopMu.Lock()
	defer s.ciRunnerLoopMu.Unlock()
	return s.ciRunnerLoopCancel != nil
}

func (s *Server) stopCIRunnerReconcileLoop() {
	s.ciRunnerLoopMu.Lock()
	defer s.ciRunnerLoopMu.Unlock()
	if s.ciRunnerLoopCancel != nil {
		s.ciRunnerLoopCancel()
		s.ciRunnerLoopCancel = nil
	}
}

func (s *Server) syncCIRunnerReconcileLoop() {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	enabled := err == nil && obelisk.CIRunnersFeatureEnabled(spec)

	s.ciRunnerLoopMu.Lock()
	defer s.ciRunnerLoopMu.Unlock()
	if s.ciRunnerLoopParent == nil {
		return
	}
	if !enabled {
		if s.ciRunnerLoopCancel != nil {
			s.ciRunnerLoopCancel()
			s.ciRunnerLoopCancel = nil
		}
		return
	}
	if s.ciRunnerLoopCancel != nil {
		return
	}
	cctx, cancel := context.WithCancel(s.ciRunnerLoopParent)
	s.ciRunnerLoopCancel = cancel
	go s.runCIRunnerReconcileLoop(cctx, s.ciRunnerLoopEvery)
}

func (s *Server) runCIRunnerReconcileLoop(ctx context.Context, interval time.Duration) {
	tick := func() {
		cfg := config.EnsureReadablePath(s.ConfigPath)
		spec, err := config.Load(cfg)
		if err != nil || !obelisk.CIRunnersFeatureEnabled(spec) {
			return
		}
		creds, _, _ := cirunners.LoadCredentials(cfg)
		cctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
		_ = s.ciRunnersManager().Reconcile(cctx, spec, creds)
		cancel()
	}
	tick()
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			tick()
		}
	}
}