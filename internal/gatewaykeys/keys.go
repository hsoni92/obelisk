// Package gatewaykeys models named bearer tokens for exposure gateways (mail, OpenRouter, MCP).
package gatewaykeys

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// maxAllowedModels caps the per-key allowlist size (defensive bound on stored state).
const maxAllowedModels = 500

// maxModelIDLen bounds a single model id (OpenRouter ids are far shorter).
const maxModelIDLen = 200

// AccessKey is one client bearer token stored in a gateway credentials sidecar.
type AccessKey struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Value        string `json:"value,omitempty"`
	Enabled      bool   `json:"enabled"`
	CreatedAt    string `json:"created_at,omitempty"`
	ExpiresAt    string `json:"expires_at,omitempty"`
	LastUsedAt   string `json:"last_used_at,omitempty"`
	RequestCount int64  `json:"request_count"`
	// AllowedModels restricts which models and routes the key may see and call.
	// Empty means every model is allowed.
	AllowedModels []string `json:"allowed_models,omitempty"`
	// AllowedCapabilities restricts the key to kinds of calls; empty means all.
	AllowedCapabilities []string `json:"allowed_capabilities,omitempty"`
}

// View is the admin API shape (no secret value).
type View struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Enabled      bool   `json:"enabled"`
	CreatedAt    string `json:"created_at,omitempty"`
	ExpiresAt    string `json:"expires_at,omitempty"`
	LastUsedAt   string `json:"last_used_at,omitempty"`
	RequestCount int64  `json:"request_count"`
	Expired      bool   `json:"expired"`
	KeyTail      string `json:"key_tail,omitempty"`
	// AllowedModels is the model allowlist; empty means all models.
	AllowedModels       []string `json:"allowed_models,omitempty"`
	AllowedCapabilities []string `json:"allowed_capabilities,omitempty"`
}

// NewToken returns a random bearer token with the given prefix (e.g. obk_, obk_mcp_).
func NewToken(prefix string) (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + base64.RawURLEncoding.EncodeToString(b), nil
}

// NewID returns a unique key id.
func NewID(prefix string) string {
	return fmt.Sprintf("%s-%d", prefix, time.Now().UnixNano())
}

// ParseExpiresIn maps UI values like "30d", "90d", "1y", "never" to a duration (0 = never).
func ParseExpiresIn(s string) (time.Duration, error) {
	s = strings.TrimSpace(strings.ToLower(s))
	switch s {
	case "", "never", "none":
		return 0, nil
	}
	if strings.HasSuffix(s, "d") {
		n, err := strconv.Atoi(strings.TrimSuffix(s, "d"))
		if err != nil || n <= 0 {
			return 0, fmt.Errorf("invalid expires_in")
		}
		return time.Duration(n) * 24 * time.Hour, nil
	}
	if strings.HasSuffix(s, "y") {
		n, err := strconv.Atoi(strings.TrimSuffix(s, "y"))
		if err != nil || n <= 0 {
			return 0, fmt.Errorf("invalid expires_in")
		}
		return time.Duration(n) * 365 * 24 * time.Hour, nil
	}
	return 0, fmt.Errorf("invalid expires_in")
}

