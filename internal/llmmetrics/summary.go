package llmmetrics

import (
	"slices"
	"sort"
	"time"
)

// Stats is a summarized group of attempts. Calls and errors count attempts; Requests and
// Served count what clients saw, so a failover that succeeded is not a failed request.
type Stats struct {
	Calls      int64            `json:"calls"`
	Errors     int64            `json:"errors"`
	Retries    int64            `json:"retries"`
	Requests   int64            `json:"requests"`
	Served     int64            `json:"served"`
	ErrorRate  float64          `json:"error_rate"` // percent of provider-side failures, 0..100
	P50Ms      int64            `json:"p50_ms"`
	P95Ms      int64            `json:"p95_ms"`
	AvgMs      int64            `json:"avg_ms"`
	PromptTok  int64            `json:"prompt_tokens"`
	CompTok    int64            `json:"completion_tokens"`
	CostUSD    float64          `json:"cost_usd"`
	ErrorKinds map[string]int64 `json:"error_kinds,omitempty"`
}

// Point is one step of a time series.
type Point struct {
	T         int64  `json:"t"` // unix ms at the start of the step
	Calls     int64  `json:"calls"`
	Errors    int64  `json:"errors"`
	TopError  string `json:"top_error,omitempty"`
	PromptTok int64  `json:"prompt_tokens"`
	CompTok   int64  `json:"completion_tokens"`
	P50Ms     int64  `json:"p50_ms"`
	P95Ms     int64  `json:"p95_ms"`
}

// ModelStats is one model row.
type ModelStats struct {
	Model string `json:"model"`
	Stats
}

// Child is the breakdown of a group: its models, providers or targets.
type Child struct {
	Provider string `json:"provider,omitempty"`
	Model    string `json:"model"`
	Stats
	// Served breaks down the calls another model answered (e.g. behind a router id).
	Served []ModelStats `json:"served,omitempty"`
}

// Group is one row of a pivot, keyed by provider id, model id or route name ("" = no route).
type Group struct {
	Key    string `json:"key"`
	Status string `json:"status"` // healthy | degraded | unhealthy | idle
	Stats
	Series   []Point `json:"series"`
	Children []Child `json:"children"`
}

// Summary is one window of traffic, pivoted three ways.
type Summary struct {
	WindowHours   int     `json:"window_hours"`
	BucketMinutes int     `json:"bucket_minutes"`
	Total         Stats   `json:"total"`
	Series        []Point `json:"series"`
	Providers     []Group `json:"providers"`
	Models        []Group `json:"models"`
	Routes        []Group `json:"routes"`
	Recent        []Event `json:"recent"`
	// Capabilities seen in the window, so the caller can offer them as filters.
	Capabilities []string `json:"capabilities"`
}

// windows maps a window in hours to the number of 5-minute buckets per series point.
var windows = map[int]int64{1: 1, 6: 3, 24: 12}

func statsOf(a *agg) Stats {
	s := Stats{
		Calls: a.calls, Errors: a.errors, Retries: a.retried,
		Requests: a.calls - a.retried, Served: a.calls - a.errors,
		P50Ms: a.percentile(50), P95Ms: a.percentile(95),
		PromptTok: a.promptTok, CompTok: a.compTok, CostUSD: a.cost,
	}
	if a.calls > 0 {
		s.AvgMs = a.latSum / a.calls
		// Client mistakes (4xx) are not the provider's fault, so they don't affect health.
		s.ErrorRate = percent(a.errors-a.kinds[KindClient], a.calls)
	}
	if len(a.kinds) > 0 {
		s.ErrorKinds = map[string]int64{}
		for k, v := range a.kinds {
			s.ErrorKinds[k] = v
		}
	}
	return s
}

func percent(part, whole int64) float64 {
	return float64(int64(float64(part)/float64(whole)*1000+0.5)) / 10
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

func healthOf(calls int64, errorRate float64, p95 int64) string {
	switch {
	case calls == 0:
		return IdleStatus
	case errorRate >= 5:
		return "unhealthy"
	case errorRate >= 1 || p95 >= 15_000:
		return "degraded"
	default:
		return "healthy"
	}
}

// requestErrorRate is the percent of requests the gateway itself could not serve.
func requestErrorRate(a *agg) float64 {
	requests := a.calls - a.retried
	if requests <= 0 {
		return 0
	}
	failed := (a.errors - a.retried) - (a.kinds[KindClient] - a.retriedClient)
	return percent(failed, requests)
}

type childKey struct{ provider, model string }

type childAcc struct {
	all    *agg
	served map[string]*agg
}

type groupAcc struct {
	all      *agg
	steps    map[int64]*agg
	children map[childKey]*childAcc
}

type pivot map[string]*groupAcc

func into[K comparable](m map[K]*agg, key K, a *agg) {
	if m[key] == nil {
		m[key] = newAgg()
	}
	m[key].merge(a)
}

func (p pivot) add(key string, child childKey, step int64, servedBy string, a *agg) {
	g := p[key]
	if g == nil {
		g = &groupAcc{all: newAgg(), steps: map[int64]*agg{}, children: map[childKey]*childAcc{}}
		p[key] = g
	}
	g.all.merge(a)
	into(g.steps, step, a)
	c := g.children[child]
	if c == nil {
		c = &childAcc{all: newAgg(), served: map[string]*agg{}}
		g.children[child] = c
	}
	c.all.merge(a)
	if servedBy != "" {
		into(c.served, servedBy, a)
	}
}

// groups turns a pivot into rows, busiest first. Routes are judged by what clients saw,
// providers and models by every attempt.
func (p pivot) groups(series func(map[int64]*agg) []Point, byRequest bool) []Group {
	out := make([]Group, 0, len(p))
	for key, g := range p {
		st := statsOf(g.all)
		rate := st.ErrorRate
		if byRequest {
			rate = requestErrorRate(g.all)
		}
		row := Group{Key: key, Status: healthOf(st.Calls, rate, st.P95Ms), Stats: st, Series: series(g.steps), Children: []Child{}}
		for k, c := range g.children {
			child := Child{Provider: k.provider, Model: k.model, Stats: statsOf(c.all)}
			for m, a := range c.served {
				child.Served = append(child.Served, ModelStats{Model: m, Stats: statsOf(a)})
			}
			sort.Slice(child.Served, func(i, j int) bool {
				if child.Served[i].Calls != child.Served[j].Calls {
					return child.Served[i].Calls > child.Served[j].Calls
				}
				return child.Served[i].Model < child.Served[j].Model
			})
			row.Children = append(row.Children, child)
		}
		sort.Slice(row.Children, func(i, j int) bool {
			a, b := row.Children[i], row.Children[j]
			if a.Calls != b.Calls {
				return a.Calls > b.Calls
			}
			return a.Provider+"\x00"+a.Model < b.Provider+"\x00"+b.Model
		})
		out = append(out, row)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Calls != out[j].Calls {
			return out[i].Calls > out[j].Calls
		}
		return out[i].Key < out[j].Key
	})
	return out
}

