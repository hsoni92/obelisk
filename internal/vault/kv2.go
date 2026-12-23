package vault

import (
	"encoding/json"
	"net/http"
	"strings"
)

// extractToken accepts both Authorization: Bearer <tok> and OpenBao/Vault's
// X-Vault-Token: <tok> header.
func extractToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		if tok := strings.TrimSpace(strings.TrimPrefix(h, "Bearer ")); tok != "" {
			return tok
		}
	}
	return strings.TrimSpace(r.Header.Get("X-Vault-Token"))
}

// handleKV2GetEnv returns all secrets in an environment using the OpenBao KV v2
// response envelope, enabling External Secrets Operator dataFrom.extract.
func (s *Server) handleKV2GetEnv(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	if err := s.auth(r, project, env, false); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	secrets, err := s.Store.ListSecrets(r.Context(), project, env, true)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	data := make(map[string]string, len(secrets))
	for _, sec := range secrets {
		data[sec.Name] = sec.Value
	}
	writeJSON(w, map[string]any{
		"data": map[string]any{
			"data": data,
			"metadata": map[string]any{
				"version":       1,
				"deletion_time": "",
				"destroyed":     false,
			},
		},
	})
}

// handleKV2GetSecret returns a single secret using the OpenBao KV v2 envelope.
func (s *Server) handleKV2GetSecret(w http.ResponseWriter, r *http.Request) {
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
	writeJSON(w, map[string]any{
		"data": map[string]any{
			"data": map[string]string{
				"value": sec.Value,
				name:    sec.Value,
			},
			"metadata": map[string]any{
				"created_time":  sec.UpdatedAt,
				"version":       1,
				"deletion_time": "",
				"destroyed":     false,
			},
		},
	})
}

// handleKV2PutSecret writes a single secret from either {"data":{"value":"..."}}
// (OpenBao KV v2) or {"value":"..."}.
func (s *Server) handleKV2PutSecret(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	name := r.PathValue("name")
	if err := s.auth(r, project, env, true); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	var body struct {
		Value       string            `json:"value"`
		Description string            `json:"description"`
		Data        map[string]string `json:"data"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	val := body.Value
	if val == "" && body.Data != nil {
		if v, ok := body.Data["value"]; ok {
			val = v
		} else if v, ok := body.Data[name]; ok {
			val = v
		}
	}
	if err := s.Store.PutSecret(r.Context(), project, env, name, val, body.Description); err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, map[string]any{
		"data": map[string]any{
			"version":   1,
			"destroyed": false,
		},
	})
}

// handleKV2ListMetadata lists secret key names in an environment for OpenBao KV v2.
func (s *Server) handleKV2ListMetadata(w http.ResponseWriter, r *http.Request) {
	project := r.PathValue("project")
	env := r.PathValue("env")
	if err := s.auth(r, project, env, false); err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	secrets, err := s.Store.ListSecrets(r.Context(), project, env, false)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	keys := make([]string, 0, len(secrets))
	for _, sec := range secrets {
		keys = append(keys, sec.Name)
	}
	writeJSON(w, map[string]any{
		"data": map[string]any{
			"keys": keys,
		},
	})
}

// handleTokenLookupSelf implements GET /v1/auth/token/lookup-self for OpenBao/Vault SDKs and ESO.
func (s *Server) handleTokenLookupSelf(w http.ResponseWriter, r *http.Request) {
	tok := extractToken(r)
	if tok == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	info, err := s.Store.LookupToken(r.Context(), tok)
	if err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	mode := "write"
	if info.ReadOnly {
		mode = "read"
	}
	meta := map[string]string{"project": info.Project}
	if info.Env != "" {
		meta["env"] = info.Env
	}
	writeJSON(w, map[string]any{
		"data": map[string]any{
			"id":        info.ID,
			"policies":  []string{"vault-" + info.Project + "-" + mode},
			"meta":      meta,
			"ttl":       0,
			"renewable": false,
		},
	})
}

// handleTokenRenewSelf implements POST /v1/auth/token/renew-self as a compatibility no-op.
func (s *Server) handleTokenRenewSelf(w http.ResponseWriter, r *http.Request) {
	tok := extractToken(r)
	if tok == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	info, err := s.Store.LookupToken(r.Context(), tok)
	if err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	mode := "write"
	if info.ReadOnly {
		mode = "read"
	}
	writeJSON(w, map[string]any{
		"auth": map[string]any{
			"client_token": tok,
			"policies":     []string{"vault-" + info.Project + "-" + mode},
			"lease_duration": 0,
			"renewable":    false,
		},
	})
}
