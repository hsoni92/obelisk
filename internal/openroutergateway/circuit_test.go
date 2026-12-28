package openroutergateway

import (
	"net/http"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/llmmetrics"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestExponentialBackoffEscalatesAndIgnoresClientErrors(t *testing.T) {
	if got := classifyUpstream(http.StatusNotFound, nil); got != llmmetrics.KindNotFound {
		t.Fatalf("404 classified as %q, want %q", got, llmmetrics.KindNotFound)
	}
	if got := backoffFor(llmmetrics.KindClient, 1, http.Header{}); got != 0 {
		t.Fatalf("400 client error returned backoff %s, want 0", got)
	}
	if got := backoffFor(llmmetrics.KindNotFound, 1, http.Header{}); got != notFoundCooldown {
		t.Fatalf("404 backoff=%s, want %s", got, notFoundCooldown)
	}
	b1 := exponentialBackoff(defaultCooldown, 1, maxBackoffCooldown)
	b2 := exponentialBackoff(defaultCooldown, 2, maxBackoffCooldown)
	b3 := exponentialBackoff(defaultCooldown, 3, maxBackoffCooldown)
	if !(b1 < b2 && b2 < b3) {
		t.Fatalf("expected strictly escalating backoff, got %s, %s, %s", b1, b2, b3)
	}
}

func TestSingleFlightHalfOpenProbing(t *testing.T) {
	s := newMultiProviderGateway(nil)
	past := time.Now().Add(-5 * time.Second)
	s.cooldowns = map[cooldownKey]cooldown{
		{account: "a", model: "m"}: {
			until:    past,
			reason:   llmmetrics.KindServer,
			failures: 2,
			state:    CircuitOpen,
		},
	}

	s.mu.Lock()
	skip1, _ := s.acquireTargetLocked("a", "m", time.Now())
	skip2, _ := s.acquireTargetLocked("a", "m", time.Now())
	state := s.cooldowns[cooldownKey{account: "a", model: "m"}].state
	s.mu.Unlock()

	if skip1 {
		t.Fatal("first caller after cooldown should be allowed as half-open probe")
	}
	if !skip2 {
		t.Fatal("second concurrent caller should be skipped while probe is in flight")
	}
	if state != CircuitHalfOpen {
		t.Fatalf("state=%q, want %q", state, CircuitHalfOpen)
	}
}

func TestLastResortOpenTargetsOrderedBySoonestExpiry(t *testing.T) {
	accounts := []upstreamAccount{
		{ID: "a", Key: "ka", Label: "A"},
		{ID: "b", Key: "kb", Label: "B"},
	}
	s := newMultiProviderGateway(accounts)
	now := time.Now()
	s.cooldowns = map[cooldownKey]cooldown{
		{account: "a", model: "m1"}: {until: now.Add(10 * time.Minute), reason: llmmetrics.KindServer, failures: 3, state: CircuitOpen},
		{account: "b", model: "m2"}: {until: now.Add(1 * time.Minute), reason: llmmetrics.KindServer, failures: 1, state: CircuitOpen},
	}
	route := obelisk.LLMRoute{
		Name: "r",
		Tiers: []obelisk.LLMRouteTier{{
			Strategy: obelisk.StrategyPriority,
			Targets: []obelisk.LLMRouteTarget{
				{AccountID: "a", Model: "m1"},
				{AccountID: "b", Model: "m2"},
			},
		}},
	}
	plan, err := s.planRoute(route, accounts, requestBody{raw: []byte(`{"model":"r"}`)})
	if err != nil {
		t.Fatalf("planRoute: %v", err)
	}
	if len(plan) != 2 || plan[0].acc.ID != "b" {
		t.Fatalf("expected b (soonest expiry) first, got %s", plan[0].acc.ID)
	}
}

func TestResetCircuit(t *testing.T) {
	s := newMultiProviderGateway(nil)
	s.noteFailure("a", "m1", llmmetrics.KindRateLimit, http.Header{}, true)
	s.noteFailure("a", "m2", llmmetrics.KindNotFound, http.Header{}, true)
	if n := s.ResetCircuit("a", "m1"); n != 1 {
		t.Fatalf("cleared=%d, want 1", n)
	}
	if n := s.ResetCircuit("a", ""); n != 1 {
		t.Fatalf("cleared=%d, want 1 remaining", n)
	}
	if len(s.cooldowns) != 0 {
		t.Fatalf("expected empty cooldowns, got %+v", s.cooldowns)
	}
}
