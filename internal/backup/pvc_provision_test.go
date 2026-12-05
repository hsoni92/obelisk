package backup

import "testing"

func TestDataPVCName(t *testing.T) {
	got := dataPVCName("obelisk-silverbullet-amber-gopher")
	want := "data-obelisk-silverbullet-amber-gopher-0"
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}