package diagnostics

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

func probeVictoriaLogs(ctx context.Context, healthURL string) ([]Check, error) {
	if healthURL == "" {
		return nil, fmt.Errorf("missing victorialogs health url")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	checks := []Check{{Name: "health", OK: resp.StatusCode == http.StatusOK, Detail: resp.Status}}
	if resp.StatusCode != http.StatusOK {
		return checks, fmt.Errorf("victorialogs health returned %d", resp.StatusCode)
	}
	return checks, nil
}