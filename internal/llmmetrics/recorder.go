// Package llmmetrics keeps a lightweight 24h rolling window of LLM gateway call metrics.
//
// Events are aggregated into 5-minute buckets per (provider, model) in memory (constant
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
	recentCap  = 50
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
	KindClient    = "client"
)

// latencyBoundsMs are histogram upper bounds; one extra overflow bucket follows.
var latencyBoundsMs = []int64{50, 100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200}

// Event is one upstream attempt. A request retried on another provider yields several events.
type Event struct {
	TS        int64  `json:"ts"` // unix ms
	Provider  string `json:"p"`
	Model     string `json:"m,omitempty"`  // model that served the call, else the requested one
	Requested string `json:"rm,omitempty"` // requested model, when it differs from Model
	Status    int    `json:"s"`
	ErrKind   string `json:"e,omitempty"` // empty means success
	LatencyMs int64  `json:"l"`
	TTFBMs    int64  `json:"t,omitempty"`
	Stream    bool   `json:"st,omitempty"`
	PromptTok int64  `json:"pt,omitempty"`
	CompTok   int64  `json:"ct,omitempty"`
	Attempt   int    `json:"a,omitempty"` // 0 = first attempt, >0 = failover
	Route     string `json:"r,omitempty"` // route the client asked for
	ReqID     string `json:"q,omitempty"` // groups the attempts of one request
}

func (e Event) OK() bool { return e.ErrKind == "" }

type bucketKey struct {
	provider  string
	model     string
	requested string // set only when the request was answered by a different model
	slot      int64
}

type agg struct {
	calls     int64
	errors    int64
	kinds     map[string]int64
	promptTok int64
	compTok   int64
	hist      []int64
	latSum    int64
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
	a.promptTok += e.PromptTok
	a.compTok += e.CompTok
	a.latSum += e.LatencyMs
	a.hist[histIndex(e.LatencyMs)]++
}

func (a *agg) merge(o *agg) {
	a.calls += o.calls
	a.errors += o.errors
	for k, v := range o.kinds {
		a.kinds[k] += v
	}
	a.promptTok += o.promptTok
	a.compTok += o.compTok
	a.latSum += o.latSum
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
			return latencyBoundsMs[len(latencyBoundsMs)-1] * 2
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
	k := bucketKey{provider: e.Provider, model: e.Model, requested: e.Requested, slot: slotOf(e.TS)}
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

// Stats is a summarized group of calls.
type Stats struct {
	Calls      int64            `json:"calls"`
	Errors     int64            `json:"errors"`
	ErrorRate  float64          `json:"error_rate"` // percent of provider-side failures, 0..100
	P50Ms      int64            `json:"p50_ms"`
	P95Ms      int64            `json:"p95_ms"`
	AvgMs      int64            `json:"avg_ms"`
	PromptTok  int64            `json:"prompt_tokens"`
	CompTok    int64            `json:"completion_tokens"`
	ErrorKinds map[string]int64 `json:"error_kinds,omitempty"`
}

// Hour is one hourly point of a 24h strip.
type Hour struct {
	Hour      int64  `json:"hour"` // unix hour
	Calls     int64  `json:"calls"`
	Errors    int64  `json:"errors"`
	TopError  string `json:"top_error,omitempty"`
	Tokens    int64  `json:"tokens"`
	PromptTok int64  `json:"prompt_tokens"`
	CompTok   int64  `json:"completion_tokens"`
	P50Ms     int64  `json:"p50_ms"`
	P95Ms     int64  `json:"p95_ms"`
}

// ModelStats is one model row, keyed by the requested model.
type ModelStats struct {
	Model string `json:"model"`
	Stats
	// Served breaks down the calls another model answered (e.g. behind a router id).
	Served []ModelStats `json:"served,omitempty"`
}

type modelAcc struct {
	all    *agg
	served map[string]*agg
}

func modelRows(by map[string]*agg) []ModelStats {
	rows := make([]ModelStats, 0, len(by))
	for m, a := range by {
		rows = append(rows, ModelStats{Model: m, Stats: statsOf(a)})
	}
	sortModels(rows)
	return rows
}

func sortModels(rows []ModelStats) {
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Calls != rows[j].Calls {
			return rows[i].Calls > rows[j].Calls
		}
		return rows[i].Model < rows[j].Model
	})
}

// ProviderStats is the per-provider summary.
type ProviderStats struct {
	Provider string `json:"provider"`
	Status   string `json:"status"` // healthy | degraded | unhealthy | idle
	Stats
	Hourly []Hour       `json:"hourly"`
	Models []ModelStats `json:"models"`
}

// Summary is the full 24h view.
type Summary struct {
	WindowHours int             `json:"window_hours"`
	Total       Stats           `json:"total"`
	Hourly      []Hour          `json:"hourly"`
	Providers   []ProviderStats `json:"providers"`
	Recent      []Event         `json:"recent"`
}

