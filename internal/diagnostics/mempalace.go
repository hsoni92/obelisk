package diagnostics

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

func probeMempalace(ctx context.Context, healthURL string) ([]Check, error) {
	healthURL = strings.TrimSpace(healthURL)
	if healthURL == "" {
		return nil, fmt.Errorf("missing mempalace health url")
	}
	client := &http.Client{Timeout: 15 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64))
	checks := []Check{{
		Name:   "healthz",
		OK:     resp.StatusCode == http.StatusOK && strings.TrimSpace(string(body)) == "ok",
		Detail: fmt.Sprintf("HTTP %d", resp.StatusCode),
	}}
	if !checks[0].OK {
		return checks, fmt.Errorf("mempalace health returned %d", resp.StatusCode)
	}
	return checks, nil
}