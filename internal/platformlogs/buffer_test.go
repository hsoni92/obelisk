package platformlogs

import (
	"io"
	"log/slog"
	"testing"
	"time"
)

func TestBufferQueryAndRingWrap(t *testing.T) {
	b := NewBuffer(3)
	t0 := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	b.Append(Record{At: t0, Level: "INFO", Component: "controller", Message: "boot"})
	b.Append(Record{At: t0.Add(time.Second), Level: "WARN", Component: "gateway", Message: "slow"})
	b.Append(Record{At: t0.Add(2 * time.Second), Level: "ERROR", Component: "deployments", Message: "helm failed"})
	b.Append(Record{At: t0.Add(3 * time.Second), Level: "INFO", Component: "adminapi", Message: "ready"})

	all := b.Query(QueryFilter{Limit: 10})
	if len(all) != 3 {
		t.Fatalf("expected 3 records after wrap, got %d", len(all))
	}
	if all[0].Message != "ready" || all[2].Message != "slow" {
		t.Fatalf("unexpected order: %+v", all)
	}

	errs := b.Query(QueryFilter{Levels: []string{"ERROR"}})
	if len(errs) != 1 || errs[0].Component != "deployments" {
		t.Fatalf("unexpected error filter result: %+v", errs)
	}
}

func TestHandlerCapturesAttrsAndComponent(t *testing.T) {
	b := NewBuffer(10)
	h := NewHandler(slog.NewTextHandler(io.Discard, nil), b)
	logger := slog.New(h).With("component", "vault")
	logger.Warn("secret missing", "key", "OPENROUTER_API_KEY")

	recs := b.Query(QueryFilter{Limit: 5})
	if len(recs) != 1 {
		t.Fatalf("expected 1 record, got %d", len(recs))
	}
	if recs[0].Component != "vault" || recs[0].Level != "WARN" {
		t.Fatalf("unexpected record: %+v", recs[0])
	}
	if recs[0].Attrs["key"] != "OPENROUTER_API_KEY" {
		t.Fatalf("expected attr key, got %+v", recs[0].Attrs)
	}
}

func TestBufferQueryPageBeforeID(t *testing.T) {
	b := NewBuffer(10)
	t0 := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		b.Append(Record{At: t0.Add(time.Duration(i) * time.Second), Level: "INFO", Component: "controller", Message: "msg"})
	}

	page1, more1 := b.QueryPage(QueryFilter{Limit: 2})
	if len(page1) != 2 || !more1 {
		t.Fatalf("page1: got len=%d more=%v, want len=2 more=true", len(page1), more1)
	}
	if page1[0].ID != 5 || page1[1].ID != 4 {
		t.Fatalf("unexpected page1 IDs: %d, %d", page1[0].ID, page1[1].ID)
	}

	page2, more2 := b.QueryPage(QueryFilter{Limit: 2, BeforeID: page1[1].ID})
	if len(page2) != 2 || !more2 {
		t.Fatalf("page2: got len=%d more=%v, want len=2 more=true", len(page2), more2)
	}
	if page2[0].ID != 3 || page2[1].ID != 2 {
		t.Fatalf("unexpected page2 IDs: %d, %d", page2[0].ID, page2[1].ID)
	}

	page3, more3 := b.QueryPage(QueryFilter{Limit: 2, BeforeID: page2[1].ID})
	if len(page3) != 1 || more3 {
		t.Fatalf("page3: got len=%d more=%v, want len=1 more=false", len(page3), more3)
	}
	if page3[0].ID != 1 {
		t.Fatalf("unexpected page3 ID: %d", page3[0].ID)
	}
}
