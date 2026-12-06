package gatewaykeys

import (
	"testing"
	"time"
)

func TestParseExpiresIn(t *testing.T) {
	d, err := ParseExpiresIn("30d")
	if err != nil || d != 30*24*time.Hour {
		t.Fatalf("30d: %v %v", d, err)
	}
	d, err = ParseExpiresIn("never")
	if err != nil || d != 0 {
		t.Fatalf("never: %v %v", d, err)
	}
	if _, err := ParseExpiresIn("bad"); err == nil {
		t.Fatal("expected error")
	}
}

func TestNormalizeAndMatch(t *testing.T) {
	var keys []AccessKey
	Normalize(&keys, "obk_legacytokenvaluexxxxxxxx")
	if len(keys) != 1 || keys[0].Value != "obk_legacytokenvaluexxxxxxxx" {
		t.Fatalf("normalize: %+v", keys)
	}
	id, ok := MatchBearer("obk_legacytokenvaluexxxxxxxx", keys)
	if !ok || id != "legacy-default" {
		t.Fatalf("match: %q %v", id, ok)
	}
}

func TestTouch(t *testing.T) {
	keys := []AccessKey{{ID: "a", Enabled: true, Value: "x"}}
	if !Touch(&keys, "a", 1) {
		t.Fatal("touch")
	}
	if keys[0].RequestCount != 1 || keys[0].LastUsedAt == "" {
		t.Fatalf("stats: %+v", keys[0])
	}
}