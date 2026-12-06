package blueprint

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
)

// SealVaultSnap encrypts a vault SQLite snapshot for vault.snap.enc.
func SealVaultSnap(key []byte, manifest *Manifest, snapPlain []byte, vaultRevision int) (nonce, ciphertext []byte, err error) {
	if len(snapPlain) == 0 {
		return nil, nil, nil
	}
	manifest.VaultRevision = vaultRevision
	manifest.VaultSnapSHA256 = snapSHA256(snapPlain)
	nonce, ciphertext, err = Encrypt(key, snapPlain, vaultAAD(*manifest))
	return nonce, ciphertext, err
}

func snapSHA256(plain []byte) string {
	if len(plain) == 0 {
		return ""
	}
	sum := sha256.Sum256(plain)
	return hex.EncodeToString(sum[:])
}

func vaultAAD(m Manifest) []byte {
	return []byte(fmt.Sprintf("vault|%d|%s|%d|%s", m.BlueprintSchemaVersion, m.MachineID, m.Generation, m.VaultSnapSHA256))
}

// OpenVaultSnap decrypts vault.snap.enc from a bundle file map.
func OpenVaultSnap(files map[string][]byte, key []byte, manifest Manifest) ([]byte, error) {
	ct := files[FileVaultSnap]
	if len(ct) == 0 {
		return nil, nil
	}
	if manifest.VaultNonce == "" {
		return nil, fmt.Errorf("vault manifest nonce missing")
	}
	nonce, err := base64.StdEncoding.DecodeString(manifest.VaultNonce)
	if err != nil {
		return nil, ErrTamper
	}
	plain, err := Decrypt(key, nonce, ct, vaultAAD(manifest))
	if err != nil {
		if manifest.KeyID != "" && KeyID(key) == manifest.KeyID {
			return nil, ErrBundleCorrupt
		}
		return nil, ErrWrongPassphrase
	}
	if manifest.VaultSnapSHA256 != "" && snapSHA256(plain) != manifest.VaultSnapSHA256 {
		return nil, ErrBundleCorrupt
	}
	return plain, nil
}