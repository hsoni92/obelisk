package adminapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const (
	validateModelsBytes = 16 << 20
	validateTimeout     = 12 * time.Second
	validateSampleSize  = 6
)

type validateProviderRequest struct {
	Kind    string `json:"kind"`
	BaseURL string `json:"base_url"`
	APIKey  string `json:"api_key"`
}

// validateCheck is one step of a provider validation, rendered as a checklist row.
type validateCheck struct {
	Name      string `json:"name"`
	Status    string `json:"status"` // ok | warn | fail | skipped
	Message   string `json:"message,omitempty"`
	LatencyMS int64  `json:"latency_ms,omitempty"`
}

type validateKeyInfo struct {
	Label        string   `json:"label,omitempty"`
	Tail         string   `json:"tail,omitempty"`
	Provisioning bool     `json:"provisioning,omitempty"`
	Management   bool     `json:"management,omitempty"`
	Limit        *float64 `json:"limit,omitempty"`
	Usage        *float64 `json:"usage,omitempty"`
}

type validateVendor struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type validateModelsInfo struct {
	Count   int              `json:"count"`
	Sample  []string         `json:"sample,omitempty"`
	Vendors []validateVendor `json:"vendors,omitempty"`
}

type validateProviderResponse struct {
	OK        bool                `json:"ok"`
	Error     string              `json:"error,omitempty"`
	Kind      string              `json:"kind"`
	BaseURL   string              `json:"base_url"`
	Host      string              `json:"host"`
	Provider  *detectedProvider   `json:"provider,omitempty"`
	Checks    []validateCheck     `json:"checks"`
	Key       *validateKeyInfo    `json:"key,omitempty"`
	Models    *validateModelsInfo `json:"models,omitempty"`
	Duplicate *struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	} `json:"duplicate,omitempty"`
}

// handleValidateProvider dry-runs a provider before it is added: URL shape, key
// acceptance upstream, and the model list. Nothing is persisted.
func (s *Server) handleValidateProvider(w http.ResponseWriter, r *http.Request) {
	var req validateProviderRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	var existing []obelisk.OpenRouterAccount
	if spec, err := config.Load(cfg); err == nil {
		existing = spec.OpenRouterGateway.Accounts
	}
	writeJSON(w, validateProvider(r.Context(), req, existing))
}

