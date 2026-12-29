package security

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"time"
)

// HelperRequest is sent to obelisk-securityd over its Unix domain socket.
type HelperRequest struct {
	Action string `json:"action"` // "unban_ip" | "trigger_scan" | "update_aide_baseline"
	Target string `json:"target,omitempty"`
	Actor  string `json:"actor,omitempty"`
}

// HelperResponse is returned by obelisk-securityd.
type HelperResponse struct {
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
	Error   string `json:"error,omitempty"`
}

// CallHelper invokes an allow-listed operation on the host-side obelisk-securityd daemon.
func (s *Store) CallHelper(ctx context.Context, req HelperRequest) (HelperResponse, error) {
	dialer := net.Dialer{Timeout: 3 * time.Second}
	client := &http.Client{
		Timeout: 30 * time.Second,
		Transport: &http.Transport{
			DialContext: func(c context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(c, "unix", s.SocketPath)
			},
		},
	}
	body, err := json.Marshal(req)
	if err != nil {
		return HelperResponse{}, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://unix/v1/action", bytes.NewReader(body))
	if err != nil {
		return HelperResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(httpReq)
	if err != nil {
		return HelperResponse{}, fmt.Errorf("security helper unavailable: %w", err)
	}
	defer resp.Body.Close()

	var out HelperResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return HelperResponse{}, fmt.Errorf("invalid helper response: %w", err)
	}
	if !out.OK && out.Error != "" {
		return out, fmt.Errorf("%s", out.Error)
	}
	return out, nil
}
