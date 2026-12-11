package gatewaykeys

import (
	"reflect"
	"strings"
	"testing"
)

func TestNormalizeModelIDs(t *testing.T) {
	got, err := NormalizeModelIDs([]string{"  openai/gpt-4o ", "", "anthropic/claude-3.5-sonnet", "openai/gpt-4o"})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"anthropic/claude-3.5-sonnet", "openai/gpt-4o"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
	empty, err := NormalizeModelIDs(nil)
	if err != nil || len(empty) != 0 {
		t.Fatalf("nil input should normalize to empty (all models), got %v err=%v", empty, err)
	}
}

func TestNormalizeModelIDsRejectsBadIDs(t *testing.T) {
	if _, err := NormalizeModelIDs([]string{"openai/gpt 4o"}); err == nil {
		t.Fatal("expected whitespace inside id to be rejected")
	}
	if _, err := NormalizeModelIDs([]string{strings.Repeat("a", maxModelIDLen+1)}); err == nil {
		t.Fatal("expected overlong id to be rejected")
	}
	many := make([]string, maxAllowedModels+1)
	for i := range many {
		many[i] = "m/" + strings.Repeat("x", i%7) + string(rune('a'+i%26)) + strings.Repeat("y", i/26)
	}
	if _, err := NormalizeModelIDs(many); err == nil {
		t.Fatal("expected too many models to be rejected")
	}
}

func TestModelAllowedExactMatch(t *testing.T) {
	if !ModelAllowed(nil, "any/model") {
		t.Fatal("empty allowlist must allow every model")
	}
	allowed := []string{"openai/gpt-4o"}
	if !ModelAllowed(allowed, "openai/gpt-4o") {
		t.Fatal("exact id should be allowed")
	}
	for _, m := range []string{"openai/gpt-4o:online", "openai/gpt-4", "OpenAI/GPT-4o", ""} {
		if ModelAllowed(allowed, m) {
			t.Fatalf("%q must not match allowlist by prefix/variant/case", m)
		}
	}
}

func TestViewsExposeAllowedModels(t *testing.T) {
	keys := []AccessKey{{ID: "k1", Name: "a", Value: "obk_abcdWXYZ", Enabled: true, AllowedModels: []string{"x/y"}}}
	v := Views(keys)
	if len(v) != 1 || !reflect.DeepEqual(v[0].AllowedModels, []string{"x/y"}) {
		t.Fatalf("view did not carry allowlist: %+v", v)
	}
}

func TestFindBearerReturnsKey(t *testing.T) {
	keys := []AccessKey{{ID: "k1", Value: "obk_one", Enabled: true, AllowedModels: []string{"a/b"}}}
	k, ok := FindBearer("obk_one", keys)
	if !ok || k.ID != "k1" || len(k.AllowedModels) != 1 {
		t.Fatalf("FindBearer = %+v, %v", k, ok)
	}
	if _, ok := FindBearer("obk_two", keys); ok {
		t.Fatal("unknown bearer must not match")
	}
}
