package gatewaykeys

import (
	"sync"
	"time"
)

// UsageTracker batches persisting RequestCount and LastUsedAt after authenticated requests.
type UsageTracker struct {
	mu      sync.Mutex
	pending map[string]int64
	flush   func(counts map[string]int64) error
	stop    chan struct{}
}

// NewUsageTracker starts a background flush every interval.
func NewUsageTracker(flush func(counts map[string]int64) error, interval time.Duration) *UsageTracker {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	t := &UsageTracker{
		pending: map[string]int64{},
		flush:   flush,
		stop:    make(chan struct{}),
	}
	go func() {
		tick := time.NewTicker(interval)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				_ = t.Flush()
			case <-t.stop:
				return
			}
		}
	}()
	return t
}

// Record schedules usage accounting for keyID.
func (t *UsageTracker) Record(keyID string) {
	if keyID == "" {
		return
	}
	t.mu.Lock()
	t.pending[keyID]++
	t.mu.Unlock()
}

// Flush persists pending key ids now.
func (t *UsageTracker) Flush() error {
	t.mu.Lock()
	if len(t.pending) == 0 {
		t.mu.Unlock()
		return nil
	}
	counts := t.pending
	t.pending = map[string]int64{}
	t.mu.Unlock()
	if t.flush == nil || len(counts) == 0 {
		return nil
	}
	return t.flush(counts)
}

// Stop ends the background goroutine.
func (t *UsageTracker) Stop() {
	select {
	case <-t.stop:
	default:
		close(t.stop)
	}
}