package openroutergateway

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

func capabilityAllowed(key gatewaykeys.AccessKey, capability string) bool {
	return len(key.AllowedCapabilities) == 0 || slices.Contains(key.AllowedCapabilities, capability)
}

// restrictBody enforces a key's model allowlist on a model-naming request and returns the body to
// forward. JSON is re-encoded so the gateway and the provider read the same fields.
func restrictBody(b requestBody, allowed []string) (requestBody, int, error) {
	if b.boundary == "" {
		canonical, err := canonicalModelBody(b.raw)
		if err != nil {
			return b, http.StatusBadRequest, err
		}
		b.raw = canonical
		models, err := requestedModels(canonical)
		if err != nil {
			return b, http.StatusBadRequest, errBadBody
		}
		for _, m := range models {
			if !gatewaykeys.ModelAllowed(allowed, m) {
				return b, http.StatusForbidden, errors.New("model not allowed for this access key")
			}
		}
		if field := hiddenModelField(canonical); field != "" {
			return b, http.StatusForbidden, errors.New(`"` + field + `" can name other models and is not allowed for this access key`)
		}
	}
	if b.model == "" {
		return b, http.StatusBadRequest, errors.New("model is required")
	}
	if !gatewaykeys.ModelAllowed(allowed, b.model) {
		return b, http.StatusForbidden, errors.New("model not allowed for this access key")
	}
	return b, 0, nil
}

// hiddenModelField returns a top-level field through which a request could reach a model that the
// allowlist never sees, or "".
func hiddenModelField(body []byte) string {
	var doc map[string]any
	if json.Unmarshal(body, &doc) != nil {
		return ""
	}
	for _, key := range []string{"fallbacks", "preset", "route_models"} {
		if _, ok := doc[key]; ok {
			return key
		}
	}
	for _, key := range []string{"plugins", "tools", "requests", "input", "provider"} {
		list, isList := doc[key].([]any)
		if !isList {
			list = []any{doc[key]}
		}
		for _, entry := range list {
			object, ok := entry.(map[string]any)
			if !ok || isClientTool(object) || object["role"] != nil {
				continue
			}
			if namesModel(object) {
				return key
			}
		}
	}
	return ""
}

// isClientTool reports a tool that describes the caller's own code, whose schema may well have a
// "model" parameter: OpenAI's function type, or Anthropic's untyped name plus input_schema.
func isClientTool(tool map[string]any) bool {
	switch tool["type"] {
	case "function", "custom":
		return true
	case nil:
		return tool["input_schema"] != nil
	}
	return false
}

func namesModel(v any) bool {
	switch value := v.(type) {
	case map[string]any:
		for k, child := range value {
			if strings.Contains(strings.ToLower(k), "model") || namesModel(child) {
				return true
			}
		}
	case []any:
		return slices.ContainsFunc(value, namesModel)
	}
	return false
}
