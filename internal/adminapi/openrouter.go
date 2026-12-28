package adminapi

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/internal/openroutergateway"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type openRouterAccountView struct {
	ID             string `json:"id"`
	Alias          string `json:"alias,omitempty"`
	Label          string `json:"label"`
	Enabled        bool   `json:"enabled"`
	Kind           string `json:"kind"`
	BaseURL        string `json:"base_url"`
	Notes          string `json:"notes,omitempty"`
	HasAPIKey      bool   `json:"has_api_key"`
	UpstreamLabel  string `json:"upstream_label,omitempty"`
	KeyTail        string `json:"key_tail,omitempty"`
	UpstreamUserID string `json:"upstream_user_id,omitempty"`
	KeyFingerprint string `json:"key_fingerprint,omitempty"`
	// Provider is the detected upstream vendor name (e.g. "Groq"); empty when unrecognised.
	Provider string `json:"provider,omitempty"`
	// NeuronsUsed is today's (UTC) consumed Workers AI neurons for Cloudflare providers (cached).
	NeuronsUsed *float64 `json:"neurons_used,omitempty"`
}

type openRouterConfigResponse struct {
	Enabled             bool                     `json:"enabled"`
	GatewayConfigured   bool                     `json:"gateway_token_configured"`
	GatewayPublicPath   string                   `json:"gateway_public_path"`
	GatewayListenHint   string                   `json:"gateway_direct_path"`
	GatewayLocalBaseURL string                   `json:"gateway_local_base_url"`
	AccessKeys          []gatewaykeys.View       `json:"access_keys"`
	Accounts            []openRouterAccountView  `json:"accounts"`
	Routes              []obelisk.LLMRoute       `json:"routes"`
	Runtime             openroutergateway.Status `json:"runtime"`
}

type patchOpenRouterConfigRequest struct {
	Enabled                *bool `json:"enabled,omitempty"`
	RegenerateGatewayToken *bool `json:"regenerate_gateway_token,omitempty"`
}

type postOpenRouterAccountRequest struct {
	Label   string `json:"label"`
	APIKey  string `json:"api_key"`
	Kind    string `json:"kind,omitempty"`
	BaseURL string `json:"base_url,omitempty"`
	Enabled *bool  `json:"enabled,omitempty"`
	Notes   string `json:"notes,omitempty"`
}

type patchOpenRouterAccountRequest struct {
	Label   *string `json:"label,omitempty"`
	Enabled *bool   `json:"enabled,omitempty"`
	Notes   *string `json:"notes,omitempty"`
	APIKey  *string `json:"api_key,omitempty"`
	BaseURL *string `json:"base_url,omitempty"`
}

func (s *Server) buildOpenRouterConfig(cfg string, spec obelisk.Spec) openRouterConfigResponse {
	creds, _, _ := openrouter.LoadCredentials(cfg)
	var views []openRouterAccountView
	for _, a := range spec.OpenRouterGateway.Accounts {
		_, has := creds.Accounts[a.ID]
		key := strings.TrimSpace(creds.Accounts[a.ID])
		base := obelisk.ProviderBaseURL(a)
		provider := ""
		if d := detectOrDomain(base, key); d != nil {
			provider = d.Name
		}
		var neuronsUsed *float64
		if a.Enabled && has && key != "" && isCloudflareWorkersAI(base) {
			if used, ok := cachedCloudflareNeurons(base, a.KeyFingerprint, key); ok {
				neuronsUsed = &used
			}
		}
		views = append(views, openRouterAccountView{
			Provider:       provider,
			NeuronsUsed:    neuronsUsed,
			Alias:          a.Alias,
			ID:             a.ID,
			Label:          a.Label,
			Enabled:        a.Enabled,
			Kind:           obelisk.NormalizeProviderKind(a.Kind),
			BaseURL:        base,
			Notes:          a.Notes,
			HasAPIKey:      has && key != "",
			UpstreamLabel:  a.UpstreamLabel,
			KeyTail:        a.KeyTail,
			UpstreamUserID: a.UpstreamUserID,
			KeyFingerprint: a.KeyFingerprint,
		})
	}
	rt := openroutergateway.Status{}
	if s.Gateway != nil {
		rt = s.Gateway.Status()
	}
	localBase := gatewayLocalBaseURL(s.GatewayListenAddr)
	return openRouterConfigResponse{
		Enabled:             spec.OpenRouterGateway.Enabled,
		GatewayConfigured:   openrouter.GatewayConfigured(cfg),
		GatewayPublicPath:   "/ai/v1",
		GatewayListenHint:   "http://<host>" + localListenSuffix(s.GatewayListenAddr) + "/api/v1",
		GatewayLocalBaseURL: localBase,
		AccessKeys:          gatewaykeys.Views(creds.AccessKeys),
		Accounts:            views,
		Routes:              append([]obelisk.LLMRoute{}, spec.OpenRouterGateway.Routes...),
		Runtime:             rt,
	}
}

