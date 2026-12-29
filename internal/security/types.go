package security

import "time"

const (
	DefaultReportsDir = "/var/lib/obelisk/security/reports"
	DefaultSocketPath = "/run/obelisk-security/control.sock"
)

// OverallStatus summarizes the node's host security posture.
type OverallStatus string

const (
	StatusProtected      OverallStatus = "protected"
	StatusNeedsAttention OverallStatus = "needs_attention"
	StatusNotEnabled     OverallStatus = "not_enabled"
)

// AttentionItem is an actionable finding surfaced at the top of the Overview tab.
type AttentionItem struct {
	ID       string `json:"id"`
	Severity string `json:"severity"` // "critical" | "warning" | "info"
	Source   string `json:"source"`   // "crowdsec" | "aide" | "lynis" | "trivy" | "firewall" | "updates" | "external"
	Title    string `json:"title"`
	Detail   string `json:"detail"`
}

// OverviewResponse aggregates all host security layers for the UI posture strip.
type OverviewResponse struct {
	Enabled         bool            `json:"enabled"`
	Status          OverallStatus   `json:"status"`
	Profile         string          `json:"profile"`
	Role            string          `json:"role"`
	UpdatedAt       time.Time       `json:"updatedAt"`
	HelperConnected bool            `json:"helperConnected"`
	CrowdSec        CrowdSecSummary `json:"crowdsec"`
	AIDE            AIDESummary     `json:"aide"`
	Lynis           LynisSummary    `json:"lynis"`
	Trivy           TrivySummary    `json:"trivy"`
	Firewall        FirewallSummary `json:"firewall"`
	Updates         UpdatesSummary  `json:"updates"`
	ExternalCount   int             `json:"externalScanCount"`
	Attention       []AttentionItem `json:"attention"`
}

type CrowdSecSummary struct {
	Installed     bool      `json:"installed"`
	BouncerActive bool      `json:"bouncerActive"`
	ActiveBans    int       `json:"activeBans"`
	LastSyncAt    time.Time `json:"lastSyncAt,omitempty"`
}

type CrowdSecDecision struct {
	ID        string `json:"id"`
	IP        string `json:"ip"`
	Scenario  string `json:"scenario"`
	Action    string `json:"action"` // "ban" | "captcha"
	Origin    string `json:"origin"` // "crowdsec" | "CAPI" | "cscli"
	Duration  string `json:"duration"`
	ExpiresAt string `json:"expiresAt,omitempty"`
}

type CrowdSecDecisionsReport struct {
	Installed     bool               `json:"installed"`
	BouncerActive bool               `json:"bouncerActive"`
	LastSyncAt    time.Time          `json:"lastSyncAt,omitempty"`
	Decisions     []CrowdSecDecision `json:"decisions"`
}

type AIDESummary struct {
	Installed   bool      `json:"installed"`
	BaselineAt  time.Time `json:"baselineAt,omitempty"`
	LastCheckAt time.Time `json:"lastCheckAt,omitempty"`
	Changes     int       `json:"changes"`
}

type AIDEChange struct {
	Path   string `json:"path"`
	Action string `json:"action"` // "added" | "removed" | "modified"
	Detail string `json:"detail,omitempty"`
}

type AIDEReport struct {
	Installed   bool         `json:"installed"`
	BaselineAt  time.Time    `json:"baselineAt,omitempty"`
	LastCheckAt time.Time    `json:"lastCheckAt,omitempty"`
	Changes     []AIDEChange `json:"changes"`
}

type LynisSummary struct {
	Installed   bool      `json:"installed"`
	Score       int       `json:"score"`
	Warnings    int       `json:"warnings"`
	Suggestions int       `json:"suggestions"`
	LastScanAt  time.Time `json:"lastScanAt,omitempty"`
}

type LynisFinding struct {
	ID          string `json:"id"`
	Severity    string `json:"severity"` // "warning" | "suggestion"
	Category    string `json:"category"`
	Description string `json:"description"`
	Remediation string `json:"remediation,omitempty"`
}

type LynisReport struct {
	Installed   bool           `json:"installed"`
	Score       int            `json:"score"`
	LastScanAt  time.Time      `json:"lastScanAt,omitempty"`
	Findings    []LynisFinding `json:"findings"`
	Warnings    int            `json:"warnings"`
	Suggestions int            `json:"suggestions"`
}

type TrivySummary struct {
	Installed  bool      `json:"installed"`
	Critical   int       `json:"critical"`
	High       int       `json:"high"`
	Medium     int       `json:"medium"`
	Low        int       `json:"low"`
	Images     int       `json:"images"`
	LastScanAt time.Time `json:"lastScanAt,omitempty"`
}

type TrivyVuln struct {
	ID           string `json:"id"`
	PkgName      string `json:"pkgName"`
	InstalledVer string `json:"installedVersion"`
	FixedVer     string `json:"fixedVersion,omitempty"`
	Severity     string `json:"severity"`
	Title        string `json:"title,omitempty"`
}

type TrivyImageResult struct {
	Target   string      `json:"target"`
	Critical int         `json:"critical"`
	High     int         `json:"high"`
	Medium   int         `json:"medium"`
	Low      int         `json:"low"`
	Vulns    []TrivyVuln `json:"vulns"`
}

type TrivyReport struct {
	Installed  bool               `json:"installed"`
	LastScanAt time.Time          `json:"lastScanAt,omitempty"`
	Images     []TrivyImageResult `json:"images"`
}

type FirewallSummary struct {
	Installed       bool `json:"installed"`
	Enabled         bool `json:"enabled"`
	UnexpectedPorts int  `json:"unexpectedPorts"`
}

type PortEntry struct {
	Port     int    `json:"port"`
	Protocol string `json:"protocol"` // "tcp" | "udp"
	Service  string `json:"service"`
	Expected bool   `json:"expected"`
	Bind     string `json:"bind,omitempty"`
}

type FirewallReport struct {
	Installed     bool        `json:"installed"`
	Enabled       bool        `json:"enabled"`
	Backend       string      `json:"backend"` // "nftables" | "ufw"
	Rules         []string    `json:"rules"`
	ExpectedPorts []PortEntry `json:"expectedPorts"`
	OpenPorts     []PortEntry `json:"openPorts"`
}

type UpdatesSummary struct {
	Installed      bool      `json:"installed"`
	Enabled        bool      `json:"enabled"`
	Pending        int       `json:"pending"`
	RebootRequired bool      `json:"rebootRequired"`
	LastRunAt      time.Time `json:"lastRunAt,omitempty"`
	LastError      string    `json:"lastError,omitempty"`
}

type UpdatesReport struct {
	Installed       bool      `json:"installed"`
	Enabled         bool      `json:"enabled"`
	PendingPackages []string  `json:"pendingPackages"`
	RebootRequired  bool      `json:"rebootRequired"`
	LastRunAt       time.Time `json:"lastRunAt,omitempty"`
	LastError       string    `json:"lastError,omitempty"`
}

type ExternalScanFinding struct {
	ID       string `json:"id"`
	Severity string `json:"severity"` // "critical" | "high" | "medium" | "low" | "info"
	Title    string `json:"title"`
	Target   string `json:"target"`
	Detail   string `json:"detail,omitempty"`
}

type ExternalScanRecord struct {
	ID        string                `json:"id"`
	Tool      string                `json:"tool"` // "nmap" | "nuclei"
	Target    string                `json:"target"`
	ScannedAt time.Time             `json:"scannedAt"`
	OpenPorts []int                 `json:"openPorts,omitempty"`
	Findings  []ExternalScanFinding `json:"findings,omitempty"`
}
