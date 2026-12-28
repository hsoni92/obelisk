package openroutergateway

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/llmmetrics"
)

const probeInterval = 30 * time.Second

// StartProber runs a lightweight background recovery loop that checks open circuits whose
// cooldown is about to elapse using zero-cost GET /models probes (no token spend).
// It stops cleanly when ctx is cancelled.
func (s *Server) StartProber(ctx context.Context) {
	ticker := time.NewTicker(probeInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.probeOpenCircuits(ctx)
		}
	}
}

type probeTask struct {
	key    cooldownKey
	acc    upstreamAccount
	reason string
}

func (s *Server) probeOpenCircuits(ctx context.Context) {
	now := time.Now()
	var tasks []probeTask

	s.mu.Lock()
	snapshot := s.selector.Snapshot()
	for k, c := range s.cooldowns {
		if c.probeInFlight || c.until.After(now.Add(5*time.Second)) {
			continue
		}
		// Only auto-probe account-level reachability/auth/server failures with GET /models.
		// Model-level rate-limit/404/timeout circuits are verified by single-flight half-open
		// requests or manual reset so a healthy /models endpoint never falsely clears them.
		if k.model != "" {
			continue
		}
		switch c.reason {
		case llmmetrics.KindAuth, llmmetrics.KindNetwork, llmmetrics.KindServer:
		default:
			continue
		}
		acc, ok := findAccount(snapshot, k.account)
		if !ok {
			continue
		}
		c.state = CircuitHalfOpen
		c.probeInFlight = true
		s.cooldowns[k] = c
		tasks = append(tasks, probeTask{key: k, acc: acc, reason: c.reason})
	}
	s.mu.Unlock()

	for _, task := range tasks {
		if ctx.Err() != nil {
			return
		}
		ok, status, err := s.probeModelsEndpoint(ctx, task.acc)
		if ok {
			// If it was a model-level 404, only clear it when we didn't get a failure on /models.
			s.recordSuccess(task.key.account, task.key.model, 0)
			continue
		}
		kind := classifyUpstream(status, err)
		if kind == "" {
			kind = task.reason
		}
		s.noteFailure(task.key.account, task.key.model, kind, http.Header{}, task.key.model != "")
	}
}

func (s *Server) probeModelsEndpoint(ctx context.Context, acc upstreamAccount) (bool, int, error) {
	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	url := strings.TrimRight(acc.BaseURL, "/") + "/models"
	req, err := http.NewRequestWithContext(probeCtx, http.MethodGet, url, nil)
	if err != nil {
		return false, 0, err
	}
	if acc.Key != "" {
		req.Header.Set("Authorization", "Bearer "+acc.Key)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return false, 0, err
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300, resp.StatusCode, nil
}
