package peer

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

var processStart = time.Now().UTC()

// CollectIdentity gathers what the gateway admin needs to recognise this
// appliance: host name, OS, hardware size and network addresses.
func CollectIdentity(spec obelisk.Spec) *PeerIdentity {
	diskTotalMB, diskFreeMB := diskStatsMB("/")
	id := &PeerIdentity{
		OS:          osPrettyName(),
		Kernel:      readTrim("/proc/sys/kernel/osrelease"),
		Platform:    runtime.GOOS + "/" + runtime.GOARCH,
		CPUs:        runtime.NumCPU(),
		MemoryMB:    memTotalMB(),
		DiskTotalMB: diskTotalMB,
		DiskFreeMB:  diskFreeMB,
		Profile:     strings.TrimSpace(spec.Deployment.Profile),
		IPs:         localIPs(),
		PublicHost:  strings.TrimSpace(os.Getenv("OBELISK_PUBLIC_HOST")),
		StartedAt:   processStart.Format(time.RFC3339),
	}
	if h := strings.TrimSpace(os.Getenv("OBELISK_HOST_NAME")); h != "" {
		id.Hostname = h
	} else if h, err := os.Hostname(); err == nil {
		id.Hostname = strings.TrimSpace(h)
	}
	if info, ok := getIdentityUpdateInfo(); ok {
		id.InstalledBuild = info.InstalledBuild
		id.LatestBuild = info.LatestBuild
		id.UpdateAvailable = info.UpdateAvailable
		id.UpdatePhase = info.UpdatePhase
		id.UpdateTargetBuild = info.UpdateTargetBuild
		id.UpdateError = info.UpdateError
	}
	return id
}

func readTrim(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// osPrettyName reads PRETTY_NAME from os-release (the container's, when containerised).
func osPrettyName() string {
	f, err := os.Open("/etc/os-release")
	if err != nil {
		return runtime.GOOS
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if v, ok := strings.CutPrefix(sc.Text(), "PRETTY_NAME="); ok {
			return strings.Trim(strings.TrimSpace(v), `"`)
		}
	}
	return runtime.GOOS
}

func memTotalMB() int {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if v, ok := strings.CutPrefix(sc.Text(), "MemTotal:"); ok {
			fields := strings.Fields(v)
			if len(fields) > 0 {
				if kb, err := strconv.Atoi(fields[0]); err == nil {
					return kb / 1024
				}
			}
		}
	}
	return 0
}

// localIPs lists global unicast IPv4 addresses (no loopback or link-local).
func localIPs() []string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return nil
	}
	var out []string
	for _, a := range addrs {
		ipn, ok := a.(*net.IPNet)
		if !ok {
			continue
		}
		ip := ipn.IP.To4()
		if ip == nil || !ip.IsGlobalUnicast() {
			continue
		}
		out = append(out, ip.String())
	}
	return out
}

const pairingFile = "peer.pairing.json"

var pairingMu sync.Mutex

type pairingDisk struct {
	Nonce string `json:"nonce"`
}

func pairingPath(configPath string) string {
	return filepath.Join(config.CredentialsDir(configPath), pairingFile)
}

// ReadPairingNonce returns the stored nonce, or "" when none exists.
func ReadPairingNonce(configPath string) string {
	data, err := os.ReadFile(pairingPath(configPath))
	if err != nil {
		return ""
	}
	var d pairingDisk
	if json.Unmarshal(data, &d) != nil {
		return ""
	}
	return strings.TrimSpace(d.Nonce)
}

// EnsurePairingNonce returns the stored nonce, creating one on first use.
func EnsurePairingNonce(configPath string) (string, error) {
	pairingMu.Lock()
	defer pairingMu.Unlock()
	if n := ReadPairingNonce(configPath); n != "" {
		return n, nil
	}
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	n := hex.EncodeToString(b[:])
	if err := os.MkdirAll(config.CredentialsDir(configPath), 0o700); err != nil {
		return "", err
	}
	data, _ := json.Marshal(pairingDisk{Nonce: n})
	p := pairingPath(configPath)
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return "", err
	}
	return n, os.Rename(tmp, p)
}

// ClearPairingNonce forgets the nonce so the next registration starts fresh.
func ClearPairingNonce(configPath string) {
	pairingMu.Lock()
	defer pairingMu.Unlock()
	_ = os.Remove(pairingPath(configPath))
}
