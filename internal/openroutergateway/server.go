package openroutergateway

import (
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/llmmetrics"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Server is the LLM gateway: an OpenAI-compatible reverse proxy (separate listen port from
// admin API). Route names follow their tiers; other models round-robin across providers.
type Server struct {
	ConfigPath string

	mu            sync.RWMutex
	enabled       bool
	accessKeys    []gatewaykeys.AccessKey
	selector      *Selector
	client        *http.Client
	lastAccountID string
	usage         *gatewaykeys.UsageTracker
	providers     []ProviderInfo
	cooldowns     map[cooldownKey]cooldown
	metrics       *llmmetrics.Recorder
	routes        []obelisk.LLMRoute
	cursors       map[string]uint64 // round-robin position per route tier
}

func NewServer(configPath string) *Server {
	s := &Server{
		ConfigPath: configPath,
		client: &http.Client{
			Timeout: 0,
			Transport: &http.Transport{
				Proxy:                 http.ProxyFromEnvironment,
				ResponseHeaderTimeout: 120 * time.Second,
			},
		},
		selector: NewSelector(nil),
		cursors:  map[string]uint64{},
	}
	metricsDir := ""
	if configPath != "" {
		metricsDir = filepath.Join(config.CredentialsDir(config.EnsureReadablePath(configPath)), "llm-metrics")
	}
	s.metrics = llmmetrics.New(metricsDir)
	path := configPath
	s.usage = gatewaykeys.NewUsageTracker(func(counts map[string]int64) error {
		return openrouter.RecordAccessKeyUsage(path, counts)
	}, 5*time.Second)
	return s
}

// Reload reads obelisk.yaml and credentials from disk.
func (s *Server) Reload() error {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		return err
	}
	creds, _, err := openrouter.LoadCredentials(cfg)
	if err != nil {
		return err
	}
	var upstream []upstreamAccount
	var infos []ProviderInfo
	for _, a := range spec.OpenRouterGateway.Accounts {
		key := strings.TrimSpace(creds.Accounts[a.ID])
		kind := obelisk.NormalizeProviderKind(a.Kind)
		base := obelisk.ProviderBaseURL(a)
		infos = append(infos, ProviderInfo{ID: a.ID, Label: a.Label, Kind: kind, BaseURL: base, Enabled: a.Enabled && key != "" && base != ""})
		if !a.Enabled || key == "" || base == "" {
			continue
		}
		upstream = append(upstream, upstreamAccount{ID: a.ID, Key: key, Label: a.Label, Kind: kind, BaseURL: base})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.providers = infos
	s.enabled = spec.OpenRouterGateway.Enabled && len(upstream) > 0 && gatewaykeys.AnyConfigured(creds.AccessKeys)
	s.accessKeys = creds.AccessKeys
	s.selector = NewSelector(upstream)
	s.routes = spec.OpenRouterGateway.Routes
	return nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", s.handle)
	return mux
}

func bearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if !strings.HasPrefix(strings.ToLower(h), "bearer ") {
		return ""
	}
	return strings.TrimSpace(h[7:])
}

