package openroutergateway

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

const (
	pathModels       = "/api/v1/models"
	maxModelsRespLen = 32 << 20
)

// modelEndpointsRe matches GET /api/v1/models/{author}/{slug}/endpoints; group 1 is the model id.
var modelEndpointsRe = regexp.MustCompile(`^/api/v1/models/(.+)/endpoints$`)

// inferencePaths take a JSON body whose "model" / "models" fields name the upstream model(s).
var inferencePaths = []string{
	"/api/v1/chat/completions",
	"/api/v1/completions",
	"/api/v1/embeddings",
}

// underPath reports whether path is p itself or a subpath of p.
func underPath(path, p string) bool {
	return path == p || strings.HasPrefix(path, p+"/")
}

// modelRequestDecision is the outcome of checking a request against a key's model allowlist.
type modelRequestDecision struct {
	status int    // 0 means allowed
	msg    string // error message when status != 0
	// filterModels is set when the upstream /models listing must be filtered before it is returned.
	filterModels bool
}

// checkModelAccess enforces a key's model allowlist. Callers skip it for keys without an allowlist.
// Hidden models are answered exactly like unknown ones (404) so their existence is not revealed.
func checkModelAccess(method, path string, body []byte, allowed []string) modelRequestDecision {
	switch {
	case path == pathModels:
		return modelRequestDecision{filterModels: method == http.MethodGet}
	case strings.HasPrefix(path, pathModels+"/"):
		m := modelEndpointsRe.FindStringSubmatch(path)
		if m == nil || !gatewaykeys.ModelAllowed(allowed, m[1]) {
			return modelRequestDecision{status: http.StatusNotFound, msg: "model not found"}
		}
		return modelRequestDecision{}
	case isInferencePath(path):
		models, err := requestedModels(body)
		if err != nil {
			return modelRequestDecision{status: http.StatusBadRequest, msg: "invalid JSON body"}
		}
		if len(models) == 0 {
			return modelRequestDecision{status: http.StatusBadRequest, msg: "model is required"}
		}
		for _, m := range models {
			if !gatewaykeys.ModelAllowed(allowed, m) {
				return modelRequestDecision{status: http.StatusForbidden, msg: "model not allowed for this access key"}
			}
		}
		return modelRequestDecision{}
	case underPath(path, "/api/v1/generation"):
		// Generation lookups name no model; the id only addresses a past generation.
		return modelRequestDecision{}
	default:
		// Fail closed: a path pathAllowed let through but not explicitly handled is refused.
		return modelRequestDecision{status: http.StatusNotFound, msg: "path not supported in gateway v1"}
	}
}

func isInferencePath(path string) bool {
	for _, p := range inferencePaths {
		if underPath(path, p) {
			return true
		}
	}
	return false
}

// canonicalModelBody re-encodes an inference body so the allowlist check and the provider read
// the same model. Exact duplicate keys collapse to one; case variants ("Model") are refused,
// because this gateway would match them case-insensitively while a provider may not.
func canonicalModelBody(body []byte) ([]byte, error) {
	if len(strings.TrimSpace(string(body))) == 0 {
		return body, nil
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, errors.New("invalid JSON body")
	}
	for k := range doc {
		for _, name := range []string{"model", "models"} {
			if k != name && strings.EqualFold(k, name) {
				return nil, errors.New(`use lowercase "` + name + `"`)
			}
		}
	}
	return json.Marshal(doc)
}

// requestedModels returns the model ids named by a request body: "model" plus any "models" fallbacks.
func requestedModels(body []byte) ([]string, error) {
	if len(strings.TrimSpace(string(body))) == 0 {
		return nil, nil
	}
	var doc struct {
		Model  *string  `json:"model"`
		Models []string `json:"models"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, err
	}
	var out []string
	if doc.Model != nil && strings.TrimSpace(*doc.Model) != "" {
		out = append(out, strings.TrimSpace(*doc.Model))
	}
	for _, m := range doc.Models {
		if m = strings.TrimSpace(m); m != "" {
			out = append(out, m)
		}
	}
	return out, nil
}

// filterModelsBody keeps only the entries of an OpenRouter GET /api/v1/models response
// whose id is allowed. Unparseable responses return an error so callers fail closed.
func filterModelsBody(body []byte, allowed []string) ([]byte, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, err
	}
	raw, ok := doc["data"]
	if !ok {
		return nil, errors.New("models response has no data array")
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	kept := make([]json.RawMessage, 0, len(items))
	for _, item := range items {
		var m struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(item, &m); err != nil {
			return nil, err
		}
		if gatewaykeys.ModelAllowed(allowed, m.ID) {
			kept = append(kept, item)
		}
	}
	data, err := json.Marshal(kept)
	if err != nil {
		return nil, err
	}
	doc["data"] = data
	return json.Marshal(doc)
}

// writeFilteredModels relays an upstream /api/v1/models response with hidden models removed.
// Non-200 responses pass through unchanged; an unreadable 200 fails closed with 502.
func writeFilteredModels(w http.ResponseWriter, resp *http.Response, allowed []string) {
	rewriteModelsResponse(w, resp, func(data []byte) ([]byte, error) {
		return filterModelsBody(data, allowed)
	})
}
