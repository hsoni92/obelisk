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

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// GitHubTarget describes a repo- or org-level Actions runner registration.
type GitHubTarget struct {
	Scope string // repo | org
	Owner string
	Repo  string
	URL   string
}

// ParseGitHubTarget parses https://github.com/owner, /owner/repo, or git@ forms.
func ParseGitHubTarget(raw string) (GitHubTarget, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return GitHubTarget{}, fmt.Errorf("github url required")
	}
	raw = strings.TrimSuffix(raw, "/")
	raw = strings.TrimSuffix(raw, ".git")
	if strings.HasPrefix(raw, "git@github.com:") {
		raw = "https://github.com/" + strings.TrimPrefix(raw, "git@github.com:")
	}
	path := strings.TrimPrefix(raw, "https://github.com/")
	path = strings.TrimPrefix(path, "http://github.com/")
	parts := strings.Split(path, "/")
	if len(parts) == 0 || parts[0] == "" {
		return GitHubTarget{}, fmt.Errorf("invalid github url %q", raw)
	}
	owner := parts[0]
	if len(parts) >= 2 && parts[1] != "" {
		return GitHubTarget{
			Scope: obelisk.CIRunnerGitHubScopeRepo,
			Owner: owner,
			Repo:  parts[1],
			URL:   "https://github.com/" + owner + "/" + parts[1],
		}, nil
	}
	return GitHubTarget{
		Scope: obelisk.CIRunnerGitHubScopeOrg,
		Owner: owner,
		URL:   "https://github.com/" + owner,
	}, nil
}

// EffectiveGitHubScope returns runner scope, inferring from URL when unset.
func EffectiveGitHubScope(runner obelisk.CIRunner, githubURL string) (GitHubTarget, error) {
	t, err := ParseGitHubTarget(githubURL)
	if err != nil {
		return GitHubTarget{}, err
	}
	scope := strings.TrimSpace(strings.ToLower(runner.GitHubScope))
	if scope == obelisk.CIRunnerGitHubScopeOrg {
		t.Scope = obelisk.CIRunnerGitHubScopeOrg
		t.Repo = ""
		t.URL = "https://github.com/" + t.Owner
	} else if scope == obelisk.CIRunnerGitHubScopeRepo {
		if t.Scope != obelisk.CIRunnerGitHubScopeRepo {
			return GitHubTarget{}, fmt.Errorf("github_scope repo requires a repository url (owner/repo)")
		}
	}
	return t, nil
}

type registrationTokenResponse struct {
	Token string `json:"token"`
}

// MintGitHubRegistrationToken uses a PAT to create a short-lived runner registration token.
func MintGitHubRegistrationToken(ctx context.Context, pat, githubURL string, scope string) (string, error) {
	pat = strings.TrimSpace(pat)
	if pat == "" {
		return "", fmt.Errorf("github pat required")
	}
	t, err := ParseGitHubTarget(githubURL)
	if err != nil {
		return "", err
	}
	if scope == obelisk.CIRunnerGitHubScopeOrg {
		t.Scope = obelisk.CIRunnerGitHubScopeOrg
	} else if scope == obelisk.CIRunnerGitHubScopeRepo {
		t.Scope = obelisk.CIRunnerGitHubScopeRepo
		if t.Repo == "" {
			return "", fmt.Errorf("repository url required for repo-scoped runner")
		}
	}
	var apiURL string
	switch t.Scope {
	case obelisk.CIRunnerGitHubScopeOrg:
		apiURL = fmt.Sprintf("https://api.github.com/orgs/%s/actions/runners/registration-token", t.Owner)
	default:
		apiURL = fmt.Sprintf("https://api.github.com/repos/%s/%s/actions/runners/registration-token", t.Owner, t.Repo)
	}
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

// ParseGitHubRepoURL extracts owner/repo from a repository URL (legacy helper).
func ParseGitHubRepoURL(raw string) (owner, repo string, err error) {
	t, err := ParseGitHubTarget(raw)
	if err != nil || t.Scope != obelisk.CIRunnerGitHubScopeRepo {
		return "", "", fmt.Errorf("invalid github repo url %q", raw)
	}
	return t.Owner, t.Repo, nil
}