package adminapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/platformlogs"
)

func (s *Server) handlePlatformLogs(w http.ResponseWriter, r *http.Request) {
	f := parsePlatformLogFilter(r)
	buf := platformlogs.Default()
	records, hasMore := buf.QueryPage(f)
	components := buf.Components()
	sort.Strings(components)
	resp := map[string]any{
		"records":    records,
		"components": components,
		"has_more":   hasMore,
	}
	if hasMore && len(records) > 0 {
		resp["next_before_id"] = records[len(records)-1].ID
	}
	writeJSON(w, resp)
}

func (s *Server) handlePlatformLogsStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	f := parsePlatformLogFilter(r)
	levelSet := toLowerSet(f.Levels)
	compSet := toLowerSet(f.Components)
	search := strings.ToLower(strings.TrimSpace(f.Search))

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, unsub := platformlogs.Default().Subscribe()
	defer unsub()

	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepalive.C:
			_, _ = fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case rec := <-ch:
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
			if search != "" && !strings.Contains(strings.ToLower(rec.Message), search) &&
				!strings.Contains(strings.ToLower(rec.Component), search) {
				continue
			}
			payload, err := json.Marshal(rec)
			if err != nil {
				continue
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\n", payload)
			flusher.Flush()
		}
	}
}

func parsePlatformLogFilter(r *http.Request) platformlogs.QueryFilter {
	q := r.URL.Query()
	var f platformlogs.QueryFilter
	if raw := strings.TrimSpace(q.Get("level")); raw != "" {
		f.Levels = strings.Split(raw, ",")
	}
	if raw := strings.TrimSpace(q.Get("component")); raw != "" {
		f.Components = strings.Split(raw, ",")
	}
	f.Search = q.Get("q")
	if raw := strings.TrimSpace(q.Get("since")); raw != "" {
		if d, err := time.ParseDuration(raw); err == nil {
			f.Since = time.Now().UTC().Add(-d)
		} else if t, err := time.Parse(time.RFC3339, raw); err == nil {
			f.Since = t
		}
	}
	if raw := strings.TrimSpace(q.Get("until")); raw != "" {
		if t, err := time.Parse(time.RFC3339, raw); err == nil {
			f.Until = t
		}
	}
	if raw := strings.TrimSpace(q.Get("before_id")); raw != "" {
		if id, err := strconv.ParseUint(raw, 10, 64); err == nil {
			f.BeforeID = id
		}
	}
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			f.Limit = n
		}
	}
	return f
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