func localListenSuffix(addr string) string {
	if addr == "" {
		return ":8081"
	}
	if strings.HasPrefix(addr, ":") {
		return addr
	}
	if host, port, err := net.SplitHostPort(addr); err == nil && host != "" {
		return ":" + port
	}
	return addr
}

func gatewayLocalBaseURL(addr string) string {
	if addr == "" {
		addr = ":8081"
	}
	if strings.HasPrefix(addr, ":") {
		return "http://127.0.0.1" + addr
	}
	host, port, err := net.SplitHostPort(addr)
	if err == nil {
		if host == "" || host == "0.0.0.0" || host == "::" {
			return "http://127.0.0.1:" + port
		}
		return "http://" + net.JoinHostPort(host, port)
	}
	return "http://" + strings.TrimRight(addr, "/")
}

func (s *Server) reloadGateway() {
	if s.Gateway != nil {
		_ = s.Gateway.Reload()
	}
}

func (s *Server) handleGetOpenRouterConfig(w http.ResponseWriter, _ *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

func (s *Server) handlePatchOpenRouterConfig(w http.ResponseWriter, r *http.Request) {
	var req patchOpenRouterConfigRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if req.Enabled != nil {
		spec.OpenRouterGateway.Enabled = *req.Enabled
	}
	if req.RegenerateGatewayToken != nil && *req.RegenerateGatewayToken {
		creds, _, err := openrouter.LoadCredentials(cfg)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		tok, _, err := gatewaykeys.CreateKey(&creds.AccessKeys, "or-key", "obk_", "Rotated", "never")
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		creds.GatewayToken = ""
		if err := openrouter.SaveCredentials(cfg, creds); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, map[string]string{"gateway_token": tok})
		s.reloadGateway()
		return
	}
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

func newGatewayToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "obk_" + base64.RawURLEncoding.EncodeToString(b), nil
}

