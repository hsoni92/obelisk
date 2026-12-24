package obelisk

import (
	"encoding/json"
	"fmt"
	"strings"
)

// LightpandaCDPPort is the default Chrome DevTools Protocol listen port.
const LightpandaCDPPort = 9222

// LightpandaMCPPort is the default HTTP MCP listen port for Lightpanda.
const LightpandaMCPPort = 9223

// LightpandaMCPURL returns the HTTP MCP endpoint URL for a given base origin.
func LightpandaMCPURL(base string) string {
	return strings.TrimRight(strings.TrimSpace(base), "/") + "/mcp"
}

// BuildLightpandaMCPServersConfig is copy-ready mcpServers JSON for Cursor, Cline, Windsurf, etc.
func BuildLightpandaMCPServersConfig(mcpURL, token string) string {
	mcpURL = strings.TrimSpace(mcpURL)
	token = strings.TrimSpace(token)
	if mcpURL == "" {
		return ""
	}
	server := map[string]any{
		"url": mcpURL,
	}
	if token != "" {
		server["headers"] = map[string]string{
			"Authorization": "Bearer " + token,
		}
	}
	payload := map[string]any{
		"mcpServers": map[string]any{
			"lightpanda": server,
		},
	}
	b, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return ""
	}
	return string(b)
}

// BuildLightpandaClaudeCodeCommand registers HTTP MCP in Claude Code.
func BuildLightpandaClaudeCodeCommand(mcpURL, token string) string {
	mcpURL = strings.TrimSpace(mcpURL)
	token = strings.TrimSpace(token)
	if mcpURL == "" {
		return ""
	}
	if token != "" {
		hdr := "Authorization: Bearer " + token
		return fmt.Sprintf(
			"claude mcp add --transport http lightpanda %q --header %q",
			mcpURL, hdr,
		)
	}
	return fmt.Sprintf("claude mcp add --transport http lightpanda %q", mcpURL)
}

// FillLightpandaConnection sets CDP, MCP endpoint, and copy-ready MCP config fields on a connection block.
func FillLightpandaConnection(ic *InstanceConnection, inst ServiceInstance, cdpBase, mcpBase string) {
	if ic == nil {
		return
	}
	cdpBase = strings.TrimRight(strings.TrimSpace(cdpBase), "/")
	if cdpBase != "" {
		ic.LightpandaHTTP = cdpBase
		ws := strings.Replace(cdpBase, "http://", "ws://", 1)
		ws = strings.Replace(ws, "https://", "wss://", 1)
		ic.LightpandaWS = ws
	}
	if mcpBase != "" {
		ic.LightpandaMCPHTTP = LightpandaMCPURL(mcpBase)
		tok := strings.TrimSpace(inst.Credentials.AccessKey)
		ic.McpServersConfig = BuildLightpandaMCPServersConfig(ic.LightpandaMCPHTTP, tok)
		ic.McpClaudeCode = BuildLightpandaClaudeCodeCommand(ic.LightpandaMCPHTTP, tok)
	}
}
