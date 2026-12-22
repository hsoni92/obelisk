package mcpgateway

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/gatewaykeys"
)

const (
	credentialsFile = "mcp.credentials.json"
	sendLogFile     = "mcp.sendlog.json"
	// TokenPrefix marks MCP tokens so they are easy to spot in leak scanners.
	TokenPrefix = "obk_mcp_"
)

// Token is a legacy single-token record (migrated into access_keys).
type Token struct {
	ID        string `json:"id"`
	Value     string `json:"value"`
	CreatedAt string `json:"created_at,omitempty"`
}

// CredentialsFile is mcp.credentials.json.
type CredentialsFile struct {
	Tokens     []Token                 `json:"tokens,omitempty"`
	AccessKeys []gatewaykeys.AccessKey `json:"access_keys,omitempty"`
}

func credentialsPath(configPath string) string {
	return filepath.Join(config.CredentialsDir(configPath), credentialsFile)
}

func migrateTokens(c *CredentialsFile) {
	if len(c.AccessKeys) > 0 {
		return
	}
	for _, t := range c.Tokens {
		val := t.Value
		if val == "" {
			continue
		}
		name := t.ID
		if name == "" || name == "default" {
			name = "Default"
		}
		created := t.CreatedAt
		if created == "" {
			created = time.Now().UTC().Format(time.RFC3339)
		}
		id := t.ID
		if strings.TrimSpace(id) == "" {
			id = gatewaykeys.NewID("mcp-key")
		}
		c.AccessKeys = append(c.AccessKeys, gatewaykeys.AccessKey{
			ID:        id,
			Name:      name,
			Value:     val,
			Enabled:   true,
			CreatedAt: created,
		})
	}
	gatewaykeys.Normalize(&c.AccessKeys, "")
}

// LoadCredentials reads the sidecar; ok is true when at least one key exists.
func LoadCredentials(configPath string) (CredentialsFile, bool, error) {
	data, err := os.ReadFile(credentialsPath(configPath))
	if err != nil {
		if os.IsNotExist(err) {
			return CredentialsFile{}, false, nil
		}
		return CredentialsFile{}, false, err
	}
	var c CredentialsFile
	if err := json.Unmarshal(data, &c); err != nil {
		return CredentialsFile{}, false, fmt.Errorf("parse mcp credentials: %w", err)
	}
	migrateTokens(&c)
	return c, gatewaykeys.AnyConfigured(c.AccessKeys), nil
}

// SaveCredentials writes the sidecar atomically with mode 0600.
func SaveCredentials(configPath string, c CredentialsFile) error {
	dir := config.CredentialsDir(configPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	c.Tokens = nil
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	p := credentialsPath(configPath)
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

// TokenConfigured reports whether an active access key exists on disk.
func TokenConfigured(configPath string) bool {
	_, ok, err := LoadCredentials(configPath)
	return err == nil && ok
}

// NewToken returns a fresh random token string.
func NewToken() (string, error) {
	return gatewaykeys.NewToken(TokenPrefix)
}

// RotateToken creates a new named key without disabling existing keys (legacy API name).
func RotateToken(configPath string) (string, error) {
	defer LockCredentials()()
	c, _, err := LoadCredentials(configPath)
	if err != nil {
		return "", err
	}
	tok, _, err := gatewaykeys.CreateKey(&c.AccessKeys, "mcp-key", TokenPrefix, "Rotated", "never")
	if err != nil {
		return "", err
	}
	if err := SaveCredentials(configPath, c); err != nil {
		return "", err
	}
	return tok, nil
}

// credentialsMu serializes read-modify-write cycles on the credentials file between the admin
// handlers and the gateway's usage flush.
var credentialsMu sync.Mutex

// LockCredentials holds the credentials file for one edit; call the returned function to release.
func LockCredentials() (unlock func()) {
	credentialsMu.Lock()
	return credentialsMu.Unlock
}

// RecordAccessKeyUsage persists request stats for key ids.
func RecordAccessKeyUsage(configPath string, counts map[string]int64) error {
	if len(counts) == 0 {
		return nil
	}
	defer LockCredentials()()
	c, _, err := LoadCredentials(configPath)
	if err != nil {
		return err
	}
	gatewaykeys.TouchCounts(&c.AccessKeys, counts)
	return SaveCredentials(configPath, c)
}