func (s *Server) handlePostOpenRouterAccount(w http.ResponseWriter, r *http.Request) {
	var req postOpenRouterAccountRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	apiKey := strings.TrimSpace(req.APIKey)
	if apiKey == "" {
		http.Error(w, "api_key required", http.StatusBadRequest)
		return
	}
	label := strings.TrimSpace(req.Label)
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	kind := obelisk.NormalizeProviderKind(req.Kind)
	baseURL := strings.TrimRight(strings.TrimSpace(req.BaseURL), "/")
	if kind == obelisk.ProviderKindOpenRouter && baseURL == obelisk.OpenRouterAPIBase {
		baseURL = ""
	}
	if err := validateProviderBaseURL(kind, baseURL); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if label != "" {
		if err := obelisk.ValidateProviderLabel(label); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	meta, err := lookupProviderKey(kind, apiKey)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	id := fmt.Sprintf("or-%d", time.Now().UnixNano())
	if label == "" {
		label = id
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if dup, ok := obelisk.FindAccountByFingerprint(spec.OpenRouterGateway.Accounts, meta.Fingerprint, ""); ok {
		writeDuplicateKey(w, dup, meta)
		return
	}
	if obelisk.ProviderLabelTaken(spec.OpenRouterGateway.Accounts, label, "") {
		http.Error(w, fmt.Sprintf("the name %q is already used by another provider", label), http.StatusConflict)
		return
	}
	acc := obelisk.OpenRouterAccount{
		ID: id, Label: label, Enabled: enabled, Kind: kind, BaseURL: baseURL, Notes: strings.TrimSpace(req.Notes),
	}
	applyKeyMetadata(&acc, meta)
	spec.OpenRouterGateway.Accounts = append(spec.OpenRouterGateway.Accounts, acc)
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	creds.Accounts[id] = apiKey
	if err := openrouter.SaveCredentials(cfg, creds); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, map[string]any{
		"account": openRouterAccountView{
			ID:             id,
			Label:          label,
			Enabled:        enabled,
			Kind:           kind,
			BaseURL:        obelisk.ProviderBaseURL(acc),
			HasAPIKey:      true,
			UpstreamLabel:  acc.UpstreamLabel,
			KeyTail:        acc.KeyTail,
			UpstreamUserID: acc.UpstreamUserID,
			KeyFingerprint: acc.KeyFingerprint,
		},
	})
}

// validateProviderBaseURL checks the upstream URL; openrouter defaults when empty, others require one.
func validateProviderBaseURL(kind, baseURL string) error {
	if baseURL == "" {
		if kind == obelisk.ProviderKindOpenAICompat {
			return fmt.Errorf("base_url required for openai_compat providers (e.g. https://api.openai.com/v1)")
		}
		return nil
	}
	u, err := url.Parse(baseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("base_url must be an http(s) URL")
	}
	return nil
}

// lookupProviderKey validates an openrouter key upstream; other providers have no common
// key-introspection endpoint, so only a fingerprint and tail are kept.
func lookupProviderKey(kind, apiKey string) (openrouter.KeyMetadata, error) {
	if kind == obelisk.ProviderKindOpenRouter {
		return openrouter.LookupKey(apiKey)
	}
	tail := apiKey
	if len(tail) > 4 {
		tail = tail[len(tail)-4:]
	}
	return openrouter.KeyMetadata{Fingerprint: openrouter.FingerprintKey(apiKey), KeyTail: tail}, nil
}

func applyKeyMetadata(acc *obelisk.OpenRouterAccount, meta openrouter.KeyMetadata) {
	acc.KeyFingerprint = meta.Fingerprint
	acc.UpstreamLabel = meta.UpstreamLabel
	acc.KeyTail = meta.KeyTail
	acc.UpstreamUserID = meta.CreatorUserID
}

func writeDuplicateKey(w http.ResponseWriter, existing obelisk.OpenRouterAccount, meta openrouter.KeyMetadata) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error":               "duplicate_key",
		"message":             fmt.Sprintf("this OpenRouter key is already in the pool as %q", existing.Label),
		"existing_account_id": existing.ID,
		"existing_label":      existing.Label,
		"upstream_label":      meta.UpstreamLabel,
		"key_tail":            meta.KeyTail,
	})
}

