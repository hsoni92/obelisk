package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/security"
)

func cmdSecurity(args []string) {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "usage: obelisk security <status|enable|scan> [flags]")
		os.Exit(1)
	}
	switch args[0] {
	case "status":
		fs := flag.NewFlagSet("security status", flag.ExitOnError)
		asJSON := fs.Bool("json", false, "output JSON")
		_ = fs.Parse(args[1:])
		profile, role := "vps", "standalone"
		if cfg, err := config.Load(config.ResolvePath()); err == nil {
			if cfg.Deployment.Profile != "" {
				profile = cfg.Deployment.Profile
			}
			if cfg.Deployment.Role != "" {
				role = cfg.Deployment.Role
			}
		}
		ov, err := security.NewStore().Overview(profile, role)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if *asJSON {
			enc := json.NewEncoder(os.Stdout)
			enc.SetIndent("", "  ")
			_ = enc.Encode(ov)
			return
		}
		fmt.Printf("Security posture: %s (enabled=%v, helper=%v)\n", ov.Status, ov.Enabled, ov.HelperConnected)
		fmt.Printf("  CrowdSec : installed=%v bouncer=%v activeBans=%d\n", ov.CrowdSec.Installed, ov.CrowdSec.BouncerActive, ov.CrowdSec.ActiveBans)
		fmt.Printf("  AIDE     : installed=%v changes=%d\n", ov.AIDE.Installed, ov.AIDE.Changes)
		fmt.Printf("  Lynis    : installed=%v score=%d warnings=%d\n", ov.Lynis.Installed, ov.Lynis.Score, ov.Lynis.Warnings)
		fmt.Printf("  Trivy    : installed=%v critical=%d high=%d medium=%d low=%d\n", ov.Trivy.Installed, ov.Trivy.Critical, ov.Trivy.High, ov.Trivy.Medium, ov.Trivy.Low)
		fmt.Printf("  Firewall : installed=%v enabled=%v unexpectedPorts=%d\n", ov.Firewall.Installed, ov.Firewall.Enabled, ov.Firewall.UnexpectedPorts)
		fmt.Printf("  Updates  : installed=%v pending=%d rebootRequired=%v\n", ov.Updates.Installed, ov.Updates.Pending, ov.Updates.RebootRequired)

	case "enable":
		fmt.Println("Running host security bootstrap (scripts/security-bootstrap.sh)...")
		cmd := exec.Command("bash", "scripts/security-bootstrap.sh")
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		cmd.Stdin = os.Stdin
		if err := cmd.Run(); err != nil {
			fmt.Fprintf(os.Stderr, "bootstrap failed: %v\n", err)
			os.Exit(1)
		}

	case "scan":
		if len(args) < 2 {
			fmt.Fprintln(os.Stderr, "usage: obelisk security scan <aide|lynis|trivy>")
			os.Exit(1)
		}
		tool := strings.ToLower(strings.TrimSpace(args[1]))
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		resp, err := security.NewStore().CallHelper(ctx, security.HelperRequest{
			Action: "trigger_scan",
			Target: tool,
			Actor:  "cli",
		})
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(resp.Message)

	default:
		fmt.Fprintf(os.Stderr, "unknown security subcommand %q (expected status, enable, or scan)\n", args[0])
		os.Exit(1)
	}
}