func validateProvider(ctx context.Context, req validateProviderRequest, existing []obelisk.OpenRouterAccount) validateProviderResponse {
	kind := obelisk.NormalizeProviderKind(req.Kind)
	apiKey := strings.TrimSpace(req.APIKey)
	baseURL := strings.TrimRight(strings.TrimSpace(req.BaseURL), "/")
	if kind == obelisk.ProviderKindOpenRouter && baseURL == "" {
		baseURL = obelisk.OpenRouterAPIBase
	}
	resp := validateProviderResponse{Kind: kind, BaseURL: baseURL, Checks: []validateCheck{}}
	fail := func(msg string) validateProviderResponse {
		resp.OK = false
		resp.Error = msg
		return resp
	}

	if err := validateProviderBaseURL(kind, baseURL); err != nil {
		resp.Checks = append(resp.Checks, validateCheck{Name: "Base URL", Status: "fail", Message: err.Error()})
		return fail(err.Error())
	}
	if u, err := url.Parse(baseURL); err == nil {
		resp.Host = u.Host
	}
	resp.Provider = detectOrDomain(baseURL, apiKey)
	known := detectProvider(baseURL, apiKey) != nil
	resp.Checks = append(resp.Checks, validateCheck{Name: "Base URL", Status: "ok", Message: resp.Host})
	// A key prefix that points at a different vendor than the URL is almost always a paste mistake.
	if kp := detectProvider("", apiKey); kp != nil && known && resp.Provider != nil && kp.ID != resp.Provider.ID {
		resp.Checks = append(resp.Checks, validateCheck{Name: "Key format", Status: "warn",
			Message: fmt.Sprintf("Key looks like a %s key, but the URL is %s", kp.Name, resp.Provider.Name)})
	}

	// Models call doubles as the reachability + auth check for every kind.
	start := time.Now()
	models, status, err := fetchProviderModels(ctx, baseURL, apiKey)
	latency := time.Since(start).Milliseconds()
	switch {
	case err != nil && status == 0:
		resp.Checks = append(resp.Checks, validateCheck{Name: "Reachable", Status: "fail", Message: err.Error()})
		return fail("Could not reach " + resp.Host)
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		resp.Checks = append(resp.Checks,
			validateCheck{Name: "Reachable", Status: "ok", LatencyMS: latency},
			validateCheck{Name: "API key", Status: "fail", Message: fmt.Sprintf("Rejected by provider (HTTP %d)", status)})
		return fail("The provider rejected this API key")
	case status == http.StatusNotFound:
		resp.Checks = append(resp.Checks,
			validateCheck{Name: "Reachable", Status: "ok", LatencyMS: latency},
			validateCheck{Name: "Model list", Status: "fail", Message: "No /models endpoint at this base URL. Did you forget a /v1 suffix?"})
		return fail("No /models endpoint found at this base URL")
	case err != nil:
		resp.Checks = append(resp.Checks,
			validateCheck{Name: "Reachable", Status: "ok", LatencyMS: latency},
			validateCheck{Name: "Model list", Status: "fail", Message: err.Error()})
		return fail(err.Error())
	}
	resp.Checks = append(resp.Checks,
		validateCheck{Name: "Reachable", Status: "ok", LatencyMS: latency},
		validateCheck{Name: "API key", Status: "ok", Message: "Accepted"})

	// Cloudflare tokens can list models yet lack the permission to run them, so probe a completion.
	if kind != obelisk.ProviderKindOpenRouter && isCloudflareWorkersAI(baseURL) {
		pstatus, perr := probeCloudflareCompletion(ctx, baseURL, apiKey)
		switch {
		case pstatus == http.StatusUnauthorized || pstatus == http.StatusForbidden:
			resp.Checks = append(resp.Checks, validateCheck{Name: "Completions", Status: "fail",
				Message: fmt.Sprintf("Key can list models but not run them (HTTP %d). Grant the token Workers AI: Edit as well as Read.", pstatus)})
			return fail("The key can list Workers AI models but is not allowed to run them")
		case perr != nil:
			resp.Checks = append(resp.Checks, validateCheck{Name: "Completions", Status: "warn", Message: perr.Error()})
		default:
			resp.Checks = append(resp.Checks, validateCheck{Name: "Completions", Status: "ok", Message: "Key can run models"})
		}
	}

	resp.Models = summarizeModels(models)
	mc := validateCheck{Name: "Model list", Status: "ok", Message: fmt.Sprintf("%d models available", len(models))}
	if len(models) == 0 {
		mc.Status, mc.Message = "warn", "Provider returned an empty model list"
	}
	resp.Checks = append(resp.Checks, mc)

	meta := openrouter.KeyMetadata{Fingerprint: openrouter.FingerprintKey(apiKey), KeyTail: lastN(apiKey, 4)}
	if kind == obelisk.ProviderKindOpenRouter {
		if m, err := openrouter.LookupKey(apiKey); err == nil {
			meta = m
		} else {
			resp.Checks = append(resp.Checks, validateCheck{Name: "Key details", Status: "warn", Message: err.Error()})
		}
	}
	resp.Key = &validateKeyInfo{
		Label: meta.UpstreamLabel, Tail: meta.KeyTail,
		Provisioning: meta.IsProvisioningKey, Management: meta.IsManagementKey,
		Limit: meta.Limit, Usage: meta.Usage,
	}
	if dup, ok := obelisk.FindAccountByFingerprint(existing, meta.Fingerprint, ""); ok {
		resp.Duplicate = &struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		}{dup.ID, dup.Label}
		resp.Checks = append(resp.Checks, validateCheck{Name: "Duplicate", Status: "fail", Message: fmt.Sprintf("Already in the pool as %q", dup.Label)})
		return fail(fmt.Sprintf("This key is already in the pool as %q", dup.Label))
	}
	resp.OK = true
	return resp
}

