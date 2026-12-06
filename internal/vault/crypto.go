package vault

import (
	"crypto/rand"
	"fmt"

	"golang.org/x/crypto/chacha20poly1305"
)

func sealValue(key, plaintext []byte, aad string) (nonce, ciphertext []byte, err error) {
	aead, err := chacha20poly1305.NewX(key)
	if err != nil {
		return nil, nil, err
	}
	nonce = make([]byte, chacha20poly1305.NonceSizeX)
	if _, err := rand.Read(nonce); err != nil {
		return nil, nil, err
	}
	ciphertext = aead.Seal(nil, nonce, plaintext, []byte(aad))
	return nonce, ciphertext, nil
}

func openValue(key, nonce, ciphertext []byte, aad string) ([]byte, error) {
	aead, err := chacha20poly1305.NewX(key)
	if err != nil {
		return nil, err
	}
	if len(nonce) != chacha20poly1305.NonceSizeX {
		return nil, fmt.Errorf("invalid nonce")
	}
	return aead.Open(nil, nonce, ciphertext, []byte(aad))
}

func valueAAD(envID, name string) string {
	return fmt.Sprintf("vault-value|%s|%s", envID, name)
}