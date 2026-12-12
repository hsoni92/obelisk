package adminapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/deployments"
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

// RunDeploymentReaper keeps crash-looping and leaked deployment containers in
// check until ctx is cancelled. It is a no-op where Docker is unavailable.
func (s *Server) RunDeploymentReaper(ctx context.Context) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		return
	}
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
	images, err := mgr.Registry.ListImages(r.Context(), cred)
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"images": images})
}

func (s *Server) handleListRegistryTags(w http.ResponseWriter, r *http.Request) {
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

func (s *Server) handleListDeployments(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, map[string]any{"deployments": mgr.Store.ListDeployments()})
}

func (s *Server) handleCreateDeployment(w http.ResponseWriter, r *http.Request) {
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
	created, err := mgr.Store.CreateDeployment(req)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Kick off initial pull & start asynchronously so creation returns immediately.
	go func(id string) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		_, _ = mgr.UpdateToDigest(ctx, id, "", "manual")
	}(created.ID)

	writeDeployJSON(w, http.StatusCreated, created)
}

func (s *Server) handleGetDeployment(w http.ResponseWriter, r *http.Request) {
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
	rollouts := mgr.Store.ListRolloutEvents(id)
	writeDeployJSON(w, http.StatusOK, map[string]any{
		"deployment": dep,
		"rollouts":   rollouts,
	})
}

func (s *Server) handlePatchDeploymentByID(w http.ResponseWriter, r *http.Request) {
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
		Tag             *string                  `json:"tag"`
		UpdatePolicy    *deployments.UpdatePolicy `json:"update_policy"`
		HealthCheckPath *string                  `json:"health_check_path"`
		AutoExpose      *bool                    `json:"auto_expose"`
		ProjectID       *string                  `json:"project_id"`
		EnvVars         []deployments.EnvVar     `json:"env_vars"`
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
	if patch.AutoExpose != nil {
		existing.AutoExpose = *patch.AutoExpose
	}
	if patch.ProjectID != nil {
		existing.ProjectID = *patch.ProjectID
	}
	if patch.EnvVars != nil {
		existing.EnvVars = patch.EnvVars
	}
	updated, err := mgr.Store.UpdateDeployment(existing)
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteDeployment(w http.ResponseWriter, r *http.Request) {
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
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dep, err := mgr.CheckDeployment(r.Context(), r.PathValue("id"))
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

func (s *Server) handleUpdateDeployment(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	dep, err := mgr.UpdateToDigest(r.Context(), r.PathValue("id"), "", "manual")
	if err != nil {
		writeDeployJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

func (s *Server) handleRollbackDeployment(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var body struct {
		TargetDigest string `json:"target_digest"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	dep, err := mgr.RollbackDeployment(r.Context(), r.PathValue("id"), body.TargetDigest)
	if err != nil {
		writeDeployJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeDeployJSON(w, http.StatusOK, dep)
}

func (s *Server) handleDeploymentLogs(w http.ResponseWriter, r *http.Request) {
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
}

// handleListUnmanagedContainers lists Docker containers that Obelisk started
// for deployments it no longer tracks.
func (s *Server) handleListUnmanagedContainers(w http.ResponseWriter, r *http.Request) {
	mgr, err := s.deploymentsManager()
	if err != nil {
		writeDeployJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	list, err := mgr.ListUnmanaged(r.Context())
	if err != nil {
		// No Docker on this host: nothing to show rather than an error banner.
		writeDeployJSON(w, http.StatusOK, map[string]any{"containers": []unmanagedContainer{}, "docker_available": false})
		return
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
	writeDeployJSON(w, http.StatusOK, map[string]any{"containers": out, "docker_available": true})
}

func (s *Server) handleDeleteUnmanagedContainer(w http.ResponseWriter, r *http.Request) {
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