func lastN(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// fetchProviderModels GETs {base}/models. status is 0 when the request itself failed.
func fetchProviderModels(ctx context.Context, baseURL, apiKey string) ([]string, int, error) {
	entries, status, err := fetchModelEntries(ctx, baseURL, apiKey)
	ids := make([]string, 0, len(entries))
	for _, m := range entries {
		ids = append(ids, m.ID)
	}
	return ids, status, err
}

// isCloudflareWorkersAI reports whether baseURL is a Cloudflare Workers AI OpenAI-compatible
// base URL, e.g. https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1.
func isCloudflareWorkersAI(baseURL string) bool {
	u, err := url.Parse(baseURL)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host != "api.cloudflare.com" {
		return false
	}
	p := strings.TrimRight(u.Path, "/")
	return strings.Contains(p, "/accounts/") && strings.HasSuffix(p, "/ai/v1")
}

// modelsListURL returns the URL used to list models for a provider base URL.
// Cloudflare Workers AI does not expose /ai/v1/models; it uses /ai/models/search.
func modelsListURL(baseURL string) string {
	base := strings.TrimRight(baseURL, "/")
	if strings.Contains(base, "openrouter.ai") {
		return base + "/models?output_modalities=all" // otherwise only text models are listed
	}
	if isCloudflareWorkersAI(base) {
		return strings.TrimSuffix(base, "/v1") + "/models/search?per_page=100"
	}
	return base + "/models"
}

// fetchModelEntries GETs the provider's model listing endpoint and keeps the metadata OpenRouter,
// OpenAI-style, and Cloudflare Workers AI providers expose. status is 0 when the request itself failed.
func fetchModelEntries(ctx context.Context, baseURL, apiKey string) ([]catalogModel, int, error) {
	ctx, cancel := context.WithTimeout(ctx, validateTimeout)
	defer cancel()
	if isCloudflareWorkersAI(baseURL) {
		return fetchCloudflareModelEntries(ctx, baseURL, apiKey)
	}
	listURL := modelsListURL(baseURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, listURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Accept", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, validateModelsBytes))
	if err != nil {
		return nil, resp.StatusCode, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.StatusCode, fmt.Errorf("provider returned HTTP %d: %s", resp.StatusCode, truncate(strings.TrimSpace(string(body)), 160))
	}
	out, err := parseModelList(body)
	return out, resp.StatusCode, err
}

// fetchCloudflareModelEntries pages through Cloudflare's /ai/models/search endpoint using
// result_info so accounts with >100 models are not silently truncated.
func fetchCloudflareModelEntries(ctx context.Context, baseURL, apiKey string) ([]catalogModel, int, error) {
	const (
		perPage  = 100
		maxPages = 10
	)
	baseListURL := strings.TrimSuffix(strings.TrimRight(baseURL, "/"), "/v1") + "/models/search"
	seen := map[string]bool{}
	var all []catalogModel
	lastStatus := http.StatusOK

	for page := 1; page <= maxPages; page++ {
		pageURL := fmt.Sprintf("%s?per_page=%d&page=%d", baseListURL, perPage, page)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, pageURL, nil)
		if err != nil {
			return nil, 0, err
		}
		req.Header.Set("Authorization", "Bearer "+apiKey)
		req.Header.Set("Accept", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return nil, 0, err
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, validateModelsBytes))
		resp.Body.Close()
		lastStatus = resp.StatusCode
		if err != nil {
			return nil, lastStatus, err
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, lastStatus, fmt.Errorf("provider returned HTTP %d: %s", resp.StatusCode, truncate(strings.TrimSpace(string(body)), 160))
		}
		items, err := parseModelList(body)
		if err != nil {
			return nil, lastStatus, err
		}
		for _, m := range items {
			if !seen[m.ID] {
				seen[m.ID] = true
				all = append(all, m)
			}
		}
		var meta struct {
			ResultInfo struct {
				Count      int `json:"count"`
				Page       int `json:"page"`
				PerPage    int `json:"per_page"`
				TotalCount int `json:"total_count"`
			} `json:"result_info"`
		}
		if err := json.Unmarshal(body, &meta); err != nil {
			break
		}
		ri := meta.ResultInfo
		if ri.Count == 0 || ri.PerPage == 0 || ri.Page*ri.PerPage >= ri.TotalCount {
			break
		}
	}
	return all, lastStatus, nil
}

func summarizeModels(ids []string) *validateModelsInfo {
	info := &validateModelsInfo{Count: len(ids)}
	counts := map[string]int{}
	for _, id := range ids {
		if v, _, ok := strings.Cut(id, "/"); ok {
			counts[v]++
		}
	}
	for v, n := range counts {
		info.Vendors = append(info.Vendors, validateVendor{v, n})
	}
	sort.Slice(info.Vendors, func(i, j int) bool {
		if info.Vendors[i].Count != info.Vendors[j].Count {
			return info.Vendors[i].Count > info.Vendors[j].Count
		}
		return info.Vendors[i].Name < info.Vendors[j].Name
	})
	if len(info.Vendors) > 5 {
		info.Vendors = info.Vendors[:5]
	}
	for i := 0; i < len(ids) && i < validateSampleSize; i++ {
		info.Sample = append(info.Sample, ids[i])
	}
	return info
}

// cloudflareProbeModel is a small, long-lived Workers AI model used only to test run permission.
const cloudflareProbeModel = "@cf/meta/llama-3.1-8b-instruct"

// probeCloudflareCompletion sends a one-token chat completion. The status is what matters: 401/403
// means the token cannot run inference; other statuses (e.g. 404 for a retired model) are not auth.
func probeCloudflareCompletion(ctx context.Context, baseURL, apiKey string) (int, error) {
	return postCompletionProbe(ctx, strings.TrimRight(baseURL, "/")+"/chat/completions", apiKey, cloudflareProbeModel)
}

func postCompletionProbe(ctx context.Context, endpoint, apiKey, model string) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, validateTimeout)
	defer cancel()
	payload, _ := json.Marshal(map[string]any{
		"model":      model,
		"max_tokens": 1,
		"messages":   []map[string]string{{"role": "user", "content": "hi"}},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, validateModelsBytes))
	return resp.StatusCode, nil
}
