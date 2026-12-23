package obelisk

import (
	"slices"
	"testing"
)

func TestProviderLabelRules(t *testing.T) {
	for label, ok := range map[string]bool{"DL-New": true, "a": true, "DL New": false, "-x": false, "x.": false, "a@b": false} {
		if err := ValidateProviderLabel(label); (err == nil) != ok {
			t.Errorf("%q: err = %v", label, err)
		}
	}
	// "renamed" kept the alias of its old label.
	accounts := []OpenRouterAccount{{ID: "1", Label: "renamed", Alias: "old"}, {ID: "2", Label: "My Team", Alias: "x"}}
	for label, taken := range map[string]bool{"Renamed": true, "OLD": true, "my-team": true, "fresh": false} {
		if got := ProviderLabelTaken(accounts, label, ""); got != taken {
			t.Errorf("%q: taken = %v", label, got)
		}
	}
	if ProviderLabelTaken(accounts, "old", "1") {
		t.Error("an account can take its own alias back")
	}
}

func TestProviderAliasesAreStableAndUnique(t *testing.T) {
	spec := Spec{OpenRouterGateway: OpenRouterGateway{Accounts: []OpenRouterAccount{
		{ID: "1", Label: "DL New"},
		{ID: "2", Label: "dl-new"},
		{ID: "3", Label: "Renamed since", Alias: "dl-new"},
		{ID: "4", Label: "日本"},
	}}}
	aliases := func() (out []string) {
		NormalizeOpenRouter(&spec)
		for _, a := range spec.OpenRouterGateway.Accounts {
			out = append(out, a.Alias)
		}
		return out
	}
	want := []string{"dl-new-2", "dl-new-3", "dl-new", "provider"}
	if got := aliases(); !slices.Equal(got, want) {
		t.Fatalf("aliases = %v, want %v", got, want)
	}
	spec.OpenRouterGateway.Accounts[0].Label = "other"
	if got := aliases(); !slices.Equal(got, want) {
		t.Fatalf("after rename = %v, want %v", got, want)
	}
}
