package blueprint

import (
	"bytes"
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestPackUnpackVaultSnap(t *testing.T) {
	kdf, err := DefaultKDFParams()
	if err != nil {
		t.Fatal(err)
	}
	key, err := DeriveKey("hunter2-hunter2-hunter2", kdf)
	if err != nil {
		t.Fatal(err)
	}
	spec := obelisk.Spec{Machine: obelisk.Machine{ID: "obelisk-vault001"}}
	snap := []byte("fake-sqlite-bytes-for-test")
	bundle, err := Pack(spec, Secrets{}, snap, 3, key, kdf, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(bundle.Files[FileVaultSnap]) == 0 {
		t.Fatal("expected vault.snap.enc")
	}
	got, err := Unpack(bundle.Files, key)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got.VaultSnapPlain, snap) {
		t.Fatalf("vault snap = %q", got.VaultSnapPlain)
	}
	if got.Manifest.VaultRevision != 3 {
		t.Fatalf("vault_revision = %d", got.Manifest.VaultRevision)
	}
}