package openroutergateway

import (
	"context"
	"encoding/json"
	"errors"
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

// Server is the model gateway (separate listen port from admin API): one OpenAI-style API over
// every configured provider. Route names follow their tiers; other models go to the providers
// that serve them.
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
	health        map[cooldownKey]targetHealth
	metrics       *llmmetrics.Recorder
	routes        []obelisk.LLMRoute
	cursors       map[string]uint64 // round-robin position per route tier
	listings      map[string]providerListing
	aliases       map[string]string // provider alias → account id, disabled providers included
	jobSecret     []byte
}

func NewServer(configPath string) *Server {
	s := &Server{
		ConfigPath: configPath,
		client: &http.Client{
			Timeout: 0,
			Transport: &http.Transport{
				Proxy: http.ProxyFromEnvironment,
				// Image and speech calls can take minutes before the first byte.
				ResponseHeaderTimeout: 5 * time.Minute,
			},
		},
		selector: NewSelector(nil),
		cursors:  map[string]uint64{},
		listings: map[string]providerListing{},
	}
	metricsDir, credsDir := "", ""
	if configPath != "" {
		credsDir = config.CredentialsDir(config.EnsureReadablePath(configPath))
		metricsDir = filepath.Join(credsDir, "llm-metrics")
	}
	s.metrics = llmmetrics.New(metricsDir)
	s.jobSecret = loadJobSecret(credsDir)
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
	aliases := map[string]string{}
	for _, a := range spec.OpenRouterGateway.Accounts {
		key := strings.TrimSpace(creds.Accounts[a.ID])
		kind := obelisk.NormalizeProviderKind(a.Kind)
		base := obelisk.ProviderBaseURL(a)
		aliases[a.Alias] = a.ID
		infos = append(infos, ProviderInfo{ID: a.ID, Label: a.Label, Kind: kind, BaseURL: base, Enabled: a.Enabled && key != "" && base != ""})
		if !a.Enabled || key == "" || base == "" {
			continue
		}
		upstream = append(upstream, upstreamAccount{ID: a.ID, Key: key, Label: a.Label, Kind: kind, BaseURL: base, Alias: a.Alias})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.providers = infos
	s.aliases = aliases
	// A replaced key starts fresh: what failed with the old one says nothing about it.
	for _, old := range s.selector.Snapshot() {
		for _, acc := range upstream {
			if acc.ID == old.ID && acc.Key != old.Key {
				for k := range s.cooldowns {
					if k.account == acc.ID {
						delete(s.cooldowns, k)
					}
				}
			}
		}
	}
	s.enabled = spec.OpenRouterGateway.Enabled && len(upstream) > 0 && gatewaykeys.AnyConfigured(creds.AccessKeys)
	s.accessKeys = creds.AccessKeys
	s.selector = NewSelector(upstream)
	s.routes = spec.OpenRouterGateway.Routes
	s.listings = map[string]providerListing{}
	if s.enabled {
		// Learn who serves what, so direct model ids go to a provider that has them.
		for _, acc := range upstream {
			go s.listModels(context.Background(), acc)
		}
	}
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
		// Anthropic-style clients of /messages send x-api-key.
		return strings.TrimSpace(r.Header.Get("x-api-key"))
	}
	return strings.TrimSpace(h[7:])
}

func (s *Server) handle(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	_, rest, ok := canonicalPath(r.URL.Path)
	if !ok {
		writeGatewayJSON(w, http.StatusNotFound, "not found")
		return
	}

	s.mu.RLock()
	enabled := s.enabled
	keys := s.accessKeys
	selector := s.selector
	routes := s.routes
	s.mu.RUnlock()

	if !enabled {
		writeGatewayJSON(w, http.StatusServiceUnavailable, "model gateway disabled or not configured")
		return
	}
	key, ok := gatewaykeys.FindBearer(bearerToken(r), keys)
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

	if r.Method == http.MethodGet {
		switch {
		case rest == pathModels:
			s.serveModels(w, r, key, selector.Snapshot(), routes)
			return
		case strings.HasPrefix(rest, pathModels+"/"):
			s.serveModel(w, r, key, selector.Snapshot(), routes, rest)
			return
		case rest == "/generation" || strings.HasPrefix(rest, "/generation/"):
			s.serveGeneration(w, r, key, selector.Snapshot(), rest)
			return
		}
	}
	if kind, id, tail, ok := jobPath(r.Method, rest); ok {
		s.serveJob(w, r, key, selector.Snapshot(), kind, id, tail)
		return
	}
	ep, ok := findEndpoint(rest)
	if !ok || r.Method != http.MethodPost {
		writeGatewayJSON(w, http.StatusNotFound, "path not supported by the model gateway")
		return
	}
	s.serveInference(w, r, key, ep, rest, selector, routes)
}

// lookup sends a GET to each account in turn until one knows the answer.
func (s *Server) lookup(w http.ResponseWriter, r *http.Request, accounts []upstreamAccount, rest string) {
	for i, acc := range accounts {
		resp, err := s.doUpstream(r, nil, acc, rest)
		if err != nil {
			continue
		}
		if i < len(accounts)-1 && retryable(classSync, true, resp.StatusCode) {
			resp.Body.Close()
			continue
		}
		forwardResponse(w, resp)
		return
	}
	writeGatewayJSON(w, http.StatusBadGateway, "provider unreachable")
}

// serveModel answers GET /models/{id}. Hidden models look exactly like unknown ones.
func (s *Server) serveModel(w http.ResponseWriter, r *http.Request, key gatewaykeys.AccessKey, accounts []upstreamAccount, routes []obelisk.LLMRoute, rest string) {
	name := strings.TrimPrefix(rest, pathModels+"/")
	if route, ok := findRoute(routes, name); ok {
		if !routeAllowed(key.AllowedModels, route.Name) || !capabilityAllowed(key, routeCapability(route)) {
			writeGatewayJSON(w, http.StatusNotFound, "model not found")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(newRouteModel(route))
		return
	}
	id, suffix := name, ""
	if m := modelEndpointsRe.FindStringSubmatch(rest); m != nil {
		id, suffix = m[1], "/endpoints"
	}
	if len(key.AllowedModels) > 0 && (suffix == "" || !s.modelAllowed(key.AllowedModels, id)) {
		writeGatewayJSON(w, http.StatusNotFound, "model not found")
		return
	}
	if model, accountID, pinned := s.splitModel(id); pinned {
		acc, ok := findAccount(accounts, accountID)
		if !ok {
			writeGatewayJSON(w, http.StatusNotFound, "model not found")
			return
		}
		if suffix == "" && isCloudflareWorkersAI(acc.BaseURL) {
			listed, fail := s.listModels(r.Context(), acc)
			if fail != nil {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(fail.status)
				_, _ = w.Write(fail.body)
				return
			}
			for _, m := range listed {
				if m.id == model {
					fields := make(map[string]json.RawMessage, len(m.fields)+2)
					for k, v := range m.fields {
						fields[k] = v
					}
					if m.capability != "" {
						fields["capability"], _ = json.Marshal(m.capability)
					}
					fields["id"], _ = json.Marshal(id)
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(fields)
					return
				}
			}
			writeGatewayJSON(w, http.StatusNotFound, "model not found")
			return
		}
		accounts, rest = []upstreamAccount{acc}, pathModels+"/"+model+suffix
	}
	s.lookup(w, r, accounts, rest)
}

// serveGeneration finds a past generation; only the account that made it knows the id.
func (s *Server) serveGeneration(w http.ResponseWriter, r *http.Request, key gatewaykeys.AccessKey, accounts []upstreamAccount, rest string) {
	// Stored prompts may belong to another key or a model this one may not use.
	if rest != "/generation" && (len(key.AllowedModels) > 0 || len(key.AllowedCapabilities) > 0) {
		writeGatewayJSON(w, http.StatusForbidden, "not allowed for this access key")
		return
	}
	s.lookup(w, r, accounts, rest)
}

// batchCapability is the capability of the endpoint a batch runs, "" for one the gateway doesn't
// know (which capability-limited keys may then not use).
func batchCapability(body []byte) string {
	var doc struct {
		Endpoint string `json:"endpoint"`
	}
	_ = json.Unmarshal(body, &doc)
	ep, ok := findEndpoint(strings.TrimPrefix(doc.Endpoint, "/v1"))
	if !ok || ep.class == classJob {
		return ""
	}
	return ep.capability
}

// batchInputField returns the field naming an input the gateway can't inspect, or "".
func batchInputField(body []byte) string {
	var doc map[string]json.RawMessage
	_ = json.Unmarshal(body, &doc)
	for _, field := range []string{"input", "input_file_id"} {
		if _, ok := doc[field]; ok {
			return field
		}
	}
	return ""
}

// directAccounts orders the accounts for a model that names no route: the ones that serve it,
// taking turns.
func (s *Server) directAccounts(selector *Selector, model string) []upstreamAccount {
	all := selector.RotateList()
	if model == "" {
		return all
	}
	serving := s.serving(selector.Snapshot(), model)
	if len(serving) == len(all) {
		return all
	}
	// A subset needs its own turn counter; rotating the whole pool and filtering would skew it.
	key := "direct"
	for _, a := range serving {
		key += "/" + a.ID
	}
	s.mu.Lock()
	start := int(s.cursors[key] % uint64(len(serving)))
	s.cursors[key]++
	s.mu.Unlock()
	return append(serving[start:len(serving):len(serving)], serving[:start]...)
}

func (s *Server) serveInference(w http.ResponseWriter, r *http.Request, key gatewaykeys.AccessKey, ep endpoint, rest string, selector *Selector, routes []obelisk.LLMRoute) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRequestBody))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeGatewayJSON(w, http.StatusRequestEntityTooLarge, "request body is larger than 100 MB")
			return
		}
		writeGatewayJSON(w, http.StatusBadRequest, "could not read the request body")
		return
	}
	body, err := parseBody(r.Header.Get("Content-Type"), raw)
	if err != nil {
		writeGatewayJSON(w, http.StatusBadRequest, err.Error())
		return
	}
	// Uploads only where files belong; elsewhere a provider might read the body as JSON.
	if body.boundary != "" && ep.path != "/audio/transcriptions" && ep.path != "/videos" {
		writeGatewayJSON(w, http.StatusBadRequest, "send a JSON body to "+rest)
		return
	}
	capability := ep.capability
	if ep.path == "/batches" {
		capability = batchCapability(raw)
		if field := batchInputField(raw); field != "" && len(key.AllowedModels) > 0 {
			writeGatewayJSON(w, http.StatusForbidden, `"`+field+`" can name other models and is not allowed for this access key`)
			return
		}
	}
	if !capabilityAllowed(key, capability) {
		writeGatewayJSON(w, http.StatusForbidden, "this kind of call is not allowed for this access key")
		return
	}
	if len(key.AllowedModels) > 0 {
		var status int
		allows := func(model string) bool { return s.modelAllowed(key.AllowedModels, model) }
		if body, status, err = restrictBody(body, allows); err != nil {
			writeGatewayJSON(w, status, err.Error())
			return
		}
	}

	route, routed := findRoute(routes, body.model)
	model, pinnedTo, pinned := s.splitModel(body.model)
	pinned = pinned && !routed
	if body.hasModels && body.boundary == "" {
		names, _ := requestedModels(body.raw)
		if pinned || slices.ContainsFunc(names, func(n string) bool { _, _, ok := s.splitModel(n); return ok }) {
			writeGatewayJSON(w, http.StatusBadRequest, `"models" fallbacks cannot be combined with a provider/model name`)
			return
		}
	}
	var plan []attempt
	if routed {
		if want := routeCapability(route); want != capability {
			writeGatewayJSON(w, http.StatusBadRequest, `"`+route.Name+`" is a `+want+` route; it can't serve `+rest)
			return
		}
		if body.hasModels {
			writeGatewayJSON(w, http.StatusBadRequest, `"models" fallbacks cannot be combined with a route`)
			return
		}
		plan, err = s.planRoute(route, selector.Snapshot(), body)
		if err != nil {
			writeGatewayJSON(w, http.StatusBadRequest, err.Error())
			return
		}
		if len(plan) == 0 {
			writeGatewayJSON(w, http.StatusServiceUnavailable, "route "+route.Name+" has no enabled targets")
			return
		}
	} else if pinned {
		acc, ok := findAccount(selector.Snapshot(), pinnedTo)
		if !ok {
			writeGatewayJSON(w, http.StatusServiceUnavailable, "the provider of "+body.model+" is not enabled")
			return
		}
		// A second spelling of "model" would reach the provider with the suffix still on it.
		if body.boundary == "" {
			if body.raw, err = canonicalModelBody(body.raw); err != nil {
				writeGatewayJSON(w, http.StatusBadRequest, err.Error())
				return
			}
		}
		rewritten, err := body.withModel(model, "")
		if err != nil {
			writeGatewayJSON(w, http.StatusBadRequest, err.Error())
			return
		}
		plan = []attempt{{acc: acc, model: model, body: rewritten}}
	} else {
		for _, acc := range s.preferAvailable(s.directAccounts(selector, body.model), body.model) {
			plan = append(plan, attempt{acc: acc, model: body.model, body: body.raw})
		}
	}

	reqStart := time.Now()
	reqID := strconv.FormatInt(reqStart.UnixNano(), 36)
	overBudget := func() bool { return routed && time.Since(reqStart) >= routeFailoverBudget }
	status, message := http.StatusBadGateway, "upstream failed for all providers"
	for i, a := range plan {
		if i > 0 && overBudget() {
			break
		}
		acc := a.acc
		start := time.Now()
		event := llmmetrics.Event{
			Provider: acc.ID, Model: a.model, Capability: capability, Route: route.Name,
			ReqID: reqID, Stream: body.stream, Attempt: i,
		}
		more := func() bool { return i < len(plan)-1 && !overBudget() }
		resp, err := s.doUpstream(r, a.body, acc, rest)
		if err != nil {
			if r.Context().Err() != nil {
				return // client went away; not a provider failure
			}
			kind := classifyUpstream(0, err)
			again := (ep.class == classSync || neverSent(err)) && more()
			event.ErrKind, event.LatencyMs, event.Retried = kind, time.Since(start).Milliseconds(), again
			s.recordAttempt(event)
			s.noteFailure(acc.ID, a.model, kind, http.Header{}, routed)
			status, message = http.StatusBadGateway, "provider unreachable"
			if kind == llmmetrics.KindTimeout {
				status, message = http.StatusGatewayTimeout, "provider timed out"
			}
			if !again {
				break
			}
			continue
		}
		s.mu.Lock()
		s.lastAccountID = acc.ID
		s.mu.Unlock()

		kind := classifyUpstream(resp.StatusCode, nil)
		event.Status, event.ErrKind = resp.StatusCode, kind
		if kind == llmmetrics.KindAuth {
			logUpstreamAuthFailure(resp, acc, a.model)
		}
		again := retryable(ep.class, routed, resp.StatusCode) ||
			(routed && resp.StatusCode == http.StatusBadRequest && targetUnsupported(resp))
		if again && more() {
			event.LatencyMs, event.Retried = time.Since(start).Milliseconds(), true
			s.recordAttempt(event)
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
		if ep.class == classJob && resp.StatusCode < 300 {
			s.writeJob(cw, resp, jobRef{Account: acc.ID, Key: key.ID, Capability: capability})
		} else {
			forwardResponse(cw, resp)
		}
		if kind == "" {
			s.recordSuccess(acc.ID, a.model, time.Since(start).Milliseconds())
		} else {
			s.noteFailure(acc.ID, a.model, kind, resp.Header, routed)
		}
		event.PromptTok, event.CompTok = cw.usage()
		event.Cost = cw.cost()
		if kind == "" {
			if served := cw.servedModel(a.model); served != a.model {
				event.Model, event.Requested = served, a.model
			}
		}
		event.LatencyMs, event.TTFBMs = time.Since(start).Milliseconds(), cw.ttfb.Milliseconds()
		s.recordAttempt(event)
		return
	}
	writeGatewayJSON(w, status, message)
}

// ProviderInfo is the configured identity of a provider, used to label metrics.
type ProviderInfo struct {
	Alias   string `json:"-"`
	ID      string `json:"id"`
	Label   string `json:"label"`
	Kind    string `json:"kind"`
	BaseURL string `json:"base_url"`
	Enabled bool   `json:"enabled"`
}

// CoolingModel is a model on a provider whose circuit is open or half-open.
type CoolingModel struct {
	Model    string `json:"model"`
	Reason   string `json:"reason"`
	State    string `json:"state,omitempty"`
	Failures int    `json:"failures,omitempty"`
	UntilMs  int64  `json:"until_ms"`
}

// ProviderMetrics is a configured provider joined with its stats and live cooldown.
type ProviderMetrics struct {
	ProviderInfo
	llmmetrics.Stats
	Status          string             `json:"status"` // healthy | degraded | unhealthy | idle | cooling | disabled
	CircuitState    string             `json:"circuit_state,omitempty"`
	Failures        int                `json:"failures,omitempty"`
	CooldownUntilMs int64              `json:"cooldown_until_ms,omitempty"`
	CooldownReason  string             `json:"cooldown_reason,omitempty"`
	CoolingModels   []CoolingModel     `json:"cooling_models,omitempty"`
	Series          []llmmetrics.Point `json:"series"`
	Children        []llmmetrics.Child `json:"children"`
}

