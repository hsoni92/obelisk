package openroutergateway

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Video and batch jobs live on one provider account. Clients get a signed id naming that account
// and their access key, so follow-ups need no server-side state and survive restarts.

const (
	jobPrefix   = "obk-job_"
	jobKeyFile  = "model-gateway-jobs.key"
	maxJobReply = 32 << 20
	publicBase  = "/ai/v1"
)

type jobRef struct {
	Account    string `json:"a"`
	ID         string `json:"i"`
	Key        string `json:"k"`
	Capability string `json:"c"`
}

// loadJobSecret reads the signing secret from dir, creating it once. Without a dir (tests) the
// secret lasts as long as the process.
func loadJobSecret(dir string) []byte {
	secret := make([]byte, 32)
	_, _ = rand.Read(secret)
	if dir == "" {
		return secret
	}
	path := filepath.Join(dir, jobKeyFile)
	if existing, err := os.ReadFile(path); err == nil && len(existing) >= 32 {
		return existing
	}
	if err := os.MkdirAll(dir, 0o700); err == nil {
		_ = os.WriteFile(path, secret, 0o600)
	}
	return secret
}

func (s *Server) signJob(payload string) string {
	mac := hmac.New(sha256.New, s.jobSecret)
	mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)[:16])
}

func (s *Server) encodeJob(ref jobRef) string {
	data, _ := json.Marshal(ref)
	payload := base64.RawURLEncoding.EncodeToString(data)
	return jobPrefix + payload + "." + s.signJob(payload)
}

func (s *Server) decodeJob(id string) (jobRef, bool) {
	payload, sig, ok := strings.Cut(strings.TrimPrefix(id, jobPrefix), ".")
	if !strings.HasPrefix(id, jobPrefix) || !ok || !hmac.Equal([]byte(sig), []byte(s.signJob(payload))) {
		return jobRef{}, false
	}
	data, err := base64.RawURLEncoding.DecodeString(payload)
	var ref jobRef
	if err != nil || json.Unmarshal(data, &ref) != nil {
		return jobRef{}, false
	}
	return ref, true
}

// jobPath splits /videos/{id}[/tail] and /batches/{id}[/tail].
func jobPath(method, rest string) (kind, id, tail string, ok bool) {
	parts := strings.SplitN(strings.TrimPrefix(rest, "/"), "/", 3)
	if len(parts) < 2 || (parts[0] != "videos" && parts[0] != "batches") {
		return "", "", "", false
	}
	if len(parts) == 3 {
		tail = parts[2]
	}
	allowed := false
	switch method {
	case http.MethodGet:
		allowed = tail == "" || (parts[0] == "videos" && tail == "content") || (parts[0] == "batches" && tail == "results")
	case http.MethodPost:
		allowed = parts[0] == "batches" && tail == "cancel"
	case http.MethodDelete:
		allowed = parts[0] == "batches" && tail == ""
	}
	return parts[0], parts[1], tail, allowed
}

// serveJob forwards a follow-up to the account that created the job.
func (s *Server) serveJob(w http.ResponseWriter, r *http.Request, key gatewaykeys.AccessKey, accounts []upstreamAccount, kind, id, tail string) {
	ref, ok := s.decodeJob(id)
	// Someone else's job looks exactly like a missing one.
	if !ok || ref.Key != key.ID || !capabilityAllowed(key, ref.Capability) {
		writeGatewayJSON(w, http.StatusNotFound, "job not found")
		return
	}
	var acc upstreamAccount
	for _, a := range accounts {
		if a.ID == ref.Account {
			acc = a
		}
	}
	if acc.ID == "" {
		writeGatewayJSON(w, http.StatusServiceUnavailable, "the provider that runs this job is disabled or removed")
		return
	}
	rest := "/" + kind + "/" + url.PathEscape(ref.ID)
	if tail != "" {
		rest += "/" + tail
	}
	resp, err := s.doUpstream(r, nil, acc, rest)
	if err != nil {
		writeGatewayJSON(w, http.StatusBadGateway, "provider unreachable")
		return
	}
	if tail == "content" || tail == "results" || resp.StatusCode >= 300 {
		forwardResponse(w, resp)
		return
	}
	s.writeJob(w, resp, ref)
}

// writeJob relays a job object with the provider's id and URLs replaced by gateway ones.
func (s *Server) writeJob(w http.ResponseWriter, resp *http.Response, ref jobRef) {
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxJobReply))
	// Deleting or cancelling may answer with no body at all.
	if err == nil && len(bytes.TrimSpace(data)) == 0 {
		w.WriteHeader(resp.StatusCode)
		return
	}
	var doc map[string]any
	if err != nil || json.Unmarshal(data, &doc) != nil {
		writeGatewayJSON(w, http.StatusBadGateway, "unreadable job response from provider")
		return
	}
	if upstreamID, _ := doc["id"].(string); upstreamID != "" {
		ref.ID = upstreamID
	}
	if ref.ID == "" {
		writeGatewayJSON(w, http.StatusBadGateway, "provider returned no job id")
		return
	}
	id := s.encodeJob(ref)
	doc["id"] = id
	if ref.Capability == obelisk.CapabilityVideo {
		self := publicBase + "/videos/" + id
		if _, ok := doc["polling_url"]; ok {
			doc["polling_url"] = self
		}
		for _, field := range []string{"urls", "unsigned_urls"} {
			if list, ok := doc[field].([]any); ok {
				for i := range list {
					list[i] = self + "/content?index=" + itoa(i)
				}
			}
		}
	} else {
		delete(doc, "output") // points at the provider; results are served through the gateway
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_ = json.NewEncoder(w).Encode(doc)
}