// Summarize builds the view of the last hours (1, 6 or 24; anything else means 24), of one
// capability if one is given.
func (r *Recorder) Summarize(hours int, capability ...string) Summary {
	only := ""
	if len(capability) > 0 {
		only = capability[0]
	}
	stepSlots, ok := windows[hours]
	if !ok {
		hours, stepSlots = 24, windows[24]
	}
	stepMs := stepSlots * bucketSize.Milliseconds()
	sum := Summary{
		WindowHours: hours, BucketMinutes: int(stepSlots * int64(bucketSize/time.Minute)),
		Series: []Point{}, Providers: []Group{}, Models: []Group{}, Routes: []Group{}, Recent: []Event{},
		Capabilities: []string{},
	}
	if r == nil {
		return sum
	}
	nowMs := r.now().UnixMilli()
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(nowMs)

	points := int64(hours) * time.Hour.Milliseconds() / stepMs
	last := nowMs / stepMs
	first := last - points + 1
	series := func(by map[int64]*agg) []Point {
		out := make([]Point, 0, points)
		for s := first; s <= last; s++ {
			pt := Point{T: s * stepMs}
			if a := by[s]; a != nil {
				pt.Calls, pt.Errors = a.calls, a.errors
				pt.PromptTok, pt.CompTok = a.promptTok, a.compTok
				pt.P50Ms, pt.P95Ms = a.percentile(50), a.percentile(95)
				pt.TopError = topKind(a.kinds)
			}
			out = append(out, pt)
		}
		return out
	}

	total := newAgg()
	totalSteps := map[int64]*agg{}
	providers, models, routes := pivot{}, pivot{}, pivot{}
	for k, a := range r.buckets {
		step := k.slot / stepSlots
		if step < first || step > last {
			continue
		}
		if !slices.Contains(sum.Capabilities, k.capability) {
			sum.Capabilities = append(sum.Capabilities, k.capability)
		}
		if only != "" && k.capability != only {
			continue
		}
		total.merge(a)
		into(totalSteps, step, a)
		model, servedBy := k.model, ""
		if k.requested != "" {
			model, servedBy = k.requested, k.model
		}
		if model == "" {
			model = "(none)"
		}
		providers.add(k.provider, childKey{model: model}, step, servedBy, a)
		models.add(model, childKey{provider: k.provider, model: model}, step, servedBy, a)
		routes.add(k.route, childKey{provider: k.provider, model: model}, step, servedBy, a)
	}

	slices.Sort(sum.Capabilities)
	sum.Total = statsOf(total)
	sum.Series = series(totalSteps)
	sum.Providers = providers.groups(series, false)
	sum.Models = models.groups(series, false)
	sum.Routes = routes.groups(series, true)
	since := first * stepMs
	for i := len(r.recent) - 1; i >= 0; i-- {
		if e := r.recent[i]; e.TS >= since && (only == "" || e.Capability == only || (e.Capability == "" && only == "chat")) {
			sum.Recent = append(sum.Recent, e)
		}
	}
	return sum
}

// IdleStatus is the health reported for something with no calls in the window.
const IdleStatus = "idle"

// EmptySeries returns the zero series of a window.
func (r *Recorder) EmptySeries(hours int) []Point {
	stepSlots, ok := windows[hours]
	if !ok {
		hours, stepSlots = 24, windows[24]
	}
	stepMs := stepSlots * bucketSize.Milliseconds()
	now := time.Now()
	if r != nil {
		now = r.now()
	}
	points := int64(hours) * time.Hour.Milliseconds() / stepMs
	first := now.UnixMilli()/stepMs - points + 1
	out := make([]Point, points)
	for i := range out {
		out[i].T = (first + int64(i)) * stepMs
	}
	return out
}