func (s *Server) handlePatchOpenRouterAccount(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		http.Error(w, "id required", http.StatusBadRequest)
		return
	}
	var req patchOpenRouterAccountRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	found := false
	for i, a := range spec.OpenRouterGateway.Accounts {
		if a.ID != id {
			continue
		}
		found = true
		if req.Label != nil {
			label := strings.TrimSpace(*req.Label)
			if label == "" {
				http.Error(w, "name can't be empty", http.StatusBadRequest)
				return
			}
			if label != a.Label {
				if err := obelisk.ValidateProviderLabel(label); err != nil {
					http.Error(w, err.Error(), http.StatusBadRequest)
					return
				}
				if obelisk.ProviderLabelTaken(spec.OpenRouterGateway.Accounts, label, id) {
					http.Error(w, fmt.Sprintf("the name %q is already used by another provider", label), http.StatusConflict)
					return
				}
			}
			spec.OpenRouterGateway.Accounts[i].Label = label
		}
		if req.Enabled != nil {
			spec.OpenRouterGateway.Accounts[i].Enabled = *req.Enabled
		}
		if req.Notes != nil {
			spec.OpenRouterGateway.Accounts[i].Notes = strings.TrimSpace(*req.Notes)
		}
		if req.BaseURL != nil {
			base := strings.TrimRight(strings.TrimSpace(*req.BaseURL), "/")
			kind := obelisk.NormalizeProviderKind(a.Kind)
			if err := validateProviderBaseURL(kind, base); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			spec.OpenRouterGateway.Accounts[i].BaseURL = base
		}
		break
	}
	if !found {
		http.NotFound(w, r)
		return
	}
	if req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "" {
		newKey := strings.TrimSpace(*req.APIKey)
		var kind, base string
		for _, a := range spec.OpenRouterGateway.Accounts {
			if a.ID == id {
				kind, base = obelisk.NormalizeProviderKind(a.Kind), obelisk.ProviderBaseURL(a)
			}
		}
		// OpenRouter keys are checked by the lookup below; others only reveal themselves on use,
		// so refuse a replacement the provider rejects rather than break a working one.
		if kind == obelisk.ProviderKindOpenAICompat {
			if _, status, _ := fetchModelEntries(r.Context(), base, newKey); status == http.StatusUnauthorized || status == http.StatusForbidden {
				http.Error(w, "the provider rejected this API key", http.StatusBadRequest)
				return
			}
		}
		meta, err := lookupProviderKey(kind, newKey)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if dup, ok := obelisk.FindAccountByFingerprint(spec.OpenRouterGateway.Accounts, meta.Fingerprint, id); ok {
			writeDuplicateKey(w, dup, meta)
			return
		}
		creds, _, err := openrouter.LoadCredentials(cfg)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		creds.Accounts[id] = newKey
		if err := openrouter.SaveCredentials(cfg, creds); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		for i, a := range spec.OpenRouterGateway.Accounts {
			if a.ID == id {
				applyKeyMetadata(&spec.OpenRouterGateway.Accounts[i], meta)
				break
			}
		}
	}
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

func (s *Server) handleDeleteOpenRouterAccount(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	out := spec.OpenRouterGateway.Accounts[:0]
	found := false
	for _, a := range spec.OpenRouterGateway.Accounts {
		if a.ID == id {
			found = true
			continue
		}
		out = append(out, a)
	}
	if !found {
		http.NotFound(w, r)
		return
	}
	spec.OpenRouterGateway.Accounts = out
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	delete(creds.Accounts, id)
	if err := openrouter.SaveCredentials(cfg, creds); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := config.Save(cfg, spec); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	writeJSON(w, map[string]string{"deleted": id})
}

func (s *Server) handleOpenRouterTest(w http.ResponseWriter, r *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	creds, _, err := openrouter.LoadCredentials(cfg)
	tok := gatewaykeys.PrimaryValue(creds.AccessKeys)
	if err != nil || tok == "" {
		http.Error(w, "gateway token not configured", http.StatusBadRequest)
		return
	}
	gatewayURL := r.URL.Query().Get("gateway_url")
	if gatewayURL == "" {
		gatewayURL = gatewayLocalBaseURL(s.GatewayListenAddr)
	}
	code, body, err := openroutergateway.PingModels(gatewayURL, tok)
	if err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	ok := code >= 200 && code < 300
	preview := truncate(body, 512)
	msg := ""
	if !ok && strings.Contains(preview, `"error"`) {
		var envelope struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(preview), &envelope) == nil {
			msg = envelope.Error.Message
		}
	}
	writeJSON(w, map[string]any{
		"ok":           ok,
		"status_code":  code,
		"body_preview": preview,
		"message":      msg,
	})
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

type postOpenRouterAccessKeyRequest struct {
	Name                string   `json:"name"`
	ExpiresIn           string   `json:"expires_in"`
	AllowedModels       []string `json:"allowed_models,omitempty"`
	AllowedCapabilities []string `json:"allowed_capabilities,omitempty"`
}

// patchOpenRouterAccessKeyRequest uses pointers so an omitted field is distinct from an empty one:
// "allowed_models": [] clears the allowlist (all models), while omitting it leaves it unchanged.
type patchOpenRouterAccessKeyRequest struct {
	Name                *string   `json:"name,omitempty"`
	Enabled             *bool     `json:"enabled,omitempty"`
	AllowedModels       *[]string `json:"allowed_models,omitempty"`
	AllowedCapabilities *[]string `json:"allowed_capabilities,omitempty"`
}

