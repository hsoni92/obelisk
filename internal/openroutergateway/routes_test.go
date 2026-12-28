package openroutergateway

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/llmmetrics"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func requestModel(body []byte) string {
	b, _ := parseBody("application/json", body)
	return b.model
}

// routeUpstream is a fake provider that records which models it was asked for and fails the
// ones listed in status.
type routeUpstream struct {
	mu       sync.Mutex
	calls    []string
	lastBody string
	status   map[string]int // "<key> <model>" -> forced status
}

func (u *routeUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"vendor/direct"},{"id":"free-chat"}]}`))
		return
	}
	body, _ := io.ReadAll(r.Body)
	call := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ") + " " + requestModel(body)
	u.mu.Lock()
	u.calls = append(u.calls, call)
	u.lastBody = string(body)
	code := u.status[call]
	u.mu.Unlock()
	if code != 0 {
		w.WriteHeader(code)
		return
	}
	_, _ = w.Write([]byte(`{"choices":[]}`))
}

func (u *routeUpstream) take() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := strings.Join(u.calls, ", ")
	u.calls = nil
	return out
}

func newRouteGateway(t *testing.T, up *routeUpstream) *Server {
	t.Helper()
	srv := httptest.NewServer(up)
	t.Cleanup(srv.Close)
	var accounts []upstreamAccount
	for _, id := range []string{"a", "b", "c"} {
		accounts = append(accounts, upstreamAccount{ID: id, Alias: id, Key: "k" + id, BaseURL: srv.URL + "/v1"})
	}
	s := newMultiProviderGateway(accounts)
	s.routes = []obelisk.LLMRoute{{Name: "free-chat", Tiers: []obelisk.LLMRouteTier{
		{Strategy: obelisk.StrategyRoundRobin, Targets: []obelisk.LLMRouteTarget{{AccountID: "a", Model: "m1"}, {AccountID: "b", Model: "m1"}}},
		{Strategy: obelisk.StrategyPriority, Targets: []obelisk.LLMRouteTarget{{AccountID: "gone", Model: "x"}, {AccountID: "c", Model: "m2"}}},
	}}}
	return s
}

func chatRoute(t *testing.T, s *Server, token, body string) *httptest.ResponseRecorder {
	t.Helper()
	return do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", token, body, false)
}

func TestRouteRoundRobinThenFallbackTier(t *testing.T) {
	up := &routeUpstream{status: map[string]int{}}
	s := newRouteGateway(t, up)
	body := `{"model":"free-chat","messages":[]}`

	for range 4 {
		chatRoute(t, s, "obk_open", body)
	}
	if got, want := up.take(), "ka m1, kb m1, ka m1, kb m1"; got != want {
		t.Fatalf("round robin: got %q want %q", got, want)
	}

	up.status = map[string]int{"ka m1": http.StatusTooManyRequests, "kb m1": http.StatusNotFound}
	rec := chatRoute(t, s, "obk_open", body)
	if got, want := up.take(), "ka m1, kb m1, kc m2"; got != want {
		t.Fatalf("fallback: got %q want %q", got, want)
	}
	if rec.Code != http.StatusOK || rec.Header().Get(headerTarget) != "c/m2" || rec.Header().Get(headerAttempts) != "3" {
		t.Fatalf("status=%d headers=%v", rec.Code, rec.Header())
	}
	recent := s.Metrics(24).Recent
	if recent[0].Route != "free-chat" || recent[0].Model != "m2" || recent[0].ReqID != recent[2].ReqID || recent[2].Attempt != 0 {
		t.Fatalf("trace=%+v", recent[:3])
	}

	// The 429 cooled (a, m1) and the 404 cooled (b, m1): the next request skips both and
	// goes straight to healthy (c, m2), while provider a stays usable for other models.
	up.status = nil
	chatRoute(t, s, "obk_open", body)
	if got, want := up.take(), "kc m2"; got != want {
		t.Fatalf("cooldown: got %q want %q", got, want)
	}
	for _, p := range s.Metrics(24).Providers {
		if p.ID == "a" && (p.Status == "cooling" || len(p.CoolingModels) != 1 || p.CoolingModels[0].Model != "m1") {
			t.Fatalf("provider a=%+v", p)
		}
		if p.ID == "b" && (p.Status == "cooling" || len(p.CoolingModels) != 1 || p.CoolingModels[0].Reason != llmmetrics.KindNotFound) {
			t.Fatalf("provider b=%+v", p)
		}
	}
	chatRoute(t, s, "obk_open", `{"model":"other"}`)
	if got := up.take(); got != "ka other" && got != "kb other" && got != "kc other" {
		t.Fatalf("direct passthrough: got %q", got)
	}
}

func TestRouteDoesNotRetryClientErrorsOrAcceptFallbackList(t *testing.T) {
	up := &routeUpstream{status: map[string]int{"ka m1": http.StatusBadRequest}}
	s := newRouteGateway(t, up)
	rec := chatRoute(t, s, "obk_open", `{"model":"free-chat"}`)
	if got := up.take(); rec.Code != http.StatusBadRequest || got != "ka m1" {
		t.Fatalf("status=%d calls=%q", rec.Code, got)
	}
	rec = chatRoute(t, s, "obk_open", `{"model":"free-chat","models":["vendor/paid"]}`)
	if got := up.take(); rec.Code != http.StatusBadRequest || got != "" {
		t.Fatalf("models fallback: status=%d calls=%q", rec.Code, got)
	}
}

func TestRouteAccessAndCatalog(t *testing.T) {
	up := &routeUpstream{}
	s := newRouteGateway(t, up)
	s.accessKeys = append(s.accessKeys,
		gatewaykeys.AccessKey{ID: "r", Value: "obk_route", Enabled: true, AllowedModels: []string{"free-chat"}},
		gatewaykeys.AccessKey{ID: "d", Value: "obk_direct", Enabled: true, AllowedModels: []string{"vendor/direct"}},
	)
	h := s.Handler()

	if rec := chatRoute(t, s, "obk_route", `{"model":"free-chat"}`); rec.Code != http.StatusOK {
		t.Fatalf("granted route status=%d", rec.Code)
	}
	if rec := chatRoute(t, s, "obk_direct", `{"model":"free-chat"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("ungranted route status=%d", rec.Code)
	}
	for token, want := range map[string]string{
		"obk_open":   "route/free-chat,a/vendor/direct,b/vendor/direct,c/vendor/direct,a/free-chat,b/free-chat,c/free-chat",
		"obk_route":  "route/free-chat",
		"obk_direct": "a/vendor/direct,b/vendor/direct,c/vendor/direct",
	} {
		rec := do(t, h, http.MethodGet, "/v1/models", token, "", false)
		if got := strings.Join(modelIDs(t, rec.Body.Bytes()), ","); got != want {
			t.Errorf("%s lists %q, want %q", token, got, want)
		}
	}
	if rec := do(t, h, http.MethodGet, "/v1/models/free-chat", "obk_route", "", false); rec.Code != http.StatusOK {
		t.Fatalf("retrieve route status=%d", rec.Code)
	}
	if rec := do(t, h, http.MethodGet, "/v1/models/route/free-chat", "obk_route", "", false); rec.Code != http.StatusOK {
		t.Fatalf("retrieve route/free-chat status=%d", rec.Code)
	}
	if rec := chatRoute(t, s, "obk_route", `{"model":"route/free-chat"}`); rec.Code != http.StatusOK {
		t.Fatalf("granted route/free-chat status=%d", rec.Code)
	}
	if rec := do(t, h, http.MethodGet, "/v1/models/free-chat", "obk_direct", "", false); rec.Code != http.StatusNotFound {
		t.Fatalf("retrieve hidden route status=%d", rec.Code)
	}
}

