package llmmetrics

import (
	"testing"
	"time"
)

func fixedNow(t time.Time) func() time.Time { return func() time.Time { return t } }

func TestSummarizeAggregatesAndHealth(t *testing.T) {
	now := time.Date(2026, 1, 2, 12, 30, 0, 0, time.UTC)
	r := New("")
	r.now = fixedNow(now)
	ms := now.UnixMilli()

	for i := 0; i < 18; i++ {
		r.Record(Event{TS: ms, Provider: "a", Model: "m1", Status: 200, LatencyMs: 300, PromptTok: 10, CompTok: 5})
	}
	r.Record(Event{TS: ms, Provider: "a", Model: "m1", Status: 429, ErrKind: KindRateLimit, LatencyMs: 40})
	r.Record(Event{TS: ms, Provider: "a", Model: "m2", Status: 400, ErrKind: KindClient, LatencyMs: 40})
	r.Record(Event{TS: ms - int64(25*time.Hour/time.Millisecond), Provider: "a", Model: "m1", Status: 200, LatencyMs: 1})

	s := r.Summarize(24)
	if len(s.Providers) != 1 {
		t.Fatalf("providers=%d", len(s.Providers))
	}
	p := s.Providers[0]
	if p.Calls != 20 || p.Errors != 2 {
		t.Fatalf("calls=%d errors=%d (old event must fall outside window)", p.Calls, p.Errors)
	}
	// 1 provider-side error of 20 calls; the 400 is excluded from health.
	if p.ErrorRate != 5 || p.Status != "unhealthy" {
		t.Fatalf("rate=%v status=%s", p.ErrorRate, p.Status)
	}
	if p.PromptTok != 180 || p.CompTok != 90 {
		t.Fatalf("tokens=%d/%d", p.PromptTok, p.CompTok)
	}
	if p.P50Ms != 400 {
		t.Fatalf("p50=%d", p.P50Ms)
	}
	if len(p.Series) != 24 || p.Series[23].Calls != 20 || p.Series[23].TopError != KindRateLimit {
		t.Fatalf("series=%+v", p.Series[23])
	}
	if len(p.Children) != 2 || p.Children[0].Model != "m1" {
		t.Fatalf("children=%+v", p.Children)
	}
}

// A failover that succeeds is one served request, even though one attempt failed.
func TestPivotsSeparateRequestsFromAttempts(t *testing.T) {
	now := time.Date(2026, 1, 2, 12, 30, 0, 0, time.UTC)
	r := New("")
	r.now = fixedNow(now)
	ms := now.UnixMilli()
	r.Record(Event{TS: ms, Provider: "a", Model: "m", Route: "chat", Status: 429, ErrKind: KindRateLimit, Retried: true})
	r.Record(Event{TS: ms, Provider: "b", Model: "m", Route: "chat", Status: 200, Attempt: 1})
	r.Record(Event{TS: ms - 3*3_600_000, Provider: "b", Model: "direct", Status: 200})

	s := r.Summarize(1)
	if len(s.Series) != 12 || s.BucketMinutes != 5 || s.Total.Calls != 2 || s.Total.Requests != 1 || s.Total.Served != 1 {
		t.Fatalf("1h: points=%d total=%+v", len(s.Series), s.Total)
	}
	route := s.Routes[0]
	if route.Key != "chat" || route.Status != "healthy" || route.Retries != 1 || len(route.Children) != 2 {
		t.Fatalf("route=%+v", route)
	}
	// The same model across two providers is one model row, and the failing provider stays unhealthy.
	if len(s.Models) != 1 || len(s.Models[0].Children) != 2 {
		t.Fatalf("models=%+v", s.Models)
	}
	for _, p := range s.Providers {
		if p.Key == "a" && p.Status != "unhealthy" {
			t.Fatalf("provider a=%+v", p)
		}
	}
	if day := r.Summarize(24); day.Total.Calls != 3 || len(day.Routes) != 2 || len(day.Recent) != 3 || len(s.Recent) != 2 {
		t.Fatalf("24h total=%+v recent=%d/%d", day.Total, len(day.Recent), len(s.Recent))
	}
}

func TestModelsGroupUnderRequestedModel(t *testing.T) {
	now := time.Date(2026, 1, 2, 12, 30, 0, 0, time.UTC)
	r := New("")
	r.now = fixedNow(now)
	ms := now.UnixMilli()
	r.Record(Event{TS: ms, Provider: "a", Model: "vendor/x", Requested: "router/free", Status: 200})
	r.Record(Event{TS: ms, Provider: "a", Model: "vendor/y", Requested: "router/free", Status: 200})
	r.Record(Event{TS: ms, Provider: "a", Model: "vendor/y", Requested: "router/free", Status: 200})
	r.Record(Event{TS: ms, Provider: "a", Model: "router/free", Status: 429, ErrKind: KindRateLimit})

	models := r.Summarize(24).Providers[0].Children
	if len(models) != 1 || models[0].Model != "router/free" || models[0].Calls != 4 || models[0].Errors != 1 {
		t.Fatalf("models=%+v", models)
	}
	served := models[0].Served
	if len(served) != 2 || served[0].Model != "vendor/y" || served[0].Calls != 2 || served[1].Model != "vendor/x" {
		t.Fatalf("served=%+v", served)
	}
}

func TestReplayRestoresWindow(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 1, 2, 12, 30, 0, 0, time.UTC)

	r := New(dir)
	r.now = fixedNow(now)
	r.Record(Event{TS: now.UnixMilli(), Provider: "a", Model: "m", Status: 200, LatencyMs: 100})
	r.Record(Event{TS: now.UnixMilli() - 3_600_000, Provider: "a", Model: "m", Status: 500, ErrKind: KindServer, LatencyMs: 100})
	r.Close()

	r2 := &Recorder{dir: dir, now: fixedNow(now), buckets: map[bucketKey]*agg{}}
	r2.replay()
	s := r2.Summarize(24)
	if len(s.Providers) != 1 || s.Providers[0].Calls != 2 || s.Providers[0].Errors != 1 {
		t.Fatalf("replayed summary=%+v", s.Providers)
	}
}
