package obelisk

import (
	"strings"
	"testing"
)

func TestBuildMempalaceMCPServersConfig(t *testing.T) {
	got := BuildMempalaceMCPServersConfig("http://example.test/mcp", "secret-token")
	if got == "" {
		t.Fatal("expected non-empty config")
	}
	for _, want := range []string{"mempalace", "http://example.test/mcp", "Bearer secret-token"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
	cmd := BuildMempalaceClaudeCodeCommand("http://example.test/mcp", "secret-token")
	if !strings.Contains(cmd, "claude mcp add") || !strings.Contains(cmd, "http://example.test/mcp") {
		t.Fatalf("unexpected claude command: %s", cmd)
	}
}