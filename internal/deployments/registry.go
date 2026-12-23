package deployments

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"runtime"
	"slices"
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
// InferRegistryProvider picks Docker Hub vs GHCR from the image reference.
func InferRegistryProvider(image string) RegistryProvider {
	img := strings.ToLower(strings.TrimSpace(image))
	if strings.HasPrefix(img, "ghcr.io/") {
		return ProviderGHCR
	}
	return ProviderDockerHub
}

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

// ImageMetadata holds optional repository metadata returned by registry listing APIs.
type ImageMetadata struct {
	Name        string `json:"name"`
	LastUpdated string `json:"last_updated,omitempty"`
	Description string `json:"description,omitempty"`
	IsPrivate   bool   `json:"is_private,omitempty"`
	PullCount   int64  `json:"pull_count,omitempty"`
	StarCount   int    `json:"star_count,omitempty"`
}

// ListImages lists repositories accessible by the credential.
func (c *RegistryClient) ListImages(ctx context.Context, cred RegistryCredential) ([]string, error) {
	meta, err := c.ListImageMetadata(ctx, cred)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(meta))
	for _, m := range meta {
		out = append(out, m.Name)
	}
	return out, nil
}

// ListImageMetadata lists repositories accessible by the credential along with metadata.
func (c *RegistryClient) ListImageMetadata(ctx context.Context, cred RegistryCredential) ([]ImageMetadata, error) {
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
			Name       string `json:"name"`
			Visibility string `json:"visibility"`
			UpdatedAt  string `json:"updated_at"`
			Owner      struct {
				Login string `json:"login"`
			} `json:"owner"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&pkgs); err != nil {
			return nil, err
		}
		out := make([]ImageMetadata, 0, len(pkgs))
		for _, p := range pkgs {
			owner := p.Owner.Login
			if owner == "" {
				owner = cred.Username
			}
			out = append(out, ImageMetadata{
				Name:        fmt.Sprintf("ghcr.io/%s/%s", owner, p.Name),
				LastUpdated: p.UpdatedAt,
				IsPrivate:   strings.EqualFold(p.Visibility, "private"),
			})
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
			Namespace   string `json:"namespace"`
			Name        string `json:"name"`
			Description string `json:"description"`
			IsPrivate   bool   `json:"is_private"`
			PullCount   int64  `json:"pull_count"`
			StarCount   int    `json:"star_count"`
			LastUpdated string `json:"last_updated"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([]ImageMetadata, 0, len(parsed.Results))
	for _, r := range parsed.Results {
		out = append(out, ImageMetadata{
			Name:        r.Namespace + "/" + r.Name,
			LastUpdated: r.LastUpdated,
			Description: r.Description,
			IsPrivate:   r.IsPrivate,
			PullCount:   r.PullCount,
			StarCount:   r.StarCount,
		})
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

func manifestAcceptHeader() string {
	return strings.Join([]string{
		"application/vnd.docker.distribution.manifest.list.v2+json",
		"application/vnd.oci.image.index.v1+json",
		"application/vnd.docker.distribution.manifest.v2+json",
		"application/vnd.oci.image.manifest.v1+json",
	}, ", ")
}

type manifestDescriptor struct {
	Digest    string `json:"digest"`
	MediaType string `json:"mediaType"`
	Platform  struct {
		OS           string `json:"os"`
		Architecture string `json:"architecture"`
	} `json:"platform"`
}

func (c *RegistryClient) fetchManifest(ctx context.Context, cred RegistryCredential, repo, ref, token string) ([]byte, string, error) {
	u := fmt.Sprintf("%s/v2/%s/manifests/%s", c.baseURL(cred.Provider), repo, url.PathEscape(ref))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Accept", manifestAcceptHeader())

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("manifest get failed (%d)", resp.StatusCode)
	}
	return body, resp.Header.Get("Docker-Content-Digest"), nil
}

func pickPlatformManifest(manifests []manifestDescriptor) string {
	wantOS := runtime.GOOS
	wantArch := runtime.GOARCH
	if wantOS != "linux" && wantOS != "darwin" {
		wantOS = "linux"
	}

	isImage := func(m manifestDescriptor) bool {
		if m.Digest == "" {
			return false
		}
		switch m.MediaType {
		case "application/vnd.docker.distribution.manifest.v2+json",
			"application/vnd.oci.image.manifest.v1+json":
			if m.Platform.OS == "unknown" {
				return false
			}
			return true
		default:
			return false
		}
	}

	var candidates []manifestDescriptor
	for _, m := range manifests {
		if isImage(m) {
			candidates = append(candidates, m)
		}
	}
	if len(candidates) == 0 {
		return ""
	}

	for _, m := range candidates {
		if m.Platform.OS == wantOS && m.Platform.Architecture == wantArch {
			return m.Digest
		}
	}
	for _, m := range candidates {
		if m.Platform.OS == "linux" && m.Platform.Architecture == "amd64" {
			return m.Digest
		}
	}
	return candidates[0].Digest
}

func (c *RegistryClient) resolveConfigDigest(ctx context.Context, cred RegistryCredential, repo, ref, token string) (configDigest, manifestDigest string, err error) {
	body, manifestDigest, err := c.fetchManifest(ctx, cred, repo, ref, token)
	if err != nil {
		return "", "", err
	}

	var envelope struct {
		Manifests []manifestDescriptor `json:"manifests"`
		Config    struct {
			Digest string `json:"digest"`
		} `json:"config"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return "", manifestDigest, err
	}

	if len(envelope.Manifests) > 0 {
		child := pickPlatformManifest(envelope.Manifests)
		if child == "" {
			return "", manifestDigest, fmt.Errorf("no image manifest in index")
		}
		return c.resolveConfigDigest(ctx, cred, repo, child, token)
	}
	if envelope.Config.Digest == "" {
		return "", manifestDigest, fmt.Errorf("manifest has no config")
	}
	return envelope.Config.Digest, manifestDigest, nil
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

	configDigest, imageDigest, err := c.resolveConfigDigest(ctx, cred, repo, tag, token)
	if err != nil {
		return ImageInspectResult{}, err
	}

	res := ImageInspectResult{Digest: imageDigest}

	blobURL := fmt.Sprintf("%s/v2/%s/blobs/%s", c.baseURL(cred.Provider), repo, configDigest)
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
	slices.Sort(res.ExposedPorts)
	if len(res.ExposedPorts) == 0 {
		for _, e := range cfg.Config.Env {
			k, v, ok := strings.Cut(e, "=")
			if !ok || !strings.EqualFold(k, "PORT") {
				continue
			}
			if port, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && port > 0 {
				res.ExposedPorts = append(res.ExposedPorts, port)
				break
			}
		}
	}
	for _, e := range cfg.Config.Env {
		if k, _, ok := strings.Cut(e, "="); ok && k != "" && k != "PATH" {
			res.EnvKeys = append(res.EnvKeys, k)
		}
	}
	return res, nil
}
