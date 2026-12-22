package openroutergateway

import (
	"context"
	"errors"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/llmmetrics"
)

const (
	usageTailBytes = 16 << 10
	// The served model is near the start of a response, after any SSE keep-alive comments.
	modelHeadBytes  = 32 << 10
	defaultCooldown = 30 * time.Second
	outageCooldown  = 10 * time.Second
	creditCooldown  = 60 * time.Second
	maxCooldown     = 10 * time.Minute
)

var (
	promptTokRe = regexp.MustCompile(`"(?:prompt|input)_tokens"\s*:\s*(\d+)`)
	compTokRe   = regexp.MustCompile(`"(?:completion|output)_tokens"\s*:\s*(\d+)`)
	modelRe     = regexp.MustCompile(`"model"\s*:\s*"([^"\\]{1,200})"`)
	costRe      = regexp.MustCompile(`"cost"\s*:\s*(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)`)
	// snapshotRe matches the date suffix providers append to a model id (-2024-08-06, -20250101, -0613).
	snapshotRe = regexp.MustCompile(`^-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$`)
)

// captureWriter passes a response through while noting time-to-first-byte and keeping the
// head of the body (served model) and its tail, where OpenAI-style APIs report token usage
// (JSON and final SSE chunk).
type captureWriter struct {
	http.ResponseWriter
	start time.Time
	ttfb  time.Duration
	head  []byte
	tail  []byte
}

// textual reports whether the response can name a model and usage; audio and video can't.
func (c *captureWriter) textual() bool {
	ct := c.Header().Get("Content-Type")
	return ct == "" || strings.Contains(ct, "json") || strings.HasPrefix(ct, "text/")
}

// cost is what the provider says the call cost in USD, when it says.
func (c *captureWriter) cost() float64 {
	all := costRe.FindAllSubmatch(c.tail, -1)
	if len(all) == 0 || !c.textual() {
		return 0
	}
	v, _ := strconv.ParseFloat(string(all[len(all)-1][1]), 64)
	return v
}

func (c *captureWriter) Write(p []byte) (int, error) {
	if c.ttfb == 0 {
		c.ttfb = time.Since(c.start)
	}
	if room := modelHeadBytes - len(c.head); room > 0 {
		c.head = append(c.head, p[:min(room, len(p))]...)
	}
	c.tail = append(c.tail, p...)
	if len(c.tail) > usageTailBytes {
		c.tail = append(c.tail[:0], c.tail[len(c.tail)-usageTailBytes:]...)
	}
	return c.ResponseWriter.Write(p)
}

func (c *captureWriter) Flush() {
	if f, ok := c.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (c *captureWriter) Unwrap() http.ResponseWriter { return c.ResponseWriter }

func lastInt(re *regexp.Regexp, b []byte) int64 {
	all := re.FindAllSubmatch(b, -1)
	if len(all) == 0 {
		return 0
	}
	n, _ := strconv.ParseInt(string(all[len(all)-1][1]), 10, 64)
	return n
}

// usage extracts (prompt, completion) token counts from the captured tail; zero when absent.
func (c *captureWriter) usage() (int64, int64) {
	if !c.textual() {
		return 0, 0
	}
	return lastInt(promptTokRe, c.tail), lastInt(compTokRe, c.tail)
}

// servedModel returns the model named by the response, or requested when it names none or only a
// dated snapshot of it. The tail is searched too: embedding responses put "model" after the data.
func (c *captureWriter) servedModel(requested string) string {
	m := modelRe.FindSubmatch(c.head)
	if m == nil {
		m = modelRe.FindSubmatch(c.tail)
	}
	if m == nil || !c.textual() || isSnapshotOf(string(m[1]), requested) {
		return requested
	}
	return string(m[1])
}

// isSnapshotOf reports whether served is requested plus a date suffix (same ":variant").
func isSnapshotOf(served, requested string) bool {
	sBase, sVariant, _ := strings.Cut(served, ":")
	rBase, rVariant, _ := strings.Cut(requested, ":")
	suffix, ok := strings.CutPrefix(sBase, rBase)
	return ok && sVariant == rVariant && snapshotRe.MatchString(suffix)
}

// classifyUpstream maps a transport error or HTTP status to a metrics error kind ("" = success).
func classifyUpstream(status int, err error) string {
	if err != nil {
		var ne net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
			return llmmetrics.KindTimeout
		}
		return llmmetrics.KindNetwork
	}
	switch {
	case status == http.StatusTooManyRequests:
		return llmmetrics.KindRateLimit
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return llmmetrics.KindAuth
	case status == http.StatusPaymentRequired:
		return llmmetrics.KindQuota
	case status == http.StatusRequestTimeout || status == http.StatusGatewayTimeout:
		return llmmetrics.KindTimeout
	case status >= 500:
		return llmmetrics.KindServer
	case status >= 400:
		return llmmetrics.KindClient
	}
	return ""
}

// cooldownFor returns how long a provider should be skipped after a failed attempt (0 = none).
func cooldownFor(kind string, h http.Header) time.Duration {
	switch kind {
	case llmmetrics.KindRateLimit:
		if d := parseRetryAfter(h.Get("Retry-After")); d > 0 {
			return min(d, maxCooldown)
		}
		return defaultCooldown
	case llmmetrics.KindAuth, llmmetrics.KindQuota:
		return creditCooldown
	case llmmetrics.KindServer, llmmetrics.KindNetwork, llmmetrics.KindTimeout:
		return outageCooldown
	}
	return 0
}

func parseRetryAfter(v string) time.Duration {
	if v == "" {
		return 0
	}
	if secs, err := strconv.Atoi(v); err == nil && secs > 0 {
		return time.Duration(secs) * time.Second
	}
	if t, err := http.ParseTime(v); err == nil {
		if d := time.Until(t); d > 0 {
			return d
		}
	}
	return 0
}

type cooldown struct {
	until  time.Time
	reason string
}

// cooldownKey scopes a cooldown to a whole provider (model "") or one model on it.
type cooldownKey struct {
	account string
	model   string
}

// noteFailure cools down what failed. In a route, rate limits, outages and timeouts only
// affect that model, so the provider's other models stay usable.
func (s *Server) noteFailure(account, model, reason string, h http.Header, routed bool) {
	d := cooldownFor(reason, h)
	if d <= 0 {
		return
	}
	key := cooldownKey{account: account}
	switch reason {
	case llmmetrics.KindRateLimit, llmmetrics.KindServer, llmmetrics.KindTimeout:
		if routed {
			key.model = model
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cooldowns == nil {
		s.cooldowns = map[cooldownKey]cooldown{}
	}
	until := time.Now().Add(d)
	// A later, milder failure must not cut short a long Retry-After.
	if s.cooldowns[key].until.After(until) {
		return
	}
	s.cooldowns[key] = cooldown{until: until, reason: reason}
}

func (s *Server) clearCooldown(account, model string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.cooldowns, cooldownKey{account: account})
	delete(s.cooldowns, cooldownKey{account: account, model: model})
}

func (s *Server) coolingLocked(account, model string, now time.Time) bool {
	return s.cooldowns[cooldownKey{account: account}].until.After(now) ||
		s.cooldowns[cooldownKey{account: account, model: model}].until.After(now)
}

// preferAvailable moves providers that are cooling down to the back of the rotation, so they
// are only tried when nothing else is left. Order within each group is preserved.
func (s *Server) preferAvailable(accounts []upstreamAccount, model string) []upstreamAccount {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if len(s.cooldowns) == 0 {
		return accounts
	}
	now := time.Now()
	ready := make([]upstreamAccount, 0, len(accounts))
	var cooling []upstreamAccount
	for _, a := range accounts {
		if s.coolingLocked(a.ID, model, now) {
			cooling = append(cooling, a)
			continue
		}
		ready = append(ready, a)
	}
	return append(ready, cooling...)
}

// recordAttempt stores one upstream attempt in the metrics window.
func (s *Server) recordAttempt(ev llmmetrics.Event) {
	if s.metrics == nil {
		return
	}
	s.metrics.Record(ev)
}
