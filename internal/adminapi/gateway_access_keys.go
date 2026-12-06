package adminapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

type postGatewayAccessKeyRequest struct {
	Name      string `json:"name"`
	ExpiresIn string `json:"expires_in"`
}

type patchGatewayAccessKeyRequest struct {
	Name    *string `json:"name,omitempty"`
	Enabled *bool   `json:"enabled,omitempty"`
}

type createAccessKeyResponse struct {
	AccessKey gatewaykeys.View `json:"access_key"`
	Token     string           `json:"token"`
}

func findAccessKey(keys []gatewaykeys.AccessKey, id string) (int, bool) {
	for i, k := range keys {
		if k.ID == id {
			return i, true
		}
	}
	return -1, false
}

func patchAccessKeysFromBody(
	w http.ResponseWriter,
	keys *[]gatewaykeys.AccessKey,
	id string,
	req patchGatewayAccessKeyRequest,
) bool {
	idx, ok := findAccessKey(*keys, id)
	if !ok {
		http.Error(w, "access key not found", http.StatusNotFound)
		return false
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			http.Error(w, "name required", http.StatusBadRequest)
			return false
		}
		(*keys)[idx].Name = name
	}
	if req.Enabled != nil {
		(*keys)[idx].Enabled = *req.Enabled
	}
	return true
}

func decodePostAccessKey(w http.ResponseWriter, r *http.Request) (postGatewayAccessKeyRequest, bool) {
	var req postGatewayAccessKeyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, false
	}
	return req, true
}

func decodePatchAccessKey(w http.ResponseWriter, r *http.Request) (patchGatewayAccessKeyRequest, bool) {
	var req patchGatewayAccessKeyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, false
	}
	if req.Name == nil && req.Enabled == nil {
		http.Error(w, "no changes", http.StatusBadRequest)
		return req, false
	}
	return req, true
}