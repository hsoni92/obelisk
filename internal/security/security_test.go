package security

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStoreOverviewNotEnabled(t *testing.T) {
	s := &Store{ReportsDir: t.TempDir(), SocketPath: filepath.Join(t.TempDir(), "missing.sock")}
	ov, err := s.Overview("vps", "standalone")
	if err != nil {
		t.Fatalf("Overview error: %v", err)
	}
	if ov.Enabled || ov.Status != StatusNotEnabled {
		t.Fatalf("expected not_enabled, got enabled=%v status=%s", ov.Enabled, ov.Status)
	}
	if ov.HelperConnected {
		t.Fatal("expected HelperConnected=false")
	}
}

func TestStoreOverviewWithReports(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("crowdsec.json", `{"bouncerActive":true,"decisions":[{"id":"1","ip":"1.2.3.4","scenario":"ssh-bf","action":"ban","origin":"crowdsec","duration":"4h"}]}`)
	write("aide.json", `{"changes":[{"path":"/etc/ssh/sshd_config","action":"modified"}]}`)
	write("trivy.json", `{"images":[{"target":"app:latest","critical":1,"high":2,"medium":0,"low":0,"vulns":[]}]}`)
	write("firewall.json", `{"enabled":true,"backend":"nftables","openPorts":[{"port":22,"protocol":"tcp","service":"ssh"},{"port":5432,"protocol":"tcp","service":"postgres"}]}`)

	s := &Store{ReportsDir: dir, SocketPath: filepath.Join(dir, "missing.sock")}
	ov, err := s.Overview("vps", "standalone")
	if err != nil {
		t.Fatalf("Overview error: %v", err)
	}
	if !ov.Enabled || ov.Status != StatusNeedsAttention {
		t.Fatalf("expected needs_attention, got %s", ov.Status)
	}
	if ov.CrowdSec.ActiveBans != 1 {
		t.Fatalf("expected 1 active ban, got %d", ov.CrowdSec.ActiveBans)
	}
	if ov.Firewall.UnexpectedPorts != 1 {
		t.Fatalf("expected 1 unexpected port (5432), got %d", ov.Firewall.UnexpectedPorts)
	}
	if ov.Trivy.Critical != 1 || ov.Trivy.High != 2 {
		t.Fatalf("unexpected trivy totals: %+v", ov.Trivy)
	}
	if len(ov.Attention) != 3 {
		t.Fatalf("expected 3 attention items, got %d: %+v", len(ov.Attention), ov.Attention)
	}
}

func TestSaveAndListExternalScans(t *testing.T) {
	s := &Store{ReportsDir: t.TempDir()}
	rec, err := s.SaveExternalScan(ExternalScanRecord{
		Tool:      "nmap",
		Target:    "203.0.113.10",
		OpenPorts: []int{22, 9080, 9443},
	})
	if err != nil {
		t.Fatalf("SaveExternalScan: %v", err)
	}
	if rec.ID == "" {
		t.Fatal("expected generated ID")
	}
	list, err := s.ListExternalScans()
	if err != nil {
		t.Fatalf("ListExternalScans: %v", err)
	}
	if len(list) != 1 || list[0].Tool != "nmap" {
		t.Fatalf("unexpected list: %+v", list)
	}
}
