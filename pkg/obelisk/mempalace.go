package obelisk

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// MempalaceHTTPPort is the default HTTP MCP listen port in the official image.
const MempalaceHTTPPort = 8765

func MempalaceMCPURL(base string) string {
	return strings.TrimRight(strings.TrimSpace(base), "/") + "/mcp"
}

func MempalaceHealthURL(base string) string {
	return strings.TrimRight(strings.TrimSpace(base), "/") + "/healthz"
}

// MempalaceHTTPBase returns the client-facing HTTP origin (no path) for an instance.
func MempalaceHTTPBase(spec Spec, inst ServiceInstance, vpsEdge bool) string {
	if vpsEdge {
		if u := PublicHTTPEdgeURL(inst); u != "" {
			return u
		}
	}
	if h := PublicEdgeHost(inst); h != "" && strings.TrimSpace(os.Getenv("OBELISK_DEV")) != "" {
		if u := PublicHTTPEdgeURL(inst); u != "" {
			return u
		}
	}
	_ = spec
	return fmt.Sprintf("http://%s:%d", inst.ReleaseName(), MempalaceHTTPPort)
}

// BuildMempalaceMCPServersConfig is copy-ready mcpServers JSON for Cursor, Cline, Windsurf, etc.
func BuildMempalaceMCPServersConfig(mcpURL, token string) string {
	mcpURL = strings.TrimSpace(mcpURL)
	token = strings.TrimSpace(token)
	if mcpURL == "" || token == "" {
		return ""
	}
	payload := map[string]any{
		"mcpServers": map[string]any{
			"mempalace": map[string]any{
				"url": mcpURL,
				"headers": map[string]string{
					"Authorization": "Bearer " + token,
				},
			},
		},
	}
	b, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return ""
	}
	return string(b)
}

// BuildMempalaceClaudeCodeCommand registers HTTP MCP in Claude Code.
func BuildMempalaceClaudeCodeCommand(mcpURL, token string) string {
	mcpURL = strings.TrimSpace(mcpURL)
	token = strings.TrimSpace(token)
	if mcpURL == "" || token == "" {
		return ""
	}
	hdr := "Authorization: Bearer " + token
	return fmt.Sprintf(
		"claude mcp add --transport http mempalace %q --header %q",
		mcpURL, hdr,
	)
}

// FillMempalaceConnection sets MCP endpoint fields on a connection block.
func FillMempalaceConnection(ic *InstanceConnection, inst ServiceInstance, httpBase string) {
	if ic == nil {
		return
	}
	ic.MempalaceMCPHTTP = MempalaceMCPURL(httpBase)
	ic.MempalaceHealthHTTP = MempalaceHealthURL(httpBase)
	if tok := strings.TrimSpace(inst.Credentials.AccessKey); tok != "" {
		ic.McpServersConfig = BuildMempalaceMCPServersConfig(ic.MempalaceMCPHTTP, tok)
		ic.McpClaudeCode = BuildMempalaceClaudeCodeCommand(ic.MempalaceMCPHTTP, tok)
	}
}