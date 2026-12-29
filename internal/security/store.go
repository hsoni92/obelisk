package security

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Store reads host security reports from a read-only (or writable for external imports) directory.
type Store struct {
	ReportsDir string
	SocketPath string
}

// NewStore builds a Store using env overrides or default host paths.
func NewStore() *Store {
	dir := strings.TrimSpace(os.Getenv("OBELISK_SECURITY_REPORTS_DIR"))
	if dir == "" {
		dir = DefaultReportsDir
	}
	sock := strings.TrimSpace(os.Getenv("OBELISK_SECURITY_SOCKET"))
	if sock == "" {
		sock = DefaultSocketPath
	}
	return &Store{ReportsDir: dir, SocketPath: sock}
}

func (s *Store) readJSON(name string, dst any) (bool, error) {
	p := filepath.Join(s.ReportsDir, name)
	data, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	if err := json.Unmarshal(data, dst); err != nil {
		return false, fmt.Errorf("parse %s: %w", name, err)
	}
	return true, nil
}

// ExpectedPorts returns the approved port inventory for a given node profile and role.
func ExpectedPorts(profile, role string) []PortEntry {
	ports := []PortEntry{
		{Port: 22, Protocol: "tcp", Service: "SSH", Expected: true, Bind: "0.0.0.0/::"},
	}
	switch strings.ToLower(strings.TrimSpace(profile)) {
	case "vps":
		ports = append(ports,
			PortEntry{Port: 9080, Protocol: "tcp", Service: "Kong HTTP Edge", Expected: true, Bind: "0.0.0.0/::"},
			PortEntry{Port: 9443, Protocol: "tcp", Service: "Nginx TLS/SNI Edge", Expected: true, Bind: "0.0.0.0/::"},
		)
	}
	if strings.EqualFold(strings.TrimSpace(role), "gateway") {
		ports = append(ports,
			PortEntry{Port: 41641, Protocol: "udp", Service: "Tailscale Mesh", Expected: true, Bind: "0.0.0.0/::"},
		)
	}
	return ports
}

func (s *Store) CrowdSec() (CrowdSecDecisionsReport, error) {
	var out CrowdSecDecisionsReport
	ok, err := s.readJSON("crowdsec.json", &out)
	if err != nil {
		return out, err
	}
	if !ok {
		out.Decisions = []CrowdSecDecision{}
		return out, nil
	}
	out.Installed = true
	if out.Decisions == nil {
		out.Decisions = []CrowdSecDecision{}
	}
	return out, nil
}

func (s *Store) AIDE() (AIDEReport, error) {
	var out AIDEReport
	ok, err := s.readJSON("aide.json", &out)
	if err != nil {
		return out, err
	}
	if !ok {
		out.Changes = []AIDEChange{}
		return out, nil
	}
	out.Installed = true
	if out.Changes == nil {
		out.Changes = []AIDEChange{}
	}
	return out, nil
}

func (s *Store) Lynis() (LynisReport, error) {
	var out LynisReport
	ok, err := s.readJSON("lynis.json", &out)
	if err != nil {
		return out, err
	}
	if !ok {
		out.Findings = []LynisFinding{}
		return out, nil
	}
	out.Installed = true
	if out.Findings == nil {
		out.Findings = []LynisFinding{}
	}
	var w, sug int
	for _, f := range out.Findings {
		if f.Severity == "warning" {
			w++
		} else {
			sug++
		}
	}
	if out.Warnings == 0 {
		out.Warnings = w
	}
	if out.Suggestions == 0 {
		out.Suggestions = sug
	}
	return out, nil
}

func (s *Store) Trivy() (TrivyReport, error) {
	var out TrivyReport
	ok, err := s.readJSON("trivy.json", &out)
	if err != nil {
		return out, err
	}
	if !ok {
		out.Images = []TrivyImageResult{}
		return out, nil
	}
	out.Installed = true
	if out.Images == nil {
		out.Images = []TrivyImageResult{}
	}
	return out, nil
}

