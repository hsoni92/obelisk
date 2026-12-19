package main

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestControllerStartupSmoke(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "obelisk-controller")
	build := exec.Command("go", "build", "-o", bin, ".")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build obelisk-controller: %v\n%s", err, out)
	}

	cfgPath := filepath.Join(t.TempDir(), "obelisk.yaml")
	if err := os.WriteFile(cfgPath, []byte("profile: vps\n"), 0o600); err != nil {
		t.Fatalf("write config: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, bin,
		"-config", cfgPath,
		"-helm-root", filepath.Join("..", ".."),
		"-listen", "127.0.0.1:0",
		"-gateway-listen", "127.0.0.1:0",
		"-mail-gateway-listen", "127.0.0.1:0",
		"-mcp-gateway-listen", "127.0.0.1:0",
		"-vault-listen", "127.0.0.1:0",
	)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out

	if err := cmd.Start(); err != nil {
		t.Fatalf("start obelisk-controller: %v", err)
	}

	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()

	select {
	case err := <-done:
		t.Fatalf("obelisk-controller exited unexpectedly during startup: %v\n%s", err, out.String())
	case <-time.After(1500 * time.Millisecond):
		// Still running after 1.5s: startup, config load, and all HTTP ServeMux registrations succeeded.
		_ = cmd.Process.Kill()
		<-done
	}
}
