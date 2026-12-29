package adminapi

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestParseHumanBytes(t *testing.T) {
	cases := []struct {
		in   string
		want int64
	}{
		{"0B", 0},
		{"43.08GB", 43_080_000_000},
		{"125MB", 125_000_000},
		{"2.7G", 2_700_000_000},
		{"500.0M", 500_000_000},
		{"1KiB", 1024},
		{"1MiB", 1024 * 1024},
		{"not-a-size", 0},
	}
	for _, tc := range cases {
		if got := parseHumanBytes(tc.in); got != tc.want {
			t.Errorf("parseHumanBytes(%q) = %d, want %d", tc.in, got, tc.want)
		}
	}
}

func TestParseJournalUsage(t *testing.T) {
	out := "Archived and active journals take up 2.7G in the file system.\n"
	if got := parseJournalUsage(out); got != 2_700_000_000 {
		t.Fatalf("parseJournalUsage = %d, want 2700000000", got)
	}
	if got := parseJournalUsage("no match here"); got != 0 {
		t.Fatalf("parseJournalUsage(no match) = %d, want 0", got)
	}
}

func TestTrimErrMsgTruncatesWithoutPathStripping(t *testing.T) {
	long := "error reading /var/lib/rancher/k3s/agent/containerd: " + strings.Repeat("x", 250)
	got := trimErrMsg(long, errors.New("fallback"))
	if !strings.HasPrefix(got, "error reading /var/lib/rancher/k3s") {
		t.Fatalf("expected prefix preserved, got %q", got)
	}
	if !strings.HasSuffix(got, "…") {
		t.Fatalf("expected ellipsis suffix, got %q", got)
	}
}

func TestHandleDiskCleanupStartValidation(t *testing.T) {
	s := &Server{}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/system/disk/cleanup", bytes.NewBufferString(`{"categories":[]}`))
	rec := httptest.NewRecorder()
	s.handleDiskCleanupStart(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty categories status = %d, want 400", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/v1/system/disk/cleanup", bytes.NewBufferString(`{"categories":["protected_swapfile"]}`))
	rec = httptest.NewRecorder()
	s.handleDiskCleanupStart(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("unsupported category status = %d, want 400", rec.Code)
	}
}