// MetricsView is the admin-facing model gateway summary of one window.
type MetricsView struct {
	llmmetrics.Summary
	Providers []ProviderMetrics `json:"providers"` // shadows Summary.Providers
}

// Metrics returns the last hours (1, 6 or 24) of metrics for every configured provider,
// optionally for one capability.
func (s *Server) Metrics(hours int, capability ...string) MetricsView {
	sum := s.metrics.Summarize(hours, capability...)
	s.mu.RLock()
	defer s.mu.RUnlock()
	byID := make(map[string]llmmetrics.Group, len(sum.Providers))
	for _, p := range sum.Providers {
		byID[p.Key] = p
	}
	now := time.Now()
	out := MetricsView{Summary: sum, Providers: []ProviderMetrics{}}
	for _, info := range s.providers {
		pm := ProviderMetrics{ProviderInfo: info, Status: llmmetrics.IdleStatus}
		if g, ok := byID[info.ID]; ok {
			pm.Stats, pm.Status, pm.Series, pm.Children = g.Stats, g.Status, g.Series, g.Children
		} else {
			pm.Series = s.metrics.EmptySeries(sum.WindowHours)
			pm.Children = []llmmetrics.Child{}
		}
		if c, ok := s.cooldowns[cooldownKey{account: info.ID}]; ok && (c.until.After(now) || c.probeInFlight) {
			pm.Status = "cooling"
			pm.CircuitState = c.state
			if pm.CircuitState == "" {
				pm.CircuitState = CircuitOpen
			}
			pm.Failures = c.failures
			pm.CooldownUntilMs = c.until.UnixMilli()
			pm.CooldownReason = c.reason
		}
		for k, c := range s.cooldowns {
			if k.account == info.ID && k.model != "" && (c.until.After(now) || c.probeInFlight) {
				st := c.state
				if st == "" {
					st = CircuitOpen
				}
				pm.CoolingModels = append(pm.CoolingModels, CoolingModel{
					Model:    k.model,
					Reason:   c.reason,
					State:    st,
					Failures: c.failures,
					UntilMs:  c.until.UnixMilli(),
				})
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