// The allowlist check and the provider must read the same "model" from a body.
func TestRestrictedKeyCannotSmuggleModel(t *testing.T) {
	up := &routeUpstream{}
	s := newRouteGateway(t, up)
	s.accessKeys = []gatewaykeys.AccessKey{{ID: "d", Value: "obk_direct", Enabled: true, AllowedModels: []string{"vendor/direct"}}}

	rec := chatRoute(t, s, "obk_direct", `{"model":"vendor/paid","Model":"vendor/direct"}`)
	if got := up.take(); rec.Code != http.StatusBadRequest || got != "" {
		t.Fatalf("case variant: status=%d calls=%q", rec.Code, got)
	}
	chatRoute(t, s, "obk_direct", `{"model":"vendor/paid","model":"vendor/direct"}`)
	if got := up.take(); got == "" || strings.Contains(up.lastBody, "paid") {
		t.Fatalf("duplicate key: calls=%q body=%s", got, up.lastBody)
	}
}

func TestRouteFailoverReachesEveryTier(t *testing.T) {
	up := &routeUpstream{status: map[string]int{}}
	s := newRouteGateway(t, up)
	var first []obelisk.LLMRouteTarget
	for i := range 10 {
		model := "bad" + strconv.Itoa(i)
		first = append(first, obelisk.LLMRouteTarget{AccountID: "a", Model: model})
		up.status["ka "+model] = http.StatusNotFound
	}
	s.routes[0].Tiers = []obelisk.LLMRouteTier{
		{Strategy: obelisk.StrategyPriority, Targets: first},
		{Strategy: obelisk.StrategyPriority, Targets: []obelisk.LLMRouteTarget{{AccountID: "c", Model: "m2"}}},
	}
	rec := chatRoute(t, s, "obk_open", `{"model":"free-chat"}`)
	if rec.Code != http.StatusOK || rec.Header().Get(headerTarget) != "c/m2" {
		t.Fatalf("status=%d target=%q", rec.Code, rec.Header().Get(headerTarget))
	}
}

func TestShorterCooldownDoesNotReplaceLonger(t *testing.T) {
	s := newMultiProviderGateway(nil)
	long := http.Header{"Retry-After": []string{"300"}}
	s.noteFailure("a", "m", llmmetrics.KindRateLimit, long, true)
	s.noteFailure("a", "m", llmmetrics.KindServer, http.Header{}, true)
	if got := time.Until(s.cooldowns[cooldownKey{account: "a", model: "m"}].until); got < 4*time.Minute {
		t.Fatalf("cooldown shortened to %s", got)
	}
}

func TestRouteWithoutUsableTargetsFailsClosed(t *testing.T) {
	up := &routeUpstream{}
	s := newRouteGateway(t, up)
	s.routes[0].Tiers = []obelisk.LLMRouteTier{{Targets: []obelisk.LLMRouteTarget{{AccountID: "gone", Model: "x"}}}}
	rec := chatRoute(t, s, "obk_open", `{"model":"free-chat"}`)
	if got := up.take(); rec.Code != http.StatusServiceUnavailable || got != "" {
		t.Fatalf("status=%d calls=%q", rec.Code, got)
	}
}