func statsOf(a *agg) Stats {
	s := Stats{
		Calls: a.calls, Errors: a.errors,
		P50Ms: a.percentile(50), P95Ms: a.percentile(95),
		PromptTok: a.promptTok, CompTok: a.compTok,
	}
	if a.calls > 0 {
		s.AvgMs = a.latSum / a.calls
		// Client mistakes (4xx) are not the provider's fault, so they don't affect health.
		s.ErrorRate = round1(float64(a.errors-a.kinds[KindClient]) / float64(a.calls) * 100)
	}
	if len(a.kinds) > 0 {
		s.ErrorKinds = map[string]int64{}
		for k, v := range a.kinds {
			s.ErrorKinds[k] = v
		}
	}
	return s
}

func round1(f float64) float64 {
	return float64(int64(f*10+0.5)) / 10
}

func topKind(kinds map[string]int64) string {
	best, bestN := "", int64(0)
	for k, v := range kinds {
		if k == KindClient {
			continue
		}
		if v > bestN || (v == bestN && k < best) {
			best, bestN = k, v
		}
	}
	return best
}

func healthOf(s Stats) string {
	switch {
	case s.Calls == 0:
		return "idle"
	case s.ErrorRate >= 5:
		return "unhealthy"
	case s.ErrorRate >= 1 || s.P95Ms >= 15_000:
		return "degraded"
	default:
		return "healthy"
	}
}

// Summarize builds the 24h view as of now.
func (r *Recorder) Summarize() Summary {
	if r == nil {
		return Summary{WindowHours: 24, Providers: []ProviderStats{}}
	}
	nowMs := r.now().UnixMilli()
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(nowMs)

	curHour := hourOf(nowMs)
	startHour := curHour - 23
	slotsPerHour := int64(time.Hour / bucketSize)

	total := newAgg()
	hourTotals := make(map[int64]*agg)
	type provAcc struct {
		all    *agg
		hourly map[int64]*agg
		models map[string]*modelAcc
	}
	provs := map[string]*provAcc{}
	into := func(m map[int64]*agg, h int64, a *agg) {
		if m[h] == nil {
			m[h] = newAgg()
		}
		m[h].merge(a)
	}

	for k, a := range r.buckets {
		h := k.slot / slotsPerHour
		if h < startHour || h > curHour {
			continue
		}
		total.merge(a)
		into(hourTotals, h, a)
		p := provs[k.provider]
		if p == nil {
			p = &provAcc{all: newAgg(), hourly: map[int64]*agg{}, models: map[string]*modelAcc{}}
			provs[k.provider] = p
		}
		p.all.merge(a)
		into(p.hourly, h, a)
		m := k.model
		if k.requested != "" {
			m = k.requested
		}
		if m == "" {
			m = "(none)"
		}
		if p.models[m] == nil {
			p.models[m] = &modelAcc{all: newAgg(), served: map[string]*agg{}}
		}
		p.models[m].all.merge(a)
		if k.requested != "" {
			if p.models[m].served[k.model] == nil {
				p.models[m].served[k.model] = newAgg()
			}
			p.models[m].served[k.model].merge(a)
		}
	}

	strip := func(by map[int64]*agg) []Hour {
		out := make([]Hour, 0, 24)
		for h := startHour; h <= curHour; h++ {
			pt := Hour{Hour: h}
			if a := by[h]; a != nil {
				pt.Calls, pt.Errors = a.calls, a.errors
				pt.Tokens = a.promptTok + a.compTok
				pt.PromptTok, pt.CompTok = a.promptTok, a.compTok
				pt.P50Ms, pt.P95Ms = a.percentile(50), a.percentile(95)
				pt.TopError = topKind(a.kinds)
			}
			out = append(out, pt)
		}
		return out
	}

	sum := Summary{WindowHours: 24, Total: statsOf(total), Hourly: strip(hourTotals), Providers: []ProviderStats{}}
	for id, p := range provs {
		st := statsOf(p.all)
		ps := ProviderStats{Provider: id, Status: healthOf(st), Stats: st, Hourly: strip(p.hourly), Models: []ModelStats{}}
		for m, acc := range p.models {
			ps.Models = append(ps.Models, ModelStats{Model: m, Stats: statsOf(acc.all), Served: modelRows(acc.served)})
		}
		sortModels(ps.Models)
		sum.Providers = append(sum.Providers, ps)
	}
	sort.Slice(sum.Providers, func(i, j int) bool { return sum.Providers[i].Provider < sum.Providers[j].Provider })
	sum.Recent = []Event{}
	for i := len(r.recent) - 1; i >= 0; i-- {
		sum.Recent = append(sum.Recent, r.recent[i])
	}
	return sum
}

// IdleStatus is the health reported for a configured provider with no calls in the window.
const IdleStatus = "idle"

// EmptyHourly returns a 24-point zero strip ending at the current hour.
func (r *Recorder) EmptyHourly() []Hour {
	cur := hourOf(r.nowOrReal().UnixMilli())
	out := make([]Hour, 24)
	for i := range out {
		out[i].Hour = cur - 23 + int64(i)
	}
	return out
}

func (r *Recorder) nowOrReal() time.Time {
	if r == nil {
		return time.Now()
	}
	return r.now()
}
