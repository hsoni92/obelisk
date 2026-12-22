package openroutergateway

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
)

const (
	pathModels       = "/models"
	maxModelsRespLen = 32 << 20
)

// modelEndpointsRe matches GET /models/{author}/{slug}/endpoints; group 1 is the model id.
var modelEndpointsRe = regexp.MustCompile(`^/models/(.+)/endpoints$`)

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
