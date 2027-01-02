package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"text/tabwriter"

	"github.com/hsoni92/obelisk/internal/config"
)

func cmdCI(args []string) {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "usage: obelisk ci <runners|enable|disable> ...")
		os.Exit(1)
	}
	switch args[0] {
	case "runners":
		cmdCIRunners(args[1:])
	case "enable":
		cmdCIFeature(args[1:], true)
	case "disable":
		cmdCIFeature(args[1:], false)
	default:
		fmt.Fprintf(os.Stderr, "unknown ci subcommand %q\n", args[0])
		os.Exit(1)
	}
}

func cmdCIFeature(args []string, enabled bool) {
	fs := flag.NewFlagSet("ci", flag.ExitOnError)
	cfgPath := fs.String("config", config.ResolvePath(), "config path")
	_ = fs.Parse(args)
	spec, err := config.Load(*cfgPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	spec.Workflows.CIRunners.Enabled = enabled
	if err := config.Save(*cfgPath, spec); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("ci_runners.enabled=%v\n", enabled)
}

func cmdCIRunners(args []string) {
	fs := flag.NewFlagSet("ci runners", flag.ExitOnError)
	cfgPath := fs.String("config", config.ResolvePath(), "config path")
	asJSON := fs.Bool("json", false, "JSON output")
	_ = fs.Parse(args)
	spec, err := config.Load(*cfgPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if *asJSON {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(map[string]any{
			"enabled":  spec.Workflows.CIRunners.Enabled,
			"runners":  spec.CIRunners,
		})
		return
	}
	fmt.Printf("CI runners: %s\n", onOff(spec.Workflows.CIRunners.Enabled))
	if len(spec.CIRunners) == 0 {
		return
	}
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	_, _ = fmt.Fprintln(w, "ID\tPROVIDER\tENABLED")
	for _, r := range spec.CIRunners {
		_, _ = fmt.Fprintf(w, "%s\t%s\t%s\n", r.ID, r.Provider, onOff(r.Enabled))
	}
	_ = w.Flush()
}

func onOff(b bool) string {
	if b {
		return "on"
	}
	return "off"
}