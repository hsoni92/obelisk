package vault

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

// Server is the external vault HTTP API (bearer tokens).
type Server struct {
	Store *Store
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /v1/projects/{project}/environments/{env}/secrets/{name}", s.handleGetSecret)
	mux.HandleFunc("GET /v1/projects/{project}/environments/{env}/secrets", s.handleListSecrets)
	mux.HandleFunc("PUT /v1/projects/{project}/environments/{env}/secrets/{name}", s.handlePutSecret)
	mux.HandleFunc("DELETE /v1/projects/{project}/environments/{env}/secrets/{name}", s.handleDeleteSecret)
	mux.HandleFunc("GET /v1/projects/{project}/environments/{env}/env", s.handleExportEnv)

	// OpenBao / Vault KV v2 compatibility shim (zero-install external consumers, ESO, SDKs).
	mux.HandleFunc("GET /v1/secret/data/{project}/{env}", s.handleKV2GetEnv)
	mux.HandleFunc("GET /v1/secret/data/{project}/{env}/{name}", s.handleKV2GetSecret)
	mux.HandleFunc("POST /v1/secret/data/{project}/{env}/{name}", s.handleKV2PutSecret)
	mux.HandleFunc("PUT /v1/secret/data/{project}/{env}/{name}", s.handleKV2PutSecret)
	mux.HandleFunc("DELETE /v1/secret/data/{project}/{env}/{name}", s.handleDeleteSecret)
	mux.HandleFunc("GET /v1/secret/metadata/{project}/{env}", s.handleKV2ListMetadata)
	mux.HandleFunc("GET /v1/secret/metadata/{project}/{env}/", s.handleKV2ListMetadata)

	// OpenBao / Vault token introspection endpoints.
	mux.HandleFunc("GET /v1/auth/token/lookup-self", s.handleTokenLookupSelf)
	mux.HandleFunc("POST /v1/auth/token/renew-self", s.handleTokenRenewSelf)
	return mux
}

func (s *Server) handleListSecrets(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	if err := s.auth(r, project, env, false); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	reveal := r.URL.Query().Get("values") == "true"
	list, err := s.Store.ListSecrets(r.Context(), project, env, reveal)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, list)
}

func (s *Server) handleGetSecret(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	name := r.PathValue("name")
	if err := s.auth(r, project, env, false); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	sec, err := s.Store.GetSecret(r.Context(), project, env, name)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, sec)
}

func (s *Server) handlePutSecret(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	name := r.PathValue("name")
	if err := s.auth(r, project, env, true); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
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
	if err := s.Store.PutSecret(r.Context(), project, env, name, body.Value, body.Description); err != nil {
		s.writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteSecret(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	name := r.PathValue("name")
	if err := s.auth(r, project, env, true); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if err := s.Store.DeleteSecret(r.Context(), project, env, name); err != nil {
		s.writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleExportEnv(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	if err := s.auth(r, project, env, false); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if strings.EqualFold(r.URL.Query().Get("format"), "json") {
		secrets, err := s.Store.ListSecrets(r.Context(), project, env, true)
		if err != nil {
			s.writeErr(w, err)
			return
		}
		out := make(map[string]string, len(secrets))
		for _, sec := range secrets {
			out[sec.Name] = sec.Value
		}
		writeJSON(w, out)
		return
	}
	body, err := s.Store.ExportDotenv(r.Context(), project, env)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte(body))
}

func (s *Server) auth(r *http.Request, project, env string, write bool) error {
	tok := extractToken(r)
	if tok == "" {
		return ErrAuth
	}
	return s.Store.CheckToken(r.Context(), tok, project, env, write)
}

func (s *Server) writeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		http.Error(w, "not found", http.StatusNotFound)
	case errors.Is(err, ErrLocked):
		http.Error(w, "vault locked", http.StatusServiceUnavailable)
	default:
		http.Error(w, err.Error(), http.StatusBadRequest)
	}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}