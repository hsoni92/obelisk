package openroutergateway

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

// A route's name in an allowlist must not open the same-named model on a provider.
func TestRouteGrantDoesNotAllowQualifiedModel(t *testing.T) {
	up := &routeUpstream{}
	s := newRouteGateway(t, up)
	s.aliases = map[string]string{"a": "a"}
	s.accessKeys = []gatewaykeys.AccessKey{{ID: "r", Value: "obk_route", Enabled: true, AllowedModels: []string{"free-chat"}}}
	rec := do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", "obk_route", `{"model":"free-chat@a"}`, false)
	if got := up.take(); rec.Code != http.StatusForbidden || got != "" {
		t.Fatalf("status=%d calls=%q", rec.Code, got)
	}
}

func TestProviderQualifiedModels(t *testing.T) {
	var got []string
	provider := func(name string) upstreamAccount {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasSuffix(r.URL.Path, "/models") {
				_, _ = w.Write([]byte(`{"data":[{"id":"shared"},{"id":"only-` + name + `"}]}`))
				return
			}
			body := make([]byte, 256)
			n, _ := r.Body.Read(body)
			got = append(got, name+" "+requestModel(body[:n]))
			_, _ = w.Write([]byte(`{}`))
		}))
		t.Cleanup(srv.Close)
		return upstreamAccount{ID: name, Alias: name, Key: "k", BaseURL: srv.URL + "/v1"}
	}
	s := newMultiProviderGateway([]upstreamAccount{provider("a"), provider("b")})
	s.aliases = map[string]string{"a": "a", "b": "b", "off": "off"}
	s.accessKeys = []gatewaykeys.AccessKey{
		{ID: "open", Value: "obk_open", Enabled: true},
		{ID: "one", Value: "obk_one", Enabled: true, AllowedModels: []string{"shared@b"}},
		{ID: "plain", Value: "obk_plain", Enabled: true, AllowedModels: []string{"shared"}},
	}

	for token, want := range map[string][]string{
		"obk_open":  {"shared@a", "shared@b", "only-a", "only-b"},
		"obk_one":   {"shared@b"},
		"obk_plain": {"shared"},
	} {
		rec := do(t, s.Handler(), http.MethodGet, "/v1/models", token, "", false)
		if ids := modelIDs(t, rec.Body.Bytes()); !slices.Equal(ids, want) {
			t.Errorf("%s lists %v, want %v", token, ids, want)
		}
	}

	for _, tc := range []struct {
		token, body, sent string
		status            int
	}{
		{"obk_one", `{"model":"shared@b"}`, "b shared", 200},
		{"obk_one", `{"model":"shared@b"}`, "b shared", 200},
		{"obk_one", `{"model":"shared@a"}`, "", 403},
		{"obk_one", `{"model":"shared"}`, "", 403},
		{"obk_plain", `{"model":"shared@a"}`, "a shared", 200},
		{"obk_open", `{"model":"only-a@b"}`, "b only-a", 200},
		{"obk_open", `{"model":"shared@off"}`, "", 503},
		{"obk_open", `{"model":"x@2024"}`, "", 200}, // not an alias: part of the id
		{"obk_open", `{"model":"shared@a","models":["shared"]}`, "", 400},
		{"obk_open", `{"model":"shared","models":["shared@a"]}`, "", 400},
		{"obk_open", `{"Model":"shared@a"}`, "", 400},
	} {
		got = nil
		rec := do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", tc.token, tc.body, false)
		if rec.Code != tc.status {
			t.Errorf("%s %s: status %d, want %d (%s)", tc.token, tc.body, rec.Code, tc.status, rec.Body)
		}
		if tc.sent != "" && !slices.Equal(got, []string{tc.sent}) {
			t.Errorf("%s %s: sent %v, want %q", tc.token, tc.body, got, tc.sent)
		}
		if tc.status != 200 && len(got) != 0 {
			t.Errorf("%s %s: reached a provider: %v", tc.token, tc.body, got)
		}
	}
}
