package openroutergateway

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const (
	catalogTTL     = 5 * time.Minute
	catalogTimeout = 15 * time.Second
)

func itoa(i int) string { return strconv.Itoa(i) }

type listedModel struct {
	id         string
	capability string
	fields     map[string]json.RawMessage
}

type providerListing struct {
	at     time.Time
	models []listedModel
}

type listingError struct {
	status int
	body   []byte
}

// parseListing reads an OpenAI-style listing or a bare array.
func parseListing(data []byte) ([]listedModel, error) {
	var doc struct {
		Data []map[string]json.RawMessage `json:"data"`
	}
	var err error
	if strings.HasPrefix(strings.TrimSpace(string(data)), "[") {
		err = json.Unmarshal(data, &doc.Data)
	} else if err = json.Unmarshal(data, &doc); err == nil && doc.Data == nil {
		err = errBadBody
	}
	if err != nil {
		return nil, err
	}
	out := make([]listedModel, 0, len(doc.Data))
	for _, fields := range doc.Data {
		var id string
		var architecture struct {
			Outputs []string `json:"output_modalities"`
		}
		_ = json.Unmarshal(fields["id"], &id)
		_ = json.Unmarshal(fields["architecture"], &architecture)
		if id != "" {
			out = append(out, listedModel{id: id, capability: obelisk.InferCapability(id, architecture.Outputs), fields: fields})
		}
	}
	return out, nil
}

// listModels returns one provider's models, cached. OpenRouter hides non-text models unless asked.
func (s *Server) listModels(ctx context.Context, acc upstreamAccount) ([]listedModel, *listingError) {
	s.mu.RLock()
	cached, ok := s.listings[acc.ID]
	s.mu.RUnlock()
	if ok && time.Since(cached.at) < catalogTTL {
		return cached.models, nil
	}
	return s.fetchListing(ctx, acc)
}

func (s *Server) fetchListing(ctx context.Context, acc upstreamAccount) ([]listedModel, *listingError) {
	ctx, cancel := context.WithTimeout(ctx, catalogTimeout)
	defer cancel()
	url := acc.BaseURL + "/models"
	if obelisk.NormalizeProviderKind(acc.Kind) == obelisk.ProviderKindOpenRouter {
		url += "?output_modalities=all"
	}
	fail := func(status int, message string) *listingError {
		return &listingError{status: status, body: errorBody(status, message)}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fail(http.StatusBadGateway, "invalid provider URL")
	}
	req.Header.Set("Authorization", "Bearer "+acc.Key)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fail(http.StatusBadGateway, "provider unreachable")
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxModelsRespLen+1))
	if resp.StatusCode != http.StatusOK {
		return nil, &listingError{status: resp.StatusCode, body: data}
	}
	if err != nil || len(data) > maxModelsRespLen {
		return nil, fail(http.StatusBadGateway, "upstream models response unavailable")
	}
	models, err := parseListing(data)
	if err != nil {
		return nil, fail(http.StatusBadGateway, "upstream models response unavailable")
	}
	s.mu.Lock()
	s.listings[acc.ID] = providerListing{at: time.Now(), models: models}
	s.mu.Unlock()
	return models, nil
}

// serving narrows accounts to those known to list the model. It never waits for a listing (a
// stale one is refreshed in the background), and keeps every account when none is known to have it.
func (s *Server) serving(accounts []upstreamAccount, model string) []upstreamAccount {
	s.mu.Lock()
	defer s.mu.Unlock()
	base, _, _ := strings.Cut(model, ":")
	var out []upstreamAccount
	for _, a := range accounts {
		listing, ok := s.listings[a.ID]
		if ok && time.Since(listing.at) >= catalogTTL {
			// Marked fresh first, so a burst of requests starts one refresh.
			listing.at = time.Now()
			s.listings[a.ID] = listing
			go s.fetchListing(context.Background(), a)
		}
		if !ok || slices.ContainsFunc(listing.models, func(m listedModel) bool { return m.id == model || m.id == base }) {
			out = append(out, a)
		}
	}
	if len(out) == 0 {
		return accounts
	}
	return out
}

type routeModel struct {
	ID         string `json:"id"`
	Object     string `json:"object"`
	Created    int64  `json:"created"`
	OwnedBy    string `json:"owned_by"`
	Name       string `json:"name"`
	Capability string `json:"capability"`
}

func newRouteModel(r obelisk.LLMRoute) routeModel {
	return routeModel{ID: r.Name, Object: "model", OwnedBy: "obelisk", Name: r.Name, Capability: routeCapability(r)}
}

func routeCapability(r obelisk.LLMRoute) string {
	if r.Capability == "" {
		return obelisk.CapabilityChat
	}
	return r.Capability
}

// serveModels answers GET /models with the routes and every provider's models that the key may
// use. A model several providers serve is listed as alias/model, unless the key allows it by its
// plain id.
func (s *Server) serveModels(w http.ResponseWriter, r *http.Request, key gatewaykeys.AccessKey, accounts []upstreamAccount, routes []obelisk.LLMRoute) {
	listings := make([][]listedModel, len(accounts))
	failures := make([]*listingError, len(accounts))
	var wg sync.WaitGroup
	for i, acc := range accounts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			listings[i], failures[i] = s.listModels(r.Context(), acc)
		}()
	}
	wg.Wait()
	// One broken provider must not hide the rest; if all are broken, say so.
	if !slices.Contains(failures, nil) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(failures[0].status)
		_, _ = w.Write(failures[0].body)
		return
	}

	wanted := r.URL.Query().Get("capability")
	capable := func(capability string) bool {
		if capability == "" {
			return wanted == ""
		}
		return capabilityAllowed(key, capability) && (wanted == "" || wanted == capability)
	}
	items := []any{}
	seen := map[string]bool{}
	for _, route := range routes {
		seen[route.Name] = true
		if gatewaykeys.ModelAllowed(key.AllowedModels, route.Name) && capable(routeCapability(route)) {
			items = append(items, newRouteModel(route))
		}
	}

	// Who serves each id, so one served by several providers can be listed once per provider.
	type offer struct {
		acc   upstreamAccount
		model listedModel
	}
	var order []string
	offers := map[string][]offer{}
	for i, models := range listings {
		for _, m := range models {
			list := offers[m.id]
			if len(list) == 0 {
				order = append(order, m.id)
			} else if list[len(list)-1].acc.ID == accounts[i].ID {
				continue
			}
			offers[m.id] = append(list, offer{accounts[i], m})
		}
	}

	add := func(o offer, id string) {
		fields := make(map[string]json.RawMessage, len(o.model.fields)+1)
		for k, v := range o.model.fields {
			fields[k] = v
		}
		if o.model.capability != "" {
			fields["capability"], _ = json.Marshal(o.model.capability)
		}
		if id != o.model.id {
			fields["id"], _ = json.Marshal(id)
			var name string
			if json.Unmarshal(fields["name"], &name) == nil && name != "" {
				fields["name"], _ = json.Marshal(name + " (" + o.acc.Label + ")")
			}
		}
		items = append(items, fields)
	}
	restricted := len(key.AllowedModels) > 0
	for _, id := range order {
		list := offers[id]
		// A route takes the plain name, leaving only the qualified ones for the model.
		shadowed := seen[id]
		plain := !shadowed && gatewaykeys.ModelAllowed(key.AllowedModels, id)
		if plain && (restricted || len(list) == 1) {
			if i := slices.IndexFunc(list, func(o offer) bool { return capable(o.model.capability) }); i >= 0 {
				add(list[i], id)
			}
			continue
		}
		for _, o := range list {
			qualified := o.acc.Alias + "/" + id
			if capable(o.model.capability) && gatewaykeys.ModelAllowed(key.AllowedModels, qualified) {
				add(o, qualified)
			}
		}
	}
	data, err := json.Marshal(map[string]any{"object": "list", "data": items})
	if err != nil {
		writeGatewayJSON(w, http.StatusBadGateway, "upstream models response unavailable")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}
