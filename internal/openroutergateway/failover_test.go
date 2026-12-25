package openroutergateway

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/llmmetrics"
)

func newMultiProviderGateway(accounts []upstreamAccount) *Server {
	s := NewServer("")
	s.usage = nil
	s.enabled = true
	s.accessKeys = []gatewaykeys.AccessKey{{ID: "open", Value: "obk_open", Enabled: true}}
	s.selector = NewSelector(accounts)
	s.aliases = map[string]string{}
	for _, a := range accounts {
		if a.Alias != "" {
			s.aliases[a.Alias] = a.ID
		}
		s.providers = append(s.providers, ProviderInfo{ID: a.ID, Label: a.Label, Kind: a.Kind, BaseURL: a.BaseURL, Enabled: true})
	}
	return s
}

func TestFailoverCooldownAndMetrics(t *testing.T) {
	var limitedHits, okHits atomic.Int64
	limited := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		limitedHits.Add(1)
		w.Header().Set("Retry-After", "120")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer limited.Close()
	healthy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		okHits.Add(1)
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("provider got path %q, want /v1/chat/completions", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":34,"total_tokens":46}}`))
	}))
	defer healthy.Close()

	s := newMultiProviderGateway([]upstreamAccount{
		{ID: "a", Key: "ka", Label: "A", Kind: "openai_compat", BaseURL: limited.URL + "/v1"},
		{ID: "b", Key: "kb", Label: "B", Kind: "openai_compat", BaseURL: healthy.URL + "/v1"},
	})
	h := s.Handler()
	body := `{"model":"gpt-x","messages":[]}`

	// The /v1 alias works; the 429 on A fails over to B.
	for i := 0; i < 3; i++ {
		rec := do(t, h, http.MethodPost, "/v1/chat/completions", "obk_open", body, false)
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d status=%d body=%s", i, rec.Code, rec.Body)
		}
	}
	// After the first 429, A is cooling down and skipped, so it is hit at most once.
	if limitedHits.Load() != 1 {
		t.Fatalf("rate-limited provider hit %d times, want 1 (cooldown)", limitedHits.Load())
	}

	m := s.Metrics(24)
	if m.Total.Calls != 4 || m.Total.Errors != 1 {
		t.Fatalf("total=%+v", m.Total)
	}
	var a, b ProviderMetrics
	for _, p := range m.Providers {
		if p.ID == "a" {
			a = p
		} else {
			b = p
		}
	}
	if a.Status != "cooling" || a.CooldownReason != llmmetrics.KindRateLimit || a.ErrorKinds[llmmetrics.KindRateLimit] != 1 {
		t.Fatalf("provider a=%+v", a)
	}
	if b.Calls != 3 || b.PromptTok != 36 || b.CompTok != 102 || len(b.Children) != 1 || b.Children[0].Model != "gpt-x" {
		t.Fatalf("provider b=%+v", b)
	}
	// The retried 429 is one failed attempt, not a failed request.
	if m.Total.Requests != 3 || m.Total.Served != 3 || m.Total.Retries != 1 {
		t.Fatalf("requests=%+v", m.Total)
	}
}

func TestAllProvidersFailReturnsLastUpstreamError(t *testing.T) {
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer down.Close()
	s := newMultiProviderGateway([]upstreamAccount{
		{ID: "a", Key: "k", BaseURL: down.URL + "/v1"},
		{ID: "b", Key: "k", BaseURL: down.URL + "/v1"},
	})
	rec := do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", "obk_open", `{"model":"m"}`, false)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status=%d", rec.Code)
	}
	if got := s.Metrics(24).Total.Errors; got != 2 {
		t.Fatalf("errors=%d want 2", got)
	}
}

func TestCanonicalPath(t *testing.T) {
	for in, want := range map[string]string{
		"/v1/models":           "/api/v1/models",
		"/api/v1/models":       "/api/v1/models",
		"/v1/chat/completions": "/api/v1/chat/completions",
	} {
		got, _, ok := canonicalPath(in)
		if !ok || got != want {
			t.Fatalf("canonicalPath(%q)=%q,%v want %q", in, got, ok, want)
		}
	}
	if _, _, ok := canonicalPath("/other"); ok {
		t.Fatal("unexpected match")
	}
}

func TestMetricsRecordServedModel(t *testing.T) {
	var reply string
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(reply))
	}))
	defer up.Close()
	s := newMultiProviderGateway([]upstreamAccount{{ID: "a", Key: "k", BaseURL: up.URL + "/v1"}})

	for _, tc := range []struct{ requested, reply, served string }{
		{"router/free", `{"model":"vendor/small:free","choices":[{"message":{"content":"\"model\": \"x\""}}]}`, "vendor/small:free"},
		{"router/free", ": PROCESSING\n\ndata: {\"model\":\"vendor/sse\"}\n\ndata: [DONE]\n\n", "vendor/sse"},
		{"gpt-4o", `{"model":"gpt-4o-2024-08-06"}`, "gpt-4o"},
		{"v/m:free", `{"model":"v/m-20260403:free"}`, "v/m:free"},
		{"gpt-4o", `{"model":"gpt-4o-mini"}`, "gpt-4o-mini"},
		{"no-model-in-reply", `{}`, "no-model-in-reply"},
	} {
		reply = tc.reply
		do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", "obk_open", `{"model":"`+tc.requested+`"}`, false)
		last := s.metrics.Summarize(24).Recent[0]
		wantRequested := ""
		if tc.served != tc.requested {
			wantRequested = tc.requested
		}
		if last.Model != tc.served || last.Requested != wantRequested {
			t.Errorf("requested %q: got model=%q requested=%q, want model=%q", tc.requested, last.Model, last.Requested, tc.served)
		}
	}
}