func (s *Store) Firewall(profile, role string) (FirewallReport, error) {
	var out FirewallReport
	expected := ExpectedPorts(profile, role)
	ok, err := s.readJSON("firewall.json", &out)
	if err != nil {
		return out, err
	}
	out.ExpectedPorts = expected
	if !ok {
		out.Rules = []string{}
		out.OpenPorts = []PortEntry{}
		return out, nil
	}
	out.Installed = true
	if out.Rules == nil {
		out.Rules = []string{}
	}
	if out.OpenPorts == nil {
		out.OpenPorts = []PortEntry{}
	}
	expSet := make(map[string]bool, len(expected))
	for _, p := range expected {
		expSet[fmt.Sprintf("%d/%s", p.Port, strings.ToLower(p.Protocol))] = true
	}
	for i := range out.OpenPorts {
		key := fmt.Sprintf("%d/%s", out.OpenPorts[i].Port, strings.ToLower(out.OpenPorts[i].Protocol))
		out.OpenPorts[i].Expected = expSet[key]
	}
	return out, nil
}

func (s *Store) Updates() (UpdatesReport, error) {
	var out UpdatesReport
	ok, err := s.readJSON("updates.json", &out)
	if err != nil {
		return out, err
	}
	if !ok {
		out.PendingPackages = []string{}
		return out, nil
	}
	out.Installed = true
	if out.PendingPackages == nil {
		out.PendingPackages = []string{}
	}
	return out, nil
}

func (s *Store) ListExternalScans() ([]ExternalScanRecord, error) {
	var out []ExternalScanRecord
	ok, err := s.readJSON("external_scans.json", &out)
	if err != nil {
		return nil, err
	}
	if !ok || out == nil {
		return []ExternalScanRecord{}, nil
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].ScannedAt.After(out[j].ScannedAt)
	})
	return out, nil
}

func (s *Store) SaveExternalScan(rec ExternalScanRecord) (ExternalScanRecord, error) {
	tool := strings.ToLower(strings.TrimSpace(rec.Tool))
	if tool != "nmap" && tool != "nuclei" {
		return ExternalScanRecord{}, fmt.Errorf("unsupported tool %q (expected nmap or nuclei)", rec.Tool)
	}
	rec.Tool = tool
	rec.Target = strings.TrimSpace(rec.Target)
	if rec.Target == "" {
		return ExternalScanRecord{}, errors.New("target is required")
	}
	if rec.ID == "" {
		var b [6]byte
		_, _ = rand.Read(b[:])
		rec.ID = fmt.Sprintf("%s-%s", tool, hex.EncodeToString(b[:]))
	}
	if rec.ScannedAt.IsZero() {
		rec.ScannedAt = time.Now().UTC()
	}
	list, err := s.ListExternalScans()
	if err != nil {
		return ExternalScanRecord{}, err
	}
	list = append([]ExternalScanRecord{rec}, list...)
	if len(list) > 50 {
		list = list[:50]
	}
	if err := os.MkdirAll(s.ReportsDir, 0o750); err != nil {
		return ExternalScanRecord{}, err
	}
	raw, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return ExternalScanRecord{}, err
	}
	if err := os.WriteFile(filepath.Join(s.ReportsDir, "external_scans.json"), raw, 0o640); err != nil {
		return ExternalScanRecord{}, err
	}
	return rec, nil
}

// Overview aggregates all reports and computes actionable attention items.
func (s *Store) Overview(profile, role string) (OverviewResponse, error) {
	attention := []AttentionItem{}
	recordErr := func(source string, err error) {
		if err != nil {
			attention = append(attention, AttentionItem{
				ID:       source + "-parse-error",
				Severity: "warning",
				Source:   source,
				Title:    fmt.Sprintf("Could not read %s report", source),
				Detail:   err.Error(),
			})
		}
	}

	cs, err := s.CrowdSec()
	recordErr("crowdsec", err)
	aide, err := s.AIDE()
	recordErr("aide", err)
	lynis, err := s.Lynis()
	recordErr("lynis", err)
	trivy, err := s.Trivy()
	recordErr("trivy", err)
	fw, err := s.Firewall(profile, role)
	recordErr("firewall", err)
	upd, err := s.Updates()
	recordErr("updates", err)
	ext, err := s.ListExternalScans()
	recordErr("external", err)

	enabled := cs.Installed || aide.Installed || lynis.Installed || trivy.Installed || fw.Installed || upd.Installed

	var crit, high, med, low int
	for _, img := range trivy.Images {
		crit += img.Critical
		high += img.High
		med += img.Medium
		low += img.Low
	}

	unexpected := 0
	for _, p := range fw.OpenPorts {
		if !p.Expected {
			unexpected++
		}
	}
	if unexpected > 0 {
		attention = append(attention, AttentionItem{
			ID:       "fw-unexpected",
			Severity: "critical",
			Source:   "firewall",
			Title:    fmt.Sprintf("%d unexpected open port(s)", unexpected),
			Detail:   "Review Firewall & Ports to verify these services should be reachable.",
		})
	}
	if len(aide.Changes) > 0 {
		attention = append(attention, AttentionItem{
			ID:       "aide-drift",
			Severity: "critical",
			Source:   "aide",
			Title:    fmt.Sprintf("%d file integrity change(s) detected", len(aide.Changes)),
			Detail:   "Inspect the Integrity tab. Accept a new baseline only after verifying intentional upgrades.",
		})
	}
	if crit > 0 {
		attention = append(attention, AttentionItem{
			ID:       "trivy-critical",
			Severity: "critical",
			Source:   "trivy",
			Title:    fmt.Sprintf("%d critical container vulnerability(ies)", crit),
			Detail:   "Open the Images tab to review affected packages and fixed versions.",
		})
	}
	if upd.RebootRequired {
		attention = append(attention, AttentionItem{
			ID:       "updates-reboot",
			Severity: "warning",
			Source:   "updates",
			Title:    "System reboot required",
			Detail:   "Security updates were applied that require a planned host reboot.",
		})
	}
	if upd.LastError != "" {
		attention = append(attention, AttentionItem{
			ID:       "updates-error",
			Severity: "warning",
			Source:   "updates",
			Title:    "Unattended upgrade reported an error",
			Detail:   upd.LastError,
		})
	}
	if cs.Installed && !cs.BouncerActive {
		attention = append(attention, AttentionItem{
			ID:       "cs-bouncer",
			Severity: "warning",
			Source:   "crowdsec",
			Title:    "CrowdSec firewall bouncer is inactive",
			Detail:   "Detections are not currently being enforced at nftables.",
		})
	}

	status := StatusNotEnabled
	if enabled {
		status = StatusProtected
		for _, a := range attention {
			if a.Severity == "critical" || a.Severity == "warning" {
				status = StatusNeedsAttention
				break
			}
		}
	}

	_, sockErr := os.Stat(s.SocketPath)
	return OverviewResponse{
		Enabled:         enabled,
		Status:          status,
		Profile:         profile,
		Role:            role,
		UpdatedAt:       time.Now().UTC(),
		HelperConnected: sockErr == nil,
		CrowdSec: CrowdSecSummary{
			Installed:     cs.Installed,
			BouncerActive: cs.BouncerActive,
			ActiveBans:    len(cs.Decisions),
			LastSyncAt:    cs.LastSyncAt,
		},
		AIDE: AIDESummary{
			Installed:   aide.Installed,
			BaselineAt:  aide.BaselineAt,
			LastCheckAt: aide.LastCheckAt,
			Changes:     len(aide.Changes),
		},
		Lynis: LynisSummary{
			Installed:   lynis.Installed,
			Score:       lynis.Score,
			Warnings:    lynis.Warnings,
			Suggestions: lynis.Suggestions,
			LastScanAt:  lynis.LastScanAt,
		},
		Trivy: TrivySummary{
			Installed:  trivy.Installed,
			Critical:   crit,
			High:       high,
			Medium:     med,
			Low:        low,
			Images:     len(trivy.Images),
			LastScanAt: trivy.LastScanAt,
		},
		Firewall: FirewallSummary{
			Installed:       fw.Installed,
			Enabled:         fw.Enabled,
			UnexpectedPorts: unexpected,
		},
		Updates: UpdatesSummary{
			Installed:      upd.Installed,
			Enabled:        upd.Enabled,
			Pending:        len(upd.PendingPackages),
			RebootRequired: upd.RebootRequired,
			LastRunAt:      upd.LastRunAt,
			LastError:      upd.LastError,
		},
		ExternalCount: len(ext),
		Attention:     attention,
	}, nil
}
