package peer

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/credentials"
	"github.com/hsoni92/obelisk/internal/tailscale"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// ResolveTailnetHost returns the host identifier peers publish when advertising.
// OBELISK_TAILNET_HOST wins; otherwise a Tailscale IP or MagicDNS name when
// tailscaled is up; finally os.Hostname() (often a Kubernetes pod name).
func ResolveTailnetHost() string {
	if h := strings.TrimSpace(os.Getenv("OBELISK_TAILNET_HOST")); h != "" {
		return h
	}
	st := tailscale.GetStatus(context.Background())
	if st.Connected {
		for _, ip := range st.IPs {
			ip = strings.TrimSpace(ip)
			if p := net.ParseIP(ip); p != nil && p.To4() != nil {
				return ip
			}
		}
		if dn := strings.TrimSuffix(strings.TrimSpace(st.DNSName), "."); dn != "" {
			return dn
		}
	}
	if h, err := os.Hostname(); err == nil && strings.TrimSpace(h) != "" {
		return strings.TrimSpace(h)
	}
	return "local"
}

// BuildAdvertiseRequest constructs a catalog snapshot from local spec (incl. credentials for gateway URLs).
func BuildAdvertiseRequest(ctx context.Context, spec obelisk.Spec) AdvertiseRequest {
	peerID := strings.TrimSpace(os.Getenv("OBELISK_PEER_ID"))
	if peerID == "" {
		peerID = strings.TrimSpace(spec.Machine.ID)
	}
	if peerID == "" {
		peerID = "local"
	}
	ns := strings.TrimSpace(os.Getenv("OBELISK_NAMESPACE"))
	if ns == "" {
		ns = "obelisk"
	}
	httpPort := obelisk.AdminHTTPPort()
	req := AdvertiseRequest{
		PeerID:             peerID,
		MachineID:          strings.TrimSpace(spec.Machine.ID),
		TailnetHost:        ResolveTailnetHost(),
		DeploymentRole:     strings.TrimSpace(spec.Deployment.Role),
		NativeBackhaulPort: obelisk.NativeEdgeTLSPortNumber(),
		HTTPBackhaulPort:   httpPort,
		HTTPBackhaulDial:   HTTPBackhaulDialTarget(ns, httpPort),
		NativeBackhaulDial: NativeBackhaulDialTarget(ns),
		Identity:           CollectIdentity(spec),
	}
	for _, inst := range spec.Instances {
		if !inst.Enabled {
			continue
		}
		creds := inst.Credentials
		if ctx != nil {
			creds = credentials.MergeInstanceCredentials(ctx, ns, inst)
		}
		ad := AdvertisedInstance{
			Type:        inst.Type,
			ID:          inst.ID,
			Enabled:     true,
			DisplayName: inst.DisplayName,
			Credentials: creds,
		}
		if len(inst.Databases) > 0 {
			ad.Databases = append([]string(nil), inst.Databases...)
		}
		req.Instances = append(req.Instances, ad)
	}
	return req
}

// PostAdvertise sends the snapshot to the gateway.
func PostAdvertise(ctx context.Context, configPath string, spec obelisk.Spec) error {
	if obelisk.IsGateway(spec) {
		return nil
	}
	url := strings.TrimSpace(spec.PeerGateway.AdvertiseURL)
	if url == "" {
		url = strings.TrimSpace(os.Getenv("OBELISK_GATEWAY_ADVERTISE_URL"))
	}
	if url == "" {
		return fmt.Errorf("no gateway advertise URL configured")
	}
	err := postAdvertiseOnce(ctx, configPath, spec, url)
	if err == nil {
		return nil
	}
	if strings.Contains(err.Error(), "invalid peer token") {
		ClearLocalToken(configPath)
		if err2 := postAdvertiseOnce(ctx, configPath, spec, url); err2 == nil {
			return nil
		}
	}
	return err
}

func postAdvertiseOnce(ctx context.Context, configPath string, spec obelisk.Spec, url string) error {
	reqBody := BuildAdvertiseRequest(ctx, spec)
	if strings.TrimSpace(reqBody.TailnetHost) == "" {
		reqBody.TailnetHost = reqBody.PeerID
	}
	// Until the gateway has issued a token, prove continuity of the pairing
	// request with a secret only this appliance knows.
	if ReadLocalToken(configPath) == "" {
		n, nerr := EnsurePairingNonce(configPath)
		if nerr != nil {
			RecordAdvertiseAttempt(nerr)
			return nerr
		}
		reqBody.PairingNonce = n
	}
	data, err := json.Marshal(reqBody)
	if err != nil {
		RecordAdvertiseAttempt(err)
		return err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		RecordAdvertiseAttempt(err)
		return err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	if tok := ReadLocalToken(configPath); tok != "" {
		httpReq.Header.Set("Authorization", "Bearer "+tok)
	}
	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		err = fmt.Errorf("advertise request to gateway: %w", err)
		RecordAdvertiseAttempt(err)
		return err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		err := fmt.Errorf("advertise %s: %s", resp.Status, strings.TrimSpace(string(body)))
		RecordAdvertiseAttempt(err)
		return err
	}
	var ar AdvertiseResponse
	if json.Unmarshal(body, &ar) == nil {
		if !ar.Accepted && (ar.Status == PairingPending || ar.Status == PairingDenied) {
			RecordPairing(ar.Status, ar.Message)
			return nil
		}
		if ar.Token != "" {
			if werr := WriteLocalToken(configPath, ar.Token); werr != nil {
				err := fmt.Errorf("save peer token: %w", werr)
				RecordAdvertiseAttempt(err)
				return err
			}
		}
		if strings.TrimSpace(ar.EdgeBaseDomain) != "" {
			_ = WriteGatewayEdgeDomain(configPath, ar.EdgeBaseDomain)
		}
		if ar.Token != "" {
			ClearPairingNonce(configPath)
		}
		tok := ReadLocalToken(configPath)
		if tok != "" && strings.TrimSpace(ar.TunnelGateway) != "" {
			SyncTunnelClient(ctx, reqBody.PeerID, tok, ar.TunnelGateway)
		}
		if ar.DesiredUpdateBuild > 0 {
			if handler := getUpdateCommandHandler(); handler != nil {
				target := ar.DesiredUpdateBuild
				go handler(context.Background(), target)
			}
		}
	}
	RecordAdvertiseAttempt(nil)
	return nil
}

// StartAdvertiser periodically posts catalog updates from a local appliance.
func StartAdvertiser(ctx context.Context, configPath string, interval time.Duration) {
	if interval <= 0 {
		interval = AdvertiseInterval
	}
	t := time.NewTicker(interval)
	defer t.Stop()
	run := func() {
		cfg := config.EnsureReadablePath(configPath)
		spec, err := config.Load(cfg)
		if err != nil || obelisk.IsGateway(spec) {
			return
		}
		if spec.PeerGateway.AdvertiseURL == "" && strings.TrimSpace(os.Getenv("OBELISK_GATEWAY_ADVERTISE_URL")) == "" {
			return
		}
		cctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		_ = PostAdvertise(cctx, cfg, spec)
	}
	run()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			run()
		}
	}
}