func (s *Server) handle(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	urlPath, rest, ok := canonicalPath(r.URL.Path)
	if !ok {
		writeGatewayJSON(w, http.StatusNotFound, "not found")
		return
	}
	if !pathAllowed(urlPath) {
		writeGatewayJSON(w, http.StatusNotFound, "path not supported in gateway v1")
		return
	}

	s.mu.RLock()
	enabled := s.enabled
	keys := s.accessKeys
	selector := s.selector
	routes := s.routes
	s.mu.RUnlock()

	if !enabled {
		writeGatewayJSON(w, http.StatusServiceUnavailable, "llm gateway disabled or not configured")
		return
	}
	clientTok := bearerToken(r)
	key, ok := gatewaykeys.FindBearer(clientTok, keys)
	if !ok {
		writeGatewayJSON(w, http.StatusUnauthorized, "invalid gateway token")
		return
	}
	if s.usage != nil {
		s.usage.Record(key.ID)
	}
	if selector.Len() == 0 {
		writeGatewayJSON(w, http.StatusServiceUnavailable, "no enabled providers")
		return
	}

	// Retrieving a route by name is answered here; no provider knows it.
	if name, isModel := strings.CutPrefix(urlPath, pathModels+"/"); isModel && r.Method == http.MethodGet {
		if _, ok := findRoute(routes, name); ok {
			if !gatewaykeys.ModelAllowed(key.AllowedModels, name) {
				writeGatewayJSON(w, http.StatusNotFound, "model not found")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(newRouteModel(name))
			return
		}
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeGatewayJSON(w, http.StatusBadRequest, "read body")
		return
	}
	_ = r.Body.Close()
	streaming := bodyStreams(body)

	var decision modelRequestDecision
	if len(key.AllowedModels) > 0 {
		if isInferencePath(urlPath) {
			if body, err = canonicalModelBody(body); err != nil {
				writeGatewayJSON(w, http.StatusBadRequest, err.Error())
				return
			}
		}
		decision = checkModelAccess(r.Method, urlPath, body, key.AllowedModels)
		if decision.status != 0 {
			writeGatewayJSON(w, decision.status, decision.msg)
			return
		}
	}

	inference := isInferencePath(urlPath)
	listModels := urlPath == pathModels && r.Method == http.MethodGet && len(routes) > 0
	model := ""
	var route obelisk.LLMRoute
	routed := false
	if inference {
		if models, _ := requestedModels(body); len(models) > 0 {
			model = models[0]
		}
		route, routed = findRoute(routes, requestModel(body))
	}

	var plan []attempt
	if routed {
		if hasModelFallbacks(body) {
			writeGatewayJSON(w, http.StatusBadRequest, `"models" fallbacks cannot be combined with a route`)
			return
		}
		plan, err = s.planRoute(route, selector.Snapshot(), body)
		if err != nil {
			writeGatewayJSON(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		if len(plan) == 0 {
			writeGatewayJSON(w, http.StatusServiceUnavailable, "route "+route.Name+" has no enabled targets")
			return
		}
	} else {
		for _, acc := range s.preferAvailable(selector.RotateList(), model) {
			plan = append(plan, attempt{acc: acc, model: model, body: body})
		}
	}
	retryable := retryUpstreamStatus
	if routed {
		retryable = retryRouteStatus
	}

	reqStart := time.Now()
	reqID := strconv.FormatInt(reqStart.UnixNano(), 36)
	overBudget := func() bool { return routed && time.Since(reqStart) >= routeFailoverBudget }
	var lastErr error
	for i, a := range plan {
		if i > 0 && overBudget() {
			break
		}
		acc := a.acc
		start := time.Now()
		event := llmmetrics.Event{
			Provider: acc.ID, Model: a.model, Route: route.Name, ReqID: reqID, Stream: streaming, Attempt: i,
		}
		resp, err := s.doUpstream(r, a.body, acc, rest)
		if err != nil {
			if r.Context().Err() != nil {
				return // client went away; not a provider failure
			}
			kind := classifyUpstream(0, err)
			event.ErrKind, event.LatencyMs = kind, time.Since(start).Milliseconds()
			s.recordAttempt(event, inference)
			s.noteFailure(acc.ID, a.model, kind, http.Header{}, routed)
			lastErr = err
			continue
		}
		s.mu.Lock()
		s.lastAccountID = acc.ID
		s.mu.Unlock()

		kind := classifyUpstream(resp.StatusCode, nil)
		event.Status, event.ErrKind = resp.StatusCode, kind
		if retryable(resp.StatusCode) && i < len(plan)-1 && !overBudget() {
			event.LatencyMs = time.Since(start).Milliseconds()
			s.recordAttempt(event, inference)
			s.noteFailure(acc.ID, a.model, kind, resp.Header, routed)
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			continue
		}

		if routed {
			w.Header().Set(headerRoute, route.Name)
			w.Header().Set(headerTarget, acc.ID+"/"+a.model)
			w.Header().Set(headerAttempts, strconv.Itoa(i+1))
		}
		cw := &captureWriter{ResponseWriter: w, start: start}
		switch {
		case listModels:
			writeMergedModels(cw, resp, routes, key.AllowedModels)
		case decision.filterModels:
			writeFilteredModels(cw, resp, key.AllowedModels)
		default:
			forwardResponse(cw, resp)
		}
		if kind == "" {
			s.clearCooldown(acc.ID, a.model)
		} else {
			s.noteFailure(acc.ID, a.model, kind, resp.Header, routed)
		}
		event.PromptTok, event.CompTok = cw.usage()
		if kind == "" {
			if served := cw.servedModel(a.model); served != a.model {
				event.Model, event.Requested = served, a.model
			}
		}
		event.LatencyMs, event.TTFBMs = time.Since(start).Milliseconds(), cw.ttfb.Milliseconds()
		s.recordAttempt(event, inference)
		return
	}
	msg := "upstream failed for all providers"
	if lastErr != nil {
		msg = lastErr.Error()
	}
	writeGatewayJSON(w, http.StatusBadGateway, msg)
}

func findRoute(routes []obelisk.LLMRoute, name string) (obelisk.LLMRoute, bool) {
	for _, r := range routes {
		if r.Name == name {
			return r, true
		}
	}
	return obelisk.LLMRoute{}, false
}

// ProviderInfo is the configured identity of a provider, used to label metrics.
type ProviderInfo struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Kind    string `json:"kind"`
	BaseURL string `json:"base_url"`
	Enabled bool   `json:"enabled"`
}

// CoolingModel is a model on a provider that routes are temporarily skipping.
type CoolingModel struct {
	Model   string `json:"model"`
	Reason  string `json:"reason"`
	UntilMs int64  `json:"until_ms"`
}

// ProviderMetrics is a configured provider joined with its 24h stats and live cooldown.
type ProviderMetrics struct {
	ProviderInfo
	llmmetrics.Stats
	Status          string                  `json:"status"` // healthy | degraded | unhealthy | idle | cooling | disabled
	CooldownUntilMs int64                   `json:"cooldown_until_ms,omitempty"`
	CooldownReason  string                  `json:"cooldown_reason,omitempty"`
	CoolingModels   []CoolingModel          `json:"cooling_models,omitempty"`
	Hourly          []llmmetrics.Hour       `json:"hourly"`
	Models          []llmmetrics.ModelStats `json:"models"`
}

// MetricsView is the admin-facing 24h LLM gateway summary.
type MetricsView struct {
	WindowHours int                `json:"window_hours"`
	Total       llmmetrics.Stats   `json:"total"`
	Hourly      []llmmetrics.Hour  `json:"hourly"`
	Providers   []ProviderMetrics  `json:"providers"`
	Recent      []llmmetrics.Event `json:"recent"`
}

// Metrics returns the rolling 24h metrics for every configured provider.
func (s *Server) Metrics() MetricsView {
	sum := s.metrics.Summarize()
	s.mu.RLock()
	defer s.mu.RUnlock()
	byID := make(map[string]llmmetrics.ProviderStats, len(sum.Providers))
	for _, p := range sum.Providers {
		byID[p.Provider] = p
	}
	now := time.Now()
	out := MetricsView{WindowHours: sum.WindowHours, Total: sum.Total, Hourly: sum.Hourly, Recent: sum.Recent, Providers: []ProviderMetrics{}}
	for _, info := range s.providers {
		pm := ProviderMetrics{ProviderInfo: info, Status: llmmetrics.IdleStatus}
		if ps, ok := byID[info.ID]; ok {
			pm.Stats, pm.Status, pm.Hourly, pm.Models = ps.Stats, ps.Status, ps.Hourly, ps.Models
		} else {
			pm.Hourly = s.metrics.EmptyHourly()
			pm.Models = []llmmetrics.ModelStats{}
		}
		if c, ok := s.cooldowns[cooldownKey{account: info.ID}]; ok && c.until.After(now) {
			pm.Status = "cooling"
			pm.CooldownUntilMs = c.until.UnixMilli()
			pm.CooldownReason = c.reason
		}
		for k, c := range s.cooldowns {
			if k.account == info.ID && k.model != "" && c.until.After(now) {
				pm.CoolingModels = append(pm.CoolingModels, CoolingModel{Model: k.model, Reason: c.reason, UntilMs: c.until.UnixMilli()})
			}
		}
		slices.SortFunc(pm.CoolingModels, func(a, b CoolingModel) int { return strings.Compare(a.Model, b.Model) })
		if !info.Enabled {
			pm.Status = "disabled"
		}
		out.Providers = append(out.Providers, pm)
	}
	return out
}

// Status returns a snapshot for admin API.
type Status struct {
	Enabled       bool   `json:"enabled"`
	Configured    bool   `json:"configured"`
	LastAccountID string `json:"last_account_id,omitempty"`
	AccountCount  int    `json:"enabled_account_count"`
}

func (s *Server) Status() Status {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return Status{
		Enabled:       s.enabled,
		Configured:    gatewaykeys.AnyConfigured(s.accessKeys),
		LastAccountID: s.lastAccountID,
		AccountCount:  s.selector.Len(),
	}
}

// PingModels calls upstream GET /api/v1/models using the gateway token against local gateway addr.
func PingModels(gatewayHTTP string, gatewayToken string) (int, string, error) {
	req, err := http.NewRequest(http.MethodGet, strings.TrimRight(gatewayHTTP, "/")+"/api/v1/models", nil)
	if err != nil {
		return 0, "", err
	}
	req.Header.Set("Authorization", "Bearer "+gatewayToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return resp.StatusCode, string(data), nil
}

// BuildSelectorFromSpec is used in tests.
func BuildSelectorFromSpec(spec obelisk.Spec, creds openrouter.CredentialsFile) *Selector {
	var upstream []upstreamAccount
	for _, a := range spec.OpenRouterGateway.Accounts {
		if !a.Enabled {
			continue
		}
		if key := strings.TrimSpace(creds.Accounts[a.ID]); key != "" {
			upstream = append(upstream, upstreamAccount{ID: a.ID, Key: key, BaseURL: obelisk.ProviderBaseURL(a)})
		}
	}
	return NewSelector(upstream)
}

// JSONError for tests.
func JSONError(msg string) string {
	b, _ := json.Marshal(map[string]string{"error": msg})
	return string(b)
}
