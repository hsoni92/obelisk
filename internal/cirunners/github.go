package cirunners

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// ParseGitHubRepoURL extracts owner/repo from https://github.com/owner/repo
func ParseGitHubRepoURL(raw string) (owner, repo string, err error) {
	raw = strings.TrimSpace(raw)
	raw = strings.TrimSuffix(raw, "/")
	raw = strings.TrimSuffix(raw, ".git")
	if strings.HasPrefix(raw, "git@github.com:") {
		raw = "https://github.com/" + strings.TrimPrefix(raw, "git@github.com:")
	}
	u := strings.TrimPrefix(raw, "https://github.com/")
	u = strings.TrimPrefix(u, "http://github.com/")
	parts := strings.Split(u, "/")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", "", fmt.Errorf("invalid github repo url %q", raw)
	}
	return parts[0], parts[1], nil
}

type registrationTokenResponse struct {
	Token string `json:"token"`
}

// MintGitHubRegistrationToken uses a PAT to create a short-lived runner registration token.
func MintGitHubRegistrationToken(ctx context.Context, pat, repoURL string) (string, error) {
	pat = strings.TrimSpace(pat)
	if pat == "" {
		return "", fmt.Errorf("github pat required")
	}
	owner, repo, err := ParseGitHubRepoURL(repoURL)
	if err != nil {
		return "", err
	}
	apiURL := fmt.Sprintf("https://api.github.com/repos/%s/%s/actions/runners/registration-token", owner, repo)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, apiURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+pat)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("github api %s: %s", resp.Status, bytes.TrimSpace(body))
	}
	var out registrationTokenResponse
	if err := json.Unmarshal(body, &out); err != nil {
		return "", err
	}
	if strings.TrimSpace(out.Token) == "" {
		return "", fmt.Errorf("github api returned empty token")
	}
	return out.Token, nil
}