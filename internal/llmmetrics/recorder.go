// Package llmmetrics keeps a lightweight 24h rolling window of LLM gateway call metrics.
//
// Events are aggregated into 5-minute buckets per (route, provider, model) in memory (constant
// memory regardless of traffic) and appended to hourly JSONL files so the window survives
// restarts. Prompt content is never recorded.
package llmmetrics

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	Window     = 24 * time.Hour
	bucketSize = 5 * time.Minute
	recentCap  = 200
	filePrefix = "llm-"
	fileSuffix = ".jsonl"
)

// Error kinds attached to failed calls.
const (
	KindRateLimit = "rate_limit"
	KindAuth      = "auth"
	KindQuota     = "quota"
	KindTimeout   = "timeout"
	KindServer    = "server"
	KindNetwork   = "network"
	KindNotFound  = "not_found"
	KindClient    = "client"
)

// latencyBoundsMs are histogram upper bounds; one extra overflow bucket follows.
var latencyBoundsMs = []int64{50, 100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 102400, 153600, 204800, 307200}

// Event is one upstream attempt. A request retried on another provider yields several events.
type Event struct {
	TS        int64  `json:"ts"` // unix ms
	Provider  string `json:"p"`
	Model     string `json:"m,omitempty"`  // model that served the call, else the requested one
	Requested string `json:"rm,omitempty"` // requested model, when it differs from Model
	// Capability is empty for calls recorded before it was tracked, which were all chat.
	Capability string  `json:"cap,omitempty"`
	Cost       float64 `json:"usd,omitempty"`
	Status     int     `json:"s"`
	ErrKind    string  `json:"e,omitempty"` // empty means success
	LatencyMs  int64   `json:"l"`
	TTFBMs     int64   `json:"t,omitempty"`
	Stream     bool    `json:"st,omitempty"`
	PromptTok  int64   `json:"pt,omitempty"`
	CompTok    int64   `json:"ct,omitempty"`
	Attempt    int     `json:"a,omitempty"`  // 0 = first attempt, >0 = failover
	Route      string  `json:"r,omitempty"`  // route the client asked for
	ReqID      string  `json:"q,omitempty"`  // groups the attempts of one request
	Retried    bool    `json:"rt,omitempty"` // the gateway moved on, so the client never saw this result
}

func (e Event) OK() bool { return e.ErrKind == "" }

type bucketKey struct {
	capability string
	route      string
	provider   string
	model      string
	requested  string // set only when the request was answered by a different model
	slot       int64
}

type agg struct {
	calls         int64
	errors        int64
	retried       int64
	retriedClient int64
	kinds         map[string]int64
	promptTok     int64
	compTok       int64
	hist          []int64
	latSum        int64
	cost          float64
}

func newAgg() *agg {
	return &agg{kinds: map[string]int64{}, hist: make([]int64, len(latencyBoundsMs)+1)}
}

func (a *agg) add(e Event) {
	a.calls++
	if !e.OK() {
		a.errors++
		a.kinds[e.ErrKind]++
	}
	if e.Retried {
		a.retried++
		if e.ErrKind == KindClient {
			a.retriedClient++
		}
	}
	a.promptTok += e.PromptTok
	a.compTok += e.CompTok
	a.latSum += e.LatencyMs
	a.cost += e.Cost
	a.hist[histIndex(e.LatencyMs)]++
}

func (a *agg) merge(o *agg) {
	a.calls += o.calls
	a.errors += o.errors
	a.retried += o.retried
	a.retriedClient += o.retriedClient
	for k, v := range o.kinds {
		a.kinds[k] += v
	}
	a.promptTok += o.promptTok
	a.compTok += o.compTok
	a.latSum += o.latSum
	a.cost += o.cost
	for i, v := range o.hist {
		a.hist[i] += v
	}
}

func histIndex(ms int64) int {
	for i, b := range latencyBoundsMs {
		if ms <= b {
			return i
		}
	}
	return len(latencyBoundsMs)
}

// percentile returns the upper bound (ms) of the histogram bucket holding the p-th percentile.
func (a *agg) percentile(p float64) int64 {
	if a.calls == 0 {
		return 0
	}
	rank := int64(float64(a.calls)*p/100 + 0.999999)
	if rank < 1 {
		rank = 1
	}
	var seen int64
	for i, v := range a.hist {
		seen += v
		if seen >= rank {
			if i < len(latencyBoundsMs) {
				return latencyBoundsMs[i]
			}
			return latencyBoundsMs[len(latencyBoundsMs)-1]
		}
	}
	return 0
}

// Recorder aggregates events and persists them. A nil *Recorder is a safe no-op.
type Recorder struct {
	dir string
	now func() time.Time

	mu      sync.Mutex
	buckets map[bucketKey]*agg
	recent  []Event

	file     *os.File
	fileHour int64
}

// New creates a recorder persisting under dir (created if needed) and replays the last 24h.
// An empty dir disables persistence.
func New(dir string) *Recorder {
	r := &Recorder{dir: dir, now: time.Now, buckets: map[bucketKey]*agg{}}
	if dir != "" {
		if err := os.MkdirAll(dir, 0o700); err == nil {
			r.replay()
		}
	}
	return r
}

func slotOf(ts int64) int64 { return ts / bucketSize.Milliseconds() }

func hourOf(ts int64) int64 { return ts / time.Hour.Milliseconds() }

func (r *Recorder) addLocked(e Event) {
	if e.Capability == "" {
		e.Capability = "chat"
	}
	k := bucketKey{capability: e.Capability, route: e.Route, provider: e.Provider, model: e.Model, requested: e.Requested, slot: slotOf(e.TS)}
	a := r.buckets[k]
	if a == nil {
		a = newAgg()
		r.buckets[k] = a
	}
	a.add(e)
}

func (r *Recorder) pruneLocked(nowMs int64) {
	cutoff := slotOf(nowMs - Window.Milliseconds())
	for k := range r.buckets {
		if k.slot < cutoff {
			delete(r.buckets, k)
		}
	}
}

// Record adds an event to the window and appends it to the current hourly log file.
func (r *Recorder) Record(e Event) {
	if r == nil {
		return
	}
	if e.TS == 0 {
		e.TS = r.now().UnixMilli()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.addLocked(e)
	r.recent = append(r.recent, e)
	if len(r.recent) > recentCap {
		r.recent = append(r.recent[:0], r.recent[len(r.recent)-recentCap:]...)
	}
	r.appendLocked(e)
}

func (r *Recorder) appendLocked(e Event) {
	if r.dir == "" {
		return
	}
	h := hourOf(e.TS)
	if r.file == nil || r.fileHour != h {
		if r.file != nil {
			_ = r.file.Close()
			r.file = nil
		}
		name := filepath.Join(r.dir, fmt.Sprintf("%s%d%s", filePrefix, h, fileSuffix))
		f, err := os.OpenFile(name, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
		if err != nil {
			return
		}
		r.file, r.fileHour = f, h
		r.pruneFilesLocked(e.TS)
		r.pruneLocked(e.TS)
	}
	line, err := json.Marshal(e)
	if err != nil {
		return
	}
	_, _ = r.file.Write(append(line, '\n'))
}

func hourFromName(name string) (int64, bool) {
	if !strings.HasPrefix(name, filePrefix) || !strings.HasSuffix(name, fileSuffix) {
		return 0, false
	}
	var h int64
	if _, err := fmt.Sscanf(strings.TrimSuffix(strings.TrimPrefix(name, filePrefix), fileSuffix), "%d", &h); err != nil {
		return 0, false
	}
	return h, true
}

func (r *Recorder) pruneFilesLocked(nowMs int64) {
	oldest := hourOf(nowMs - Window.Milliseconds())
	entries, _ := os.ReadDir(r.dir)
	for _, ent := range entries {
		if h, ok := hourFromName(ent.Name()); ok && h < oldest {
			_ = os.Remove(filepath.Join(r.dir, ent.Name()))
		}
	}
}

func (r *Recorder) replay() {
	nowMs := r.now().UnixMilli()
	cutoff := nowMs - Window.Milliseconds()
	entries, err := os.ReadDir(r.dir)
	if err != nil {
		return
	}
	var names []string
	for _, ent := range entries {
		if h, ok := hourFromName(ent.Name()); ok && h >= hourOf(cutoff) {
			names = append(names, ent.Name())
		}
	}
	sort.Slice(names, func(i, j int) bool {
		hi, _ := hourFromName(names[i])
		hj, _ := hourFromName(names[j])
		return hi < hj
	})
	for _, n := range names {
		f, err := os.Open(filepath.Join(r.dir, n))
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 0, 64*1024), 1<<20)
		for sc.Scan() {
			var e Event
			if json.Unmarshal(sc.Bytes(), &e) != nil || e.TS < cutoff {
				continue
			}
			r.addLocked(e)
			r.recent = append(r.recent, e)
		}
		_ = f.Close()
	}
	if len(r.recent) > recentCap {
		r.recent = append([]Event(nil), r.recent[len(r.recent)-recentCap:]...)
	}
	r.pruneFilesLocked(nowMs)
}

// Close closes the log file.
func (r *Recorder) Close() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.file != nil {
		_ = r.file.Close()
		r.file = nil
	}
}
