package backup

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/hsoni92/obelisk/internal/backup/lineage"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestPrepareCloneInstanceInheritsOrphanCredentials(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := os.WriteFile(cfg, []byte("instances: []\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	w := lineage.Witness{ReplicationFactor: 1}
	if _, err := lineage.RegisterNode(cfg, lineage.RegisterInput{
		ServiceType: "silverbullet",
		InstanceID:  "source",
		ObjectKey:   "data/silverbullet/source/a.tar",
		Size:        1,
		Trigger:     lineage.TriggerManual,
		Witness:     w,
	}); err != nil {
		t.Fatal(err)
	}
	creds := obelisk.InstanceCredentials{Username: "obelisk", Password: "inherited-secret"}
	if err := lineage.MarkOrphan(cfg, "silverbullet", "source", &creds); err != nil {
		t.Fatal(err)
	}
	spec := obelisk.Spec{}
	inst, _, err := PrepareCloneInstance(cfg, &spec, "silverbullet", "source", "", "new1", "Notes")
	if err != nil {
		t.Fatal(err)
	}
	if inst.Credentials.Password != "inherited-secret" {
		t.Fatalf("password=%q", inst.Credentials.Password)
	}
	if inst.ID != "new1" {
		t.Fatalf("id=%q", inst.ID)
	}
}