package openroutergateway

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

var allowedPathPrefixes = []string{
	"/api/v1/chat/completions",
	"/api/v1/completions",
	"/api/v1/embeddings",
	"/api/v1/models",
	"/api/v1/generation",
}

func pathAllowed(path string) bool {
	for _, p := range allowedPathPrefixes {
		if path == p || strings.HasPrefix(path, p+"/") {
			return true
		}
	}
	return false
}

func bodyStreams(body []byte) bool {
	var m map[string]any
	if err := json.Unmarshal(body, &m); err != nil {
		return false
	}
	v, ok := m["stream"]
	if !ok {
		return false
	}
	b, ok := v.(bool)
	return ok && b
}

// retryUpstreamStatus reports statuses worth retrying on the next provider: bad credentials,
// exhausted credit, rate limits and upstream outages.
func retryUpstreamStatus(code int) bool {
	switch code {
	case http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusTooManyRequests,
		http.StatusInternalServerError, http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	default:
		return false
	}
}

// canonicalPath maps the public /v1/* and /api/v1/* layouts to the canonical /api/v1/* form
// used for allowlist checks, and returns the suffix to append to a provider's base URL.
func canonicalPath(path string) (canon, rest string, ok bool) {
	for _, prefix := range []string{"/api/v1", "/v1"} {
		if strings.HasPrefix(path, prefix+"/") {
			rest = strings.TrimPrefix(path, prefix)
			return "/api/v1" + rest, rest, true
		}
	}
	return "", "", false
}

func copyHeaders(dst, src http.Header, upstreamKey string) {
	for k, vals := range src {
		kl := strings.ToLower(k)
		if kl == "authorization" || kl == "host" || kl == "connection" {
			continue
		}
		for _, v := range vals {
			dst.Add(k, v)
		}
	}
	dst.Set("Authorization", "Bearer "+upstreamKey)
}

// doUpstream forwards the request to the provider. Accept-Encoding is dropped so the transport
// negotiates gzip itself and decodes it, leaving the body readable for model filtering and
// token-usage extraction.
func (s *Server) doUpstream(r *http.Request, body []byte, acc upstreamAccount, rest string) (*http.Response, error) {
	upstreamURL := acc.BaseURL + rest
	if r.URL.RawQuery != "" {
		upstreamURL += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, upstreamURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	copyHeaders(req.Header, r.Header, acc.Key)
	req.Header.Del("Accept-Encoding")
	return s.client.Do(req)
}

func writeGatewayJSON(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func forwardResponse(w http.ResponseWriter, resp *http.Response) {
	defer resp.Body.Close()
	for k, vals := range resp.Header {
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		_, _ = io.Copy(w, resp.Body)
		return
	}
	// SSE: flush every chunk so tokens reach the client as they arrive.
	f, _ := w.(http.Flusher)
	buf := make([]byte, 4096)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			_, _ = w.Write(buf[:n])
			if f != nil {
				f.Flush()
			}
		}
		if err != nil {
			return
		}
	}
}
