package openroutergateway

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"
)

// canonicalPath maps the public /v1/* and /api/v1/* layouts to the canonical /api/v1/* form
// used for allowlist checks, and returns the suffix relative to /v1.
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
		switch strings.ToLower(k) {
		case "authorization", "host", "connection", "cookie", "x-api-key":
			continue // the caller's credentials stay here
		}
		for _, v := range vals {
			dst.Add(k, v)
		}
	}
	dst.Set("Authorization", "Bearer "+upstreamKey)
}

// normalizeCloudflareChatBody converts string message content to OpenAI content-part arrays
// (`[{"type":"text","text":"..."}]`) for Cloudflare Workers AI, which rejects plain strings
// on some models with AiError 5006 ("Type mismatch of '/messages/i/content', 'string' not in 'array'").
func normalizeCloudflareChatBody(body []byte) ([]byte, bool) {
	if len(body) == 0 {
		return body, false
	}
	var doc map[string]any
	if err := json.Unmarshal(body, &doc); err != nil {
		return body, false
	}
	msgs, ok := doc["messages"].([]any)
	if !ok {
		return body, false
	}
	changed := false
	for _, raw := range msgs {
		msg, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		if text, ok := msg["content"].(string); ok {
			msg["content"] = []map[string]string{{"type": "text", "text": text}}
			changed = true
		}
	}
	if !changed {
		return body, false
	}
	out, err := json.Marshal(doc)
	if err != nil {
		return body, false
	}
	return out, true
}

// doUpstream forwards the request to the provider. Accept-Encoding is dropped so the transport
// negotiates gzip itself and decodes it, leaving the body readable for token-usage extraction.
func (s *Server) doUpstream(r *http.Request, body []byte, acc upstreamAccount, rest string) (*http.Response, error) {
	rewritten := false
	if isCloudflareWorkersAI(acc.BaseURL) && rest == "/chat/completions" {
		body, rewritten = normalizeCloudflareChatBody(body)
	}
	upstreamURL := acc.BaseURL + upstreamPath(acc.Kind, rest)
	if r.URL.RawQuery != "" {
		upstreamURL += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, upstreamURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	copyHeaders(req.Header, r.Header, acc.Key)
	if rewritten {
		req.Header.Del("Content-Length")
		req.ContentLength = int64(len(body))
	}
	req.Header.Del("Accept-Encoding")
	return s.client.Do(req)
}

var errorTypes = map[int]string{
	http.StatusBadRequest:            "invalid_request_error",
	http.StatusUnauthorized:          "authentication_error",
	http.StatusForbidden:             "permission_error",
	http.StatusNotFound:              "not_found_error",
	http.StatusRequestEntityTooLarge: "invalid_request_error",
}

// errorBody is the OpenAI error envelope, which SDKs know how to read.
func errorBody(code int, msg string) []byte {
	kind, ok := errorTypes[code]
	if !ok {
		kind = "api_error"
	}
	data, _ := json.Marshal(map[string]any{"error": map[string]any{"message": msg, "type": kind, "code": code}})
	return data
}

func writeGatewayJSON(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_, _ = w.Write(errorBody(code, msg))
}

func forwardResponse(w http.ResponseWriter, resp *http.Response) {
	defer resp.Body.Close()
	for k, vals := range resp.Header {
		if k == "Set-Cookie" {
			continue // a provider's cookies must not land on the Obelisk origin
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	if strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") && w.Header().Get("X-Accel-Buffering") == "" {
		// Some reverse proxies (Kong/nginx) buffer proxied bodies by default, which stalls SSE.
		w.Header().Set("X-Accel-Buffering", "no")
	}
	w.WriteHeader(resp.StatusCode)
	if strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
		_, _ = io.Copy(w, resp.Body)
		return
	}
	// Streams (SSE, audio): flush every chunk so it reaches the client as it arrives.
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

// logUpstreamAuthFailure records why a provider refused the key. The body is peeked, not consumed,
// so the client still receives it. Keys never appear in it; the account is logged by ID only.
func logUpstreamAuthFailure(resp *http.Response, acc upstreamAccount, model string) {
	head, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	resp.Body = struct {
		io.Reader
		io.Closer
	}{io.MultiReader(bytes.NewReader(head), resp.Body), resp.Body}
	log.Printf("model gateway: provider %q (%s) rejected the key for model %q: HTTP %d %s",
		acc.ID, acc.Kind, model, resp.StatusCode, strings.Join(strings.Fields(string(head)), " "))
}
