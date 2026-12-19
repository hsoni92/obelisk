package platformlogs

import (
	"context"
	"io"
	"log"
	"log/slog"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Record is one structured platform log entry.
type Record struct {
	ID        uint64         `json:"id"`
	At        time.Time      `json:"at"`
	Level     string         `json:"level"`
	Component string         `json:"component"`
	Message   string         `json:"message"`
	Attrs     map[string]any `json:"attrs,omitempty"`
}

// QueryFilter filters records returned by Buffer.Query.
type QueryFilter struct {
	Levels     []string
	Components []string
	Search     string
	Since      time.Time
	Until      time.Time
	BeforeID   uint64
	Limit      int
}

const defaultCapacity = 5000

// Buffer is a thread-safe in-memory ring buffer for platform logs with live
// subscriber fan-out.
type Buffer struct {
	mu         sync.RWMutex
	ring       []Record
	head       int
	count      int
	capacity   int
	nextID     atomic.Uint64
	subs       map[uint64]chan Record
	nextSubID  atomic.Uint64
	components map[string]struct{}
}

// NewBuffer creates a ring buffer holding up to capacity records.
func NewBuffer(capacity int) *Buffer {
	if capacity <= 0 {
		capacity = defaultCapacity
	}
	return &Buffer{
		ring:       make([]Record, capacity),
		capacity:   capacity,
		subs:       make(map[uint64]chan Record),
		components: make(map[string]struct{}),
	}
}

var defaultBuffer = NewBuffer(defaultCapacity)

// Default returns the process-wide platform log buffer.
func Default() *Buffer {
	return defaultBuffer
}

// Append stores a record and notifies live subscribers without blocking.
func (b *Buffer) Append(rec Record) Record {
	rec.ID = b.nextID.Add(1)
	if rec.At.IsZero() {
		rec.At = time.Now().UTC()
	}
	if rec.Level == "" {
		rec.Level = "INFO"
	}
	if rec.Component == "" {
		rec.Component = "controller"
	}

	b.mu.Lock()
	idx := (b.head + b.count) % b.capacity
	if b.count == b.capacity {
		b.ring[b.head] = rec
		b.head = (b.head + 1) % b.capacity
	} else {
		b.ring[idx] = rec
		b.count++
	}
	b.components[rec.Component] = struct{}{}
	subs := make([]chan Record, 0, len(b.subs))
	for _, ch := range b.subs {
		subs = append(subs, ch)
	}
	b.mu.Unlock()

	for _, ch := range subs {
		select {
		case ch <- rec:
		default:
		}
	}
	return rec
}

// Components returns all distinct component names seen so far.
func (b *Buffer) Components() []string {
	b.mu.RLock()
	defer b.mu.RUnlock()
	out := make([]string, 0, len(b.components))
	for c := range b.components {
		out = append(out, c)
	}
	return out
}

// Query returns matching records ordered newest-first.
func (b *Buffer) Query(f QueryFilter) []Record {
	records, _ := b.QueryPage(f)
	return records
}

// QueryPage returns matching records ordered newest-first and whether at least
// one older matching record exists beyond Limit.
func (b *Buffer) QueryPage(f QueryFilter) ([]Record, bool) {
	limit := f.Limit
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	levelSet := toLowerSet(f.Levels)
	compSet := toLowerSet(f.Components)
	search := strings.ToLower(strings.TrimSpace(f.Search))

	b.mu.RLock()
	defer b.mu.RUnlock()

	out := make([]Record, 0, min(limit, b.count))
	hasMore := false
	for i := b.count - 1; i >= 0; i-- {
		rec := b.ring[(b.head+i)%b.capacity]
		if f.BeforeID > 0 && rec.ID >= f.BeforeID {
			continue
		}
		if !f.Since.IsZero() && rec.At.Before(f.Since) {
			continue
		}
		if !f.Until.IsZero() && rec.At.After(f.Until) {
			continue
		}
		if len(levelSet) > 0 {
			if _, ok := levelSet[strings.ToLower(rec.Level)]; !ok {
				continue
			}
		}
		if len(compSet) > 0 {
			if _, ok := compSet[strings.ToLower(rec.Component)]; !ok {
				continue
			}
		}
		if search != "" && !matchesSearch(rec, search) {
			continue
		}
		if len(out) >= limit {
			hasMore = true
			break
		}
		out = append(out, rec)
	}
	return out, hasMore
}

// Subscribe registers a live stream channel and returns an unsubscribe func.
func (b *Buffer) Subscribe() (<-chan Record, func()) {
	id := b.nextSubID.Add(1)
	ch := make(chan Record, 64)
	b.mu.Lock()
	b.subs[id] = ch
	b.mu.Unlock()
	return ch, func() {
		b.mu.Lock()
		delete(b.subs, id)
		b.mu.Unlock()
	}
}

func toLowerSet(items []string) map[string]struct{} {
	if len(items) == 0 {
		return nil
	}
	m := make(map[string]struct{}, len(items))
	for _, it := range items {
		t := strings.ToLower(strings.TrimSpace(it))
		if t != "" {
			m[t] = struct{}{}
		}
	}
	return m
}

func matchesSearch(rec Record, q string) bool {
	if strings.Contains(strings.ToLower(rec.Message), q) {
		return true
	}
	if strings.Contains(strings.ToLower(rec.Component), q) {
		return true
	}
	for k, v := range rec.Attrs {
		if strings.Contains(strings.ToLower(k), q) {
			return true
		}
		if s, ok := v.(string); ok && strings.Contains(strings.ToLower(s), q) {
			return true
		}
	}
	return false
}

// Handler is an slog.Handler that writes to a downstream handler and appends
// structured records to a Buffer.
type Handler struct {
	downstream slog.Handler
	buf        *Buffer
	attrs      []slog.Attr
	group      string
}

// NewHandler creates a fan-out slog.Handler.
func NewHandler(downstream slog.Handler, buf *Buffer) *Handler {
	if downstream == nil {
		downstream = slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelDebug})
	}
	if buf == nil {
		buf = Default()
	}
	return &Handler{downstream: downstream, buf: buf}
}

func (h *Handler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.downstream.Enabled(ctx, level)
}

func (h *Handler) Handle(ctx context.Context, r slog.Record) error {
	attrs := make(map[string]any)
	component := "controller"
	collect := func(a slog.Attr) {
		key := a.Key
		if h.group != "" {
			key = h.group + "." + key
		}
		val := a.Value.Resolve().Any()
		if a.Key == "component" {
			if s, ok := val.(string); ok && s != "" {
				component = s
				return
			}
		}
		attrs[key] = val
	}
	for _, a := range h.attrs {
		collect(a)
	}
	r.Attrs(func(a slog.Attr) bool {
		collect(a)
		return true
	})
	if len(attrs) == 0 {
		attrs = nil
	}
	h.buf.Append(Record{
		At:        r.Time.UTC(),
		Level:     r.Level.String(),
		Component: component,
		Message:   r.Message,
		Attrs:     attrs,
	})
	return h.downstream.Handle(ctx, r)
}

func (h *Handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	combined := make([]slog.Attr, 0, len(h.attrs)+len(attrs))
	combined = append(combined, h.attrs...)
	combined = append(combined, attrs...)
	return &Handler{
		downstream: h.downstream.WithAttrs(attrs),
		buf:        h.buf,
		attrs:      combined,
		group:      h.group,
	}
}

func (h *Handler) WithGroup(name string) slog.Handler {
	g := name
	if h.group != "" && name != "" {
		g = h.group + "." + name
	}
	return &Handler{
		downstream: h.downstream.WithGroup(name),
		buf:        h.buf,
		attrs:      h.attrs,
		group:      g,
	}
}

// InstallDefault wires slog.Default() and standard log.Printf into buf while
// preserving stdout output.
func InstallDefault(buf *Buffer) {
	if buf == nil {
		buf = Default()
	}
	text := slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	h := NewHandler(text, buf)
	slog.SetDefault(slog.New(h))
	log.SetFlags(0)
	log.SetOutput(&slogWriter{logger: slog.Default()})
}

type slogWriter struct {
	logger *slog.Logger
}

func (w *slogWriter) Write(p []byte) (int, error) {
	msg := strings.TrimSpace(string(p))
	if msg != "" {
		w.logger.Info(msg, "component", "controller")
	}
	return len(p), nil
}

var _ io.Writer = (*slogWriter)(nil)