// normalizeCapabilities validates and orders a key's capability list; empty means all.
func normalizeCapabilities(in []string) ([]string, error) {
	for _, c := range in {
		if !obelisk.IsCapability(c) {
			return nil, fmt.Errorf("unknown capability %q", c)
		}
	}
	var out []string
	for _, c := range obelisk.Capabilities {
		if slices.Contains(in, c) {
			out = append(out, c)
		}
	}
	return out, nil
}

func (s *Server) handlePostOpenRouterAccessKey(w http.ResponseWriter, r *http.Request) {
	var req postOpenRouterAccessKeyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	models, err := gatewaykeys.NormalizeModelIDs(req.AllowedModels)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	capabilities, err := normalizeCapabilities(req.AllowedCapabilities)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if accessKeyNameTaken(creds.AccessKeys, req.Name, "") {
		http.Error(w, "an access key with this name already exists", http.StatusConflict)
		return
	}
	tok, k, err := gatewaykeys.CreateKey(&creds.AccessKeys, "or-key", "obk_", req.Name, req.ExpiresIn)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	gatewaykeys.SetAllowedModels(creds.AccessKeys, k.ID, models)
	gatewaykeys.SetAllowedCapabilities(creds.AccessKeys, k.ID, capabilities)
	creds.GatewayToken = ""
	if err := openrouter.SaveCredentials(cfg, creds); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	views := gatewaykeys.Views(creds.AccessKeys)
	var view gatewaykeys.View
	for _, v := range views {
		if v.ID == k.ID {
			view = v
			break
		}
	}
	writeJSON(w, createAccessKeyResponse{AccessKey: view, Token: tok})
}

func (s *Server) handlePatchOpenRouterAccessKey(w http.ResponseWriter, r *http.Request) {
	var req patchOpenRouterAccessKeyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if req.Name == nil && req.Enabled == nil && req.AllowedModels == nil && req.AllowedCapabilities == nil {
		http.Error(w, "no changes", http.StatusBadRequest)
		return
	}
	var models, capabilities []string
	if req.AllowedCapabilities != nil {
		var err error
		if capabilities, err = normalizeCapabilities(*req.AllowedCapabilities); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	if req.AllowedModels != nil {
		var err error
		models, err = gatewaykeys.NormalizeModelIDs(*req.AllowedModels)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	id := strings.TrimSpace(r.PathValue("id"))
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer openrouter.LockCredentials()()
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if req.Name != nil && accessKeyNameTaken(creds.AccessKeys, *req.Name, id) {
		http.Error(w, "an access key with this name already exists", http.StatusConflict)
		return
	}
	if !patchAccessKeysFromBody(w, &creds.AccessKeys, id, patchGatewayAccessKeyRequest{Name: req.Name, Enabled: req.Enabled}) {
		return
	}
	if req.AllowedModels != nil {
		gatewaykeys.SetAllowedModels(creds.AccessKeys, id, models)
	}
	if req.AllowedCapabilities != nil {
		gatewaykeys.SetAllowedCapabilities(creds.AccessKeys, id, capabilities)
	}
	creds.GatewayToken = ""
	if err := openrouter.SaveCredentials(cfg, creds); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.reloadGateway()
	spec, _ := config.Load(cfg)
	writeJSON(w, s.buildOpenRouterConfig(cfg, spec))
}

func (s *Server) handleGetLLMMetrics(w http.ResponseWriter, r *http.Request) {
	if s.Gateway == nil {
		http.Error(w, "gateway not running", http.StatusServiceUnavailable)
		return
	}
	window, _ := strconv.Atoi(r.URL.Query().Get("window"))
	writeJSON(w, s.Gateway.Metrics(window, r.URL.Query().Get("capability")))
}

func (s *Server) handleResetLLMCircuit(w http.ResponseWriter, r *http.Request) {
	if s.Gateway == nil {
		http.Error(w, "gateway not running", http.StatusServiceUnavailable)
		return
	}
	var req struct {
		AccountID string `json:"account_id"`
		Model     string `json:"model"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.AccountID) == "" {
		http.Error(w, "account_id is required", http.StatusBadRequest)
		return
	}
	cleared := s.Gateway.ResetCircuit(strings.TrimSpace(req.AccountID), strings.TrimSpace(req.Model))
	writeJSON(w, map[string]any{"ok": true, "cleared": cleared})
}
