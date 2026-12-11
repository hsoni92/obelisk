package adminapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// openRouterModelsURL is OpenRouter's public model catalog. It needs no credentials, so no account key is sent.
var openRouterModelsURL = "https://openrouter.ai/api/v1/models"

const (
	openRouterCatalogTTL   = 10 * time.Minute
	openRouterCatalogBytes = 16 << 20
)

type openRouterModelOption struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type openRouterModelsResponse struct {
	Models []openRouterModelOption `json:"models"`
}

// modelCatalog caches the upstream catalog so opening the key dialog does not hit OpenRouter each time.
type modelCatalog struct {
	mu      sync.Mutex
	fetched time.Time
	models  []openRouterModelOption
}

var catalogCache modelCatalog

// get returns the catalog, serving the cached copy while it is fresh.
func (c *modelCatalog) get(now time.Time, fetch func() ([]openRouterModelOption, error)) ([]openRouterModelOption, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.models != nil && now.Sub(c.fetched) < openRouterCatalogTTL {
		return c.models, nil
	}
	models, err := fetch()
	if err != nil {
		return nil, err
	}
	c.models, c.fetched = models, now
	return models, nil
}

func fetchOpenRouterModels() ([]openRouterModelOption, error) {
	req, err := http.NewRequest(http.MethodGet, openRouterModelsURL, nil)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("openrouter models returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, openRouterCatalogBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > openRouterCatalogBytes {
		return nil, errors.New("openrouter model catalog exceeds size limit")
	}
	var doc struct {
		Data []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"data"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, err
	}
	out := make([]openRouterModelOption, 0, len(doc.Data))
	for _, m := range doc.Data {
		id := strings.TrimSpace(m.ID)
		if id == "" {
			continue
		}
		name := strings.TrimSpace(m.Name)
		if name == "" {
			name = id
		}
		out = append(out, openRouterModelOption{ID: id, Name: name})
	}
	return out, nil
}

func (s *Server) handleGetOpenRouterModels(w http.ResponseWriter, _ *http.Request) {
	models, err := catalogCache.get(time.Now(), fetchOpenRouterModels)
	if err != nil {
		http.Error(w, "could not load OpenRouter model catalog: "+err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, openRouterModelsResponse{Models: models})
}
