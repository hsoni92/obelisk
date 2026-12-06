package adminapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/vault"
)

func (s *Server) vaultStore() (*vault.Store, error) {
	if s.Vault == nil {
		return nil, errors.New("vault not configured")
	}
	return s.Vault, nil
}

func (s *Server) handleVaultStatus(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	rev, _ := vault.Revision(s.ConfigPath)
	writeJSON(w, map[string]any{
		"revision": rev,
		"unlocked": store.Unlocked(),
	})
}

func (s *Server) handleVaultListProjects(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	list, err := store.ListProjects(r.Context())
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, list)
}

func (s *Server) handleVaultCreateProject(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	p, err := store.CreateProject(r.Context(), body.Name)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, p)
}

func (s *Server) handleVaultListEnvironments(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	list, err := store.ListEnvironments(r.Context(), r.PathValue("project"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, list)
}

func (s *Server) handleVaultCreateEnvironment(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	e, err := store.CreateEnvironment(r.Context(), r.PathValue("project"), body.Name)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, e)
}

func (s *Server) handleVaultListSecrets(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	include := r.URL.Query().Get("values") == "true"
	list, err := store.ListSecrets(r.Context(), r.PathValue("project"), r.PathValue("env"), include)
	if err != nil {
		vaultHTTPError(w, err)
		return
	}
	writeJSON(w, list)
}

func (s *Server) handleVaultPutSecret(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Value       string `json:"value"`
		Description string `json:"description"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	err = store.PutSecret(r.Context(), r.PathValue("project"), r.PathValue("env"), r.PathValue("name"), body.Value, body.Description)
	if err != nil {
		vaultHTTPError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleVaultDeleteSecret(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	if err := store.DeleteSecret(r.Context(), r.PathValue("project"), r.PathValue("env"), r.PathValue("name")); err != nil {
		vaultHTTPError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleVaultExportEnv(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	body, err := store.ExportDotenv(r.Context(), r.PathValue("project"), r.PathValue("env"))
	if err != nil {
		vaultHTTPError(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte(body))
}

func (s *Server) handleVaultCreateToken(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	var body struct {
		ProjectID string `json:"project_id"`
		Env       string `json:"environment"`
		Label     string `json:"label"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	plain, err := store.CreateReadToken(r.Context(), body.ProjectID, body.Env, body.Label)
	if err != nil {
		vaultHTTPError(w, err)
		return
	}
	writeJSON(w, map[string]string{"token": plain})
}

func vaultHTTPError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, vault.ErrNotFound):
		http.Error(w, "not found", http.StatusNotFound)
	case errors.Is(err, vault.ErrLocked):
		http.Error(w, "vault locked: unlock blueprint crypto", http.StatusServiceUnavailable)
	default:
		msg := strings.TrimSpace(err.Error())
		if msg == "" {
			msg = "error"
		}
		http.Error(w, msg, http.StatusBadRequest)
	}
}
func (s *Server) handleVaultDeleteProject(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	if err := store.DeleteProject(r.Context(), r.PathValue("project")); err != nil {
		vaultHTTPError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleVaultDeleteEnvironment(w http.ResponseWriter, r *http.Request) {
	store, err := s.vaultStore()
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	if err := store.DeleteEnvironment(r.Context(), r.PathValue("project"), r.PathValue("env")); err != nil {
		vaultHTTPError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
