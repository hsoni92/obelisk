package adminapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	cloudflareGraphQLURL     = "https://api.cloudflare.com/client/v4/graphql"
	cloudflareNeuronsTTL     = 5 * time.Minute
	cloudflareNeuronsFailTTL = 2 * time.Minute
	cloudflareNeuronsTimeout = 6 * time.Second
)

type neuronsCacheEntry struct {
	at   time.Time
	used float64
	ok   bool
}

var cloudflareNeuronsCache = struct {
	mu       sync.Mutex
	m        map[string]neuronsCacheEntry
	inFlight map[string]bool
}{
	m:        map[string]neuronsCacheEntry{},
	inFlight: map[string]bool{},
}

// cloudflareAccountID extracts the account ID from a Cloudflare Workers AI base URL
// like https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1.
func cloudflareAccountID(baseURL string) string {
	u, err := url.Parse(baseURL)
	if err != nil {
		return ""
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	for i := 0; i+1 < len(parts); i++ {
		if parts[i] == "accounts" && parts[i+1] != "" {
			return parts[i+1]
		}
	}
	return ""
}

// cachedCloudflareNeurons returns today's (UTC) total consumed Workers AI neurons
// for the account without blocking the caller. On a cache miss or when stale,
// it triggers a single background refresh (5-minute TTL, 2-minute failure TTL).
func cachedCloudflareNeurons(baseURL, keyFingerprint, apiKey string) (float64, bool) {
	accountID := cloudflareAccountID(baseURL)
	if accountID == "" || strings.TrimSpace(apiKey) == "" {
		return 0, false
	}
	today := time.Now().UTC().Format("2006-01-02")
	cacheKey := accountID + "|" + keyFingerprint + "|" + today

	cloudflareNeuronsCache.mu.Lock()
	e, exists := cloudflareNeuronsCache.m[cacheKey]
	stale := !exists
	if exists {
		ttl := cloudflareNeuronsTTL
		if !e.ok {
			ttl = cloudflareNeuronsFailTTL
		}
		stale = time.Since(e.at) >= ttl
	}
	if stale && !cloudflareNeuronsCache.inFlight[cacheKey] {
		cloudflareNeuronsCache.inFlight[cacheKey] = true
		go func() {
			used, ok := fetchCloudflareNeurons(context.Background(), cloudflareGraphQLURL, accountID, apiKey, today)
			cloudflareNeuronsCache.mu.Lock()
			if ok {
				cloudflareNeuronsCache.m[cacheKey] = neuronsCacheEntry{at: time.Now(), used: used, ok: true}
			} else if prev, had := cloudflareNeuronsCache.m[cacheKey]; had && prev.ok {
				// Keep last good value on transient error, just back off before retrying.
				cloudflareNeuronsCache.m[cacheKey] = neuronsCacheEntry{at: time.Now(), used: prev.used, ok: true}
			} else {
				cloudflareNeuronsCache.m[cacheKey] = neuronsCacheEntry{at: time.Now(), ok: false}
			}
			delete(cloudflareNeuronsCache.inFlight, cacheKey)
			cloudflareNeuronsCache.mu.Unlock()
		}()
	}
	cloudflareNeuronsCache.mu.Unlock()

	if exists && e.ok {
		return e.used, true
	}
	return 0, false
}

func fetchCloudflareNeurons(ctx context.Context, endpoint, accountID, apiKey, date string) (float64, bool) {
	ctx, cancel := context.WithTimeout(ctx, cloudflareNeuronsTimeout)
	defer cancel()

	payload := map[string]any{
		"query": `query($accountTag: String!, $date: Date!) { viewer { accounts(filter: { accountTag: $accountTag }) { aiInferenceAdaptiveGroups(limit: 100, filter: { date: $date }) { sum { totalNeurons } } } } }`,
		"variables": map[string]string{
			"accountTag": accountID,
			"date":       date,
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return 0, false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return 0, false
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, false
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, false
	}

	var doc struct {
		Data struct {
			Viewer struct {
				Accounts []struct {
					Groups []struct {
						Sum struct {
							TotalNeurons float64 `json:"totalNeurons"`
						} `json:"sum"`
					} `json:"aiInferenceAdaptiveGroups"`
				} `json:"accounts"`
			} `json:"viewer"`
		} `json:"data"`
		Errors []any `json:"errors"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil || len(doc.Errors) > 0 {
		return 0, false
	}
	var total float64
	for _, acc := range doc.Data.Viewer.Accounts {
		for _, g := range acc.Groups {
			total += g.Sum.TotalNeurons
		}
	}
	return total, true
}