func parseRFC3339(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

// IsExpired reports whether the key is past ExpiresAt.
func IsExpired(k AccessKey, now time.Time) bool {
	exp, ok := parseRFC3339(k.ExpiresAt)
	if !ok {
		return false
	}
	return !now.Before(exp)
}

// IsActive reports whether the key may authenticate requests.
func IsActive(k AccessKey, now time.Time) bool {
	if !k.Enabled {
		return false
	}
	if strings.TrimSpace(k.Value) == "" {
		return false
	}
	return !IsExpired(k, now)
}

// Normalize migrates a legacy single token into access_keys when the list is empty.
func Normalize(keys *[]AccessKey, legacyToken string) {
	if keys == nil {
		return
	}
	if len(*keys) > 0 {
		return
	}
	legacy := strings.TrimSpace(legacyToken)
	if legacy == "" {
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	*keys = []AccessKey{{
		ID:        "legacy-default",
		Name:      "Default",
		Value:     legacy,
		Enabled:   true,
		CreatedAt: now,
	}}
}

// AnyConfigured is true when at least one active key exists.
func AnyConfigured(keys []AccessKey) bool {
	now := time.Now()
	for _, k := range keys {
		if IsActive(k, now) {
			return true
		}
	}
	return false
}

// PrimaryValue returns one active token value for discovery snippets.
func PrimaryValue(keys []AccessKey) string {
	now := time.Now()
	for _, k := range keys {
		if IsActive(k, now) {
			return strings.TrimSpace(k.Value)
		}
	}
	return ""
}

// FindBearer returns the active key whose value matches bearer.
func FindBearer(bearer string, keys []AccessKey) (AccessKey, bool) {
	bearer = strings.TrimSpace(bearer)
	if bearer == "" {
		return AccessKey{}, false
	}
	now := time.Now()
	for _, k := range keys {
		if !IsActive(k, now) {
			continue
		}
		v := strings.TrimSpace(k.Value)
		if v == "" || len(bearer) != len(v) {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(bearer), []byte(v)) == 1 {
			return k, true
		}
	}
	return AccessKey{}, false
}

// MatchBearer returns the key id when bearer matches an active key.
func MatchBearer(bearer string, keys []AccessKey) (string, bool) {
	k, ok := FindBearer(bearer, keys)
	if !ok {
		return "", false
	}
	return k.ID, true
}

// NormalizeModelIDs trims, de-duplicates and sorts a model allowlist.
// An empty result means "all models". Ids must not contain whitespace or control characters.
func NormalizeModelIDs(in []string) ([]string, error) {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if len(id) > maxModelIDLen {
			return nil, fmt.Errorf("model id too long: %q", id[:32]+"…")
		}
		if strings.IndexFunc(id, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
			return nil, fmt.Errorf("invalid model id: %q", id)
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	if len(out) > maxAllowedModels {
		return nil, fmt.Errorf("too many models (max %d)", maxAllowedModels)
	}
	sort.Strings(out)
	return out, nil
}

// ModelAllowed reports whether model may be used under the allowlist.
// An empty allowlist allows every model. Matching is exact (no prefix or variant matching).
func ModelAllowed(allowed []string, model string) bool {
	if len(allowed) == 0 {
		return true
	}
	for _, a := range allowed {
		if a == model {
			return true
		}
	}
	return false
}

// SetAllowedModels replaces the model allowlist for key id (models must already be normalized).
func SetAllowedModels(keys []AccessKey, id string, models []string) bool {
	for i := range keys {
		if keys[i].ID == id {
			keys[i].AllowedModels = models
			return true
		}
	}
	return false
}

// SetAllowedCapabilities replaces the capability list for key id (already validated).
func SetAllowedCapabilities(keys []AccessKey, id string, capabilities []string) {
	for i := range keys {
		if keys[i].ID == id {
			keys[i].AllowedCapabilities = capabilities
		}
	}
}

// ActiveValues returns bearer strings for enabled, non-expired keys.
func ActiveValues(keys []AccessKey) []string {
	var out []string
	now := time.Now()
	for _, k := range keys {
		if !IsActive(k, now) {
			continue
		}
		out = append(out, strings.TrimSpace(k.Value))
	}
	return out
}

// Views builds admin API views for keys.
func Views(keys []AccessKey) []View {
	now := time.Now()
	out := make([]View, 0, len(keys))
	for _, k := range keys {
		v := k.Value
		tail := ""
		if len(v) >= 4 {
			tail = v[len(v)-4:]
		}
		out = append(out, View{
			ID:            k.ID,
			Name:          k.Name,
			Enabled:       k.Enabled,
			CreatedAt:     k.CreatedAt,
			ExpiresAt:     k.ExpiresAt,
			LastUsedAt:    k.LastUsedAt,
			RequestCount:  k.RequestCount,
			Expired:       IsExpired(k, now),
			KeyTail:       tail,
			AllowedModels: k.AllowedModels,

			AllowedCapabilities: k.AllowedCapabilities,
		})
	}
	return out
}

// TouchCounts applies batched usage increments.
func TouchCounts(keys *[]AccessKey, counts map[string]int64) {
	for id, n := range counts {
		Touch(keys, id, n)
	}
}

// Touch increments usage for key id and updates LastUsedAt (n times when n > 0).
func Touch(keys *[]AccessKey, id string, n int64) bool {
	if keys == nil || n <= 0 {
		return false
	}
	now := time.Now().UTC().Format(time.RFC3339)
	for i := range *keys {
		if (*keys)[i].ID != id {
			continue
		}
		(*keys)[i].RequestCount += n
		(*keys)[i].LastUsedAt = now
		return true
	}
	return false
}

// CreateKey appends a new access key and returns its plaintext value.
func CreateKey(keys *[]AccessKey, idPrefix, tokenPrefix, name, expiresIn string) (string, AccessKey, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", AccessKey{}, fmt.Errorf("name required")
	}
	dur, err := ParseExpiresIn(expiresIn)
	if err != nil {
		return "", AccessKey{}, err
	}
	tok, err := NewToken(tokenPrefix)
	if err != nil {
		return "", AccessKey{}, err
	}
	created := time.Now().UTC()
	k := AccessKey{
		ID:        NewID(idPrefix),
		Name:      name,
		Value:     tok,
		Enabled:   true,
		CreatedAt: created.Format(time.RFC3339),
	}
	if dur > 0 {
		k.ExpiresAt = created.Add(dur).Format(time.RFC3339)
	}
	if keys == nil {
		return "", AccessKey{}, fmt.Errorf("keys slice required")
	}
	*keys = append(*keys, k)
	return tok, k, nil
}
