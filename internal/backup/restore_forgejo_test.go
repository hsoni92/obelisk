package backup

import (
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestForgejoRestoreHelperName(t *testing.T) {
	inst := obelisk.ServiceInstance{Type: "forgejo", ID: "calm-macaw"}
	name := forgejoRestoreHelperName(inst)
	if !stringsHasPrefix(name, "obelisk-forgejo-restore-") {
		t.Fatal(name)
	}
}

func stringsHasPrefix(s, p string) bool {
	return len(s) >= len(p) && s[:len(p)] == p
}