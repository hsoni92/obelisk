package deployments

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// RegistryClient interacts with Docker Hub and GHCR v2 registries.
type RegistryClient struct {
	httpClient *http.Client
	dockerHub  string
	ghcr       string
}

// NewRegistryClient creates a RegistryClient with sensible timeouts.
func NewRegistryClient() *RegistryClient {
	return &RegistryClient{
		httpClient: &http.Client{Timeout: 20 * time.Second},
		dockerHub:  "https://registry-1.docker.io",
		ghcr:       "https://ghcr.io",
	}
}

func (c *RegistryClient) baseURL(provider RegistryProvider) string {
	if provider == ProviderGHCR {
		return c.ghcr
	}
	return c.dockerHub
}

// normalizeRepo strips registry host prefix (e.g. "ghcr.io/") and adds "library/" for official Docker Hub images.
func normalizeRepo(provider RegistryProvider, image string) string {
	repo := strings.TrimSpace(image)
	repo = strings.TrimPrefix(repo, "ghcr.io/")
	repo = strings.TrimPrefix(repo, "docker.io/")
	if provider == ProviderDockerHub && !strings.Contains(repo, "/") {
		repo = "library/" + repo
	}
	return repo
}

func (c *RegistryClient) fetchBearerToken(ctx context.Context, cred RegistryCredential, repo string) (string, error) {
	var tokenURL string
	if cred.Provider == ProviderGHCR {
		tokenURL = fmt.Sprintf("%s/token?scope=repository:%s:pull", c.ghcr, url.QueryEscape(repo))
	} else {
		tokenURL = fmt.Sprintf("https://auth.docker.io/token?service=registry.docker.io&scope=repository:%s:pull", url.QueryEscape(repo))
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, tokenURL, nil)
	if err != nil {
		return "", err
	}
	if cred.Username != "" && cred.Token != "" {
		basic := base64.StdEncoding.EncodeToString([]byte(cred.Username + ":" + cred.Token))
		req.Header.Set("Authorization", "Basic "+basic)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return "", fmt.Errorf("registry auth failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed struct {
		Token       string `json:"token"`
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return "", err
	}
	if parsed.Token != "" {
		return parsed.Token, nil
	}
	return parsed.AccessToken, nil
}

// RegistryIdentity holds auto-fetched account metadata for a registry credential.
type RegistryIdentity struct {
	Username string `json:"username"`
	Email    string `json:"email,omitempty"`
	Name     string `json:"name,omitempty"`
}

func (c *RegistryClient) fetchDockerHubJWT(ctx context.Context, username, token string) (string, error) {
	payload, err := json.Marshal(map[string]string{
		"username": username,
		"password": token,
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://hub.docker.com/v2/users/login", strings.NewReader(string(payload)))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return "", fmt.Errorf("dockerhub login failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var parsed struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return "", err
	}
	if parsed.Token == "" {
		return "", fmt.Errorf("dockerhub login returned empty token")
	}
	return parsed.Token, nil
}

// ResolveIdentity validates the credential and auto-fetches username, email, and display name.
func (c *RegistryClient) ResolveIdentity(ctx context.Context, provider RegistryProvider, username, token string) (RegistryIdentity, error) {
	if token == "" {
		return RegistryIdentity{}, fmt.Errorf("token is required")
	}
	if provider == ProviderGHCR {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", nil)
		if err != nil {
			return RegistryIdentity{}, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Accept", "application/vnd.github+json")
		resp, err := c.httpClient.Do(req)
		if err != nil {
			return RegistryIdentity{}, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return RegistryIdentity{}, fmt.Errorf("github user lookup failed (%d)", resp.StatusCode)
		}
		var u struct {
			Login string `json:"login"`
			Email string `json:"email"`
			Name  string `json:"name"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&u); err != nil {
			return RegistryIdentity{}, err
		}
		if u.Login == "" {
			return RegistryIdentity{}, fmt.Errorf("github user lookup returned empty login")
		}
		return RegistryIdentity{Username: u.Login, Email: u.Email, Name: u.Name}, nil
	}

	if username == "" {
		return RegistryIdentity{}, fmt.Errorf("username is required for dockerhub")
	}
	jwt, err := c.fetchDockerHubJWT(ctx, username, token)
	if err != nil {
		return RegistryIdentity{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://hub.docker.com/v2/user/", nil)
	if err != nil {
		return RegistryIdentity{}, err
	}
	req.Header.Set("Authorization", "Bearer "+jwt)
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return RegistryIdentity{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return RegistryIdentity{}, fmt.Errorf("dockerhub user lookup failed (%d)", resp.StatusCode)
	}
	var u struct {
		Username      string `json:"username"`
		FullName      string `json:"full_name"`
		GravatarEmail string `json:"gravatar_email"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&u); err != nil {
		return RegistryIdentity{}, err
	}
	if u.Username == "" {
		u.Username = username
	}
	return RegistryIdentity{Username: u.Username, Email: u.GravatarEmail, Name: u.FullName}, nil
}

// ListImages lists repositories accessible by the credential.
func (c *RegistryClient) ListImages(ctx context.Context, cred RegistryCredential) ([]string, error) {
	if cred.Provider == ProviderGHCR {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user/packages?package_type=container&per_page=50", nil)
		if err != nil {
			return nil, err
		}
		if cred.Token != "" {
			req.Header.Set("Authorization", "Bearer "+cred.Token)
		}
		req.Header.Set("Accept", "application/vnd.github+json")
		resp, err := c.httpClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("ghcr list packages failed (%d)", resp.StatusCode)
		}
		var pkgs []struct {
			Name  string `json:"name"`
			Owner struct {
				Login string `json:"login"`
			} `json:"owner"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&pkgs); err != nil {
			return nil, err
		}
		out := make([]string, 0, len(pkgs))
		for _, p := range pkgs {
			owner := p.Owner.Login
			if owner == "" {
				owner = cred.Username
			}
			out = append(out, fmt.Sprintf("ghcr.io/%s/%s", owner, p.Name))
		}
		return out, nil
	}

	// Docker Hub repositories for user
	if cred.Username == "" {
		return nil, nil
	}
	u := fmt.Sprintf("https://hub.docker.com/v2/repositories/%s/?page_size=50", url.PathEscape(cred.Username))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if cred.Token != "" {
		jwt, err := c.fetchDockerHubJWT(ctx, cred.Username, cred.Token)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+jwt)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("dockerhub list repos failed (%d)", resp.StatusCode)
	}
	var parsed struct {
		Results []struct {
			Namespace string `json:"namespace"`
			Name      string `json:"name"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(parsed.Results))
	for _, r := range parsed.Results {
		out = append(out, r.Namespace+"/"+r.Name)
	}
	return out, nil
}

// ListTags lists available tags for an image.
func (c *RegistryClient) ListTags(ctx context.Context, cred RegistryCredential, image string) ([]string, error) {
	repo := normalizeRepo(cred.Provider, image)
	token, err := c.fetchBearerToken(ctx, cred, repo)
	if err != nil {
		return nil, err
	}
	u := fmt.Sprintf("%s/v2/%s/tags/list", c.baseURL(cred.Provider), repo)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("list tags failed (%d)", resp.StatusCode)
	}
	var parsed struct {
		Tags []string `json:"tags"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	return parsed.Tags, nil
}

// GetManifestDigest fetches the current manifest digest for image:tag.
func (c *RegistryClient) GetManifestDigest(ctx context.Context, cred RegistryCredential, image, tag string) (string, error) {
	if tag == "" {
		tag = "latest"
	}
	repo := normalizeRepo(cred.Provider, image)
	token, err := c.fetchBearerToken(ctx, cred, repo)
	if err != nil {
		return "", err
	}
	u := fmt.Sprintf("%s/v2/%s/manifests/%s", c.baseURL(cred.Provider), repo, url.PathEscape(tag))
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, u, nil)
	if err != nil {
		return "", err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Accept", "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("manifest head failed (%d)", resp.StatusCode)
	}
	digest := resp.Header.Get("Docker-Content-Digest")
	if digest == "" {
		return "", fmt.Errorf("missing Docker-Content-Digest header")
	}
	return digest, nil
}

// InspectImage fetches the image manifest and config blob to auto-detect EXPOSE ports and ENV keys.
func (c *RegistryClient) InspectImage(ctx context.Context, cred RegistryCredential, image, tag string) (ImageInspectResult, error) {
	if tag == "" {
		tag = "latest"
	}
	repo := normalizeRepo(cred.Provider, image)
	token, err := c.fetchBearerToken(ctx, cred, repo)
	if err != nil {
		return ImageInspectResult{}, err
	}

	u := fmt.Sprintf("%s/v2/%s/manifests/%s", c.baseURL(cred.Provider), repo, url.PathEscape(tag))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return ImageInspectResult{}, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Accept", "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return ImageInspectResult{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ImageInspectResult{}, fmt.Errorf("manifest get failed (%d)", resp.StatusCode)
	}

	res := ImageInspectResult{
		Digest: resp.Header.Get("Docker-Content-Digest"),
	}
	var manifest struct {
		Config struct {
			Digest string `json:"digest"`
		} `json:"config"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&manifest); err != nil {
		return res, nil
	}
	if manifest.Config.Digest == "" {
		return res, nil
	}

	blobURL := fmt.Sprintf("%s/v2/%s/blobs/%s", c.baseURL(cred.Provider), repo, manifest.Config.Digest)
	blobReq, err := http.NewRequestWithContext(ctx, http.MethodGet, blobURL, nil)
	if err != nil {
		return res, nil
	}
	if token != "" {
		blobReq.Header.Set("Authorization", "Bearer "+token)
	}
	blobResp, err := c.httpClient.Do(blobReq)
	if err != nil {
		return res, nil
	}
	defer blobResp.Body.Close()
	if blobResp.StatusCode != http.StatusOK {
		return res, nil
	}

	var cfg struct {
		Config struct {
			ExposedPorts map[string]any `json:"ExposedPorts"`
			Env          []string       `json:"Env"`
		} `json:"config"`
	}
	if err := json.NewDecoder(blobResp.Body).Decode(&cfg); err != nil {
		return res, nil
	}

	for p := range cfg.Config.ExposedPorts {
		portStr := strings.Split(p, "/")[0]
		if port, err := strconv.Atoi(portStr); err == nil && port > 0 {
			res.ExposedPorts = append(res.ExposedPorts, port)
		}
	}
	for _, e := range cfg.Config.Env {
		if k, _, ok := strings.Cut(e, "="); ok && k != "" && k != "PATH" {
			res.EnvKeys = append(res.EnvKeys, k)
		}
	}
	return res, nil
}
