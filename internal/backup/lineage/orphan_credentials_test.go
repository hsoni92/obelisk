package lineage

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestMarkOrphanStashesCredentials(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := os.WriteFile(cfg, []byte("instances: []\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	w := Witness{ReplicationFactor: 1}
	_, err := RegisterNode(cfg, RegisterInput{
		ServiceType: "silverbullet",
		InstanceID:  "notes",
		ObjectKey:   "data/silverbullet/notes/a.tar",
		Size:        1,
		Trigger:     TriggerManual,
		Witness:     w,
	})
	if err != nil {
		t.Fatal(err)
	}
	creds := obelisk.InstanceCredentials{Username: "obelisk", Password: "secret-from-original"}
	if err := MarkOrphan(cfg, "silverbullet", "notes", &creds); err != nil {
		t.Fatal(err)
	}
	idx, err := Load(cfg)
	if err != nil {
		t.Fatal(err)
	}
	f := idx.Forests[InstanceKey("silverbullet", "notes")]
	if !f.Orphan || f.OrphanCredentials == nil {
		t.Fatal("expected orphan forest with credentials")
	}
	if f.OrphanCredentials.Password != "secret-from-original" {
		t.Fatalf("password=%q", f.OrphanCredentials.Password)
	}
}

func TestCredentialsForCloneFromOrphanForest(t *testing.T) {
	spec := obelisk.Spec{}
	idx := Index{Forests: map[string]Forest{
		InstanceKey("silverbullet", "old"): {
			Orphan: true,
			OrphanCredentials: &obelisk.InstanceCredentials{
				Username: "obelisk",
				Password: "stashed-pass",
			},
		},
	}}
	got, ok := CredentialsForClone(idx, spec, "silverbullet", "old")
	if !ok || got.Password != "stashed-pass" {
		t.Fatalf("got=%+v ok=%v", got, ok)
	}
}