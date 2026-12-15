package peer

import (
	"testing"
)

func TestResolveTailnetHostPrefersEnv(t *testing.T) {
	t.Setenv("OBELISK_TAILNET_HOST", "100.76.4.29")
	if got := ResolveTailnetHost(); got != "100.76.4.29" {
		t.Fatalf("got %q", got)
	}
}