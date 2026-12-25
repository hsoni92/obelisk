package openroutergateway

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// capUpstream is a fake provider recording "key METHOD path body".
type capUpstream struct {
	mu     sync.Mutex
	calls  []string
	models string
	status map[string]int // by key
	reply  func(path string) (contentType, body string)
}

func (u *capUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if r.URL.Path == "/v1/models" {
		_, _ = w.Write([]byte(u.models))
		return
	}
	body, _ := io.ReadAll(r.Body)
	u.mu.Lock()
	u.calls = append(u.calls, key+" "+r.Method+" "+r.URL.Path+" "+string(body))
	code := u.status[key]
	u.mu.Unlock()
	if code != 0 {
		w.WriteHeader(code)
		_, _ = w.Write([]byte(`{"error":{"message":"this model does not support that question type"}}`))
		return
	}
	contentType, reply := "application/json", `{"ok":true,"usage":{"input_tokens":7,"cost":0.0025}}`
	if u.reply != nil {
		contentType, reply = u.reply(r.URL.Path)
	}
	w.Header().Set("Content-Type", contentType)
	_, _ = w.Write([]byte(reply))
}

func (u *capUpstream) take() []string {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := u.calls
	u.calls = nil
	return out
}

// newCapGateway has an OpenRouter account "a" and an OpenAI-compatible account "b".
func newCapGateway(t *testing.T, a, b *capUpstream) *Server {
	t.Helper()
	first, second := httptest.NewServer(a), httptest.NewServer(b)
	t.Cleanup(first.Close)
	t.Cleanup(second.Close)
	return newMultiProviderGateway([]upstreamAccount{
		{ID: "a", Alias: "a", Key: "ka", Kind: obelisk.ProviderKindOpenRouter, BaseURL: first.URL + "/v1"},
		{ID: "b", Alias: "b", Key: "kb", Kind: obelisk.ProviderKindOpenAICompat, BaseURL: second.URL + "/v1"},
	})
}

func route(name, capability string, targets ...obelisk.LLMRouteTarget) obelisk.LLMRoute {
	return obelisk.LLMRoute{Name: name, Capability: capability, Tiers: []obelisk.LLMRouteTier{{Strategy: obelisk.StrategyPriority, Targets: targets}}}
}

func post(t *testing.T, s *Server, path, token, body string) *httptest.ResponseRecorder {
	t.Helper()
	return do(t, s.Handler(), http.MethodPost, path, token, body, false)
}

func TestAdaptersAndRetrySafety(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.routes = []obelisk.LLMRoute{
		route("pics", obelisk.CapabilityImages, obelisk.LLMRouteTarget{AccountID: "a", Model: "flux"}, obelisk.LLMRouteTarget{AccountID: "b", Model: "dall-e-3"}),
		route("triage", obelisk.CapabilityDecisions, obelisk.LLMRouteTarget{AccountID: "a", Model: "jev"}, obelisk.LLMRouteTarget{AccountID: "b", Model: "clef"}),
	}

	// OpenAI's images path becomes OpenRouter's.
	post(t, s, "/v1/images/generations", "obk_open", `{"model":"pics","prompt":"x"}`)
	if got := a.take(); len(got) != 1 || !strings.HasPrefix(got[0], "ka POST /v1/images {") {
		t.Fatalf("adapter: %v", got)
	}
	// A 503 may have billed an image already, so it is not repeated; a 429 is.
	a.status = map[string]int{"ka": http.StatusServiceUnavailable}
	rec := post(t, s, "/v1/images/generations", "obk_open", `{"model":"pics"}`)
	if rec.Code != http.StatusServiceUnavailable || len(b.take()) != 0 {
		t.Fatalf("media 503: status=%d", rec.Code)
	}
	a.status = map[string]int{"ka": http.StatusTooManyRequests}
	post(t, s, "/v1/images/generations", "obk_open", `{"model":"pics"}`)
	if got := b.take(); len(got) != 1 || !strings.HasPrefix(got[0], "kb POST /v1/images/generations") {
		t.Fatalf("media 429: %v", got)
	}
	// A route moves on when the target can't do what was asked.
	a.status = map[string]int{"ka": http.StatusBadRequest}
	rec = post(t, s, "/v1/decisions", "obk_open", `{"model":"triage","state":"s"}`)
	if got := b.take(); rec.Code != http.StatusOK || len(got) != 1 || !strings.Contains(got[0], `"model":"clef"`) {
		t.Fatalf("unsupported: status=%d calls=%v", rec.Code, got)
	}
	if total := s.Metrics(24, obelisk.CapabilityDecisions).Total; total.CostUSD != 0.0025 || total.Requests != 1 {
		t.Fatalf("metrics=%+v", total)
	}
	// A route only serves its own capability.
	rec = post(t, s, "/v1/chat/completions", "obk_open", `{"model":"triage"}`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "decisions route") {
		t.Fatalf("capability mismatch: %d %s", rec.Code, rec.Body)
	}
}

func TestSpeechVoiceAndMultipartUploadThroughRoutes(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.routes = []obelisk.LLMRoute{
		route("say", obelisk.CapabilitySpeech, obelisk.LLMRouteTarget{AccountID: "a", Model: "kokoro", Voice: "af_sky"}),
		route("hear", obelisk.CapabilityTranscription, obelisk.LLMRouteTarget{AccountID: "b", Model: "whisper-1"}),
	}
	post(t, s, "/v1/audio/speech", "obk_open", `{"model":"say","input":"hi","voice":"alloy"}`)
	if got := a.take(); len(got) != 1 || !strings.Contains(got[0], `"voice":"af_sky"`) {
		t.Fatalf("voice: %v", got)
	}

	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	file, _ := w.CreateFormFile("file", "a.wav")
	_, _ = file.Write([]byte("RIFFdata"))
	_ = w.WriteField("model", "hear")
	_ = w.Close()
	req := httptest.NewRequest(http.MethodPost, "/v1/audio/transcriptions", &form)
	req.Header.Set("Authorization", "Bearer obk_open")
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	got := b.take()
	if rec.Code != http.StatusOK || len(got) != 1 || !strings.Contains(got[0], "whisper-1") ||
		!strings.Contains(got[0], "RIFFdata") || strings.Contains(got[0], "hear") {
		t.Fatalf("multipart: status=%d calls=%q", rec.Code, got)
	}
}

func TestVideoJobsStayOnTheirAccountAndKey(t *testing.T) {
	a := &capUpstream{reply: func(string) (string, string) {
		return "application/json", `{"id":"vid1","status":"pending","polling_url":"https://up/videos/vid1","unsigned_urls":["https://up/c"]}`
	}}
	b := &capUpstream{}
	s := newCapGateway(t, a, b)
	s.accessKeys = append(s.accessKeys, gatewaykeys.AccessKey{ID: "other", Value: "obk_other", Enabled: true})
	s.routes = []obelisk.LLMRoute{route("clip", obelisk.CapabilityVideo, obelisk.LLMRouteTarget{AccountID: "a", Model: "veo"})}

	rec := post(t, s, "/v1/videos", "obk_open", `{"model":"clip","prompt":"x"}`)
	var job struct {
		ID         string   `json:"id"`
		PollingURL string   `json:"polling_url"`
		URLs       []string `json:"unsigned_urls"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &job); err != nil || !strings.HasPrefix(job.ID, jobPrefix) {
		t.Fatalf("create: %s", rec.Body)
	}
	if job.PollingURL != "/ai/v1/videos/"+job.ID || job.URLs[0] != job.PollingURL+"/content?index=0" || strings.Contains(rec.Body.String(), "https://up") {
		t.Fatalf("urls not rewritten: %s", rec.Body)
	}
	a.take()
	h := s.Handler()
	for range 3 {
		do(t, h, http.MethodGet, "/v1/videos/"+job.ID, "obk_open", "", false)
	}
	if got := a.take(); len(got) != 3 || !strings.HasPrefix(got[0], "ka GET /v1/videos/vid1") || len(b.take()) != 0 {
		t.Fatalf("poll: %v", got)
	}
	for token, id := range map[string]string{"obk_other": job.ID, "obk_open": job.ID + "x"} {
		if rec := do(t, h, http.MethodGet, "/v1/videos/"+id, token, "", false); rec.Code != http.StatusNotFound {
			t.Errorf("%s: status=%d", token, rec.Code)
		}
	}
	if len(a.take()) != 0 {
		t.Fatal("refused lookups must not reach the provider")
	}
}

func TestKeyCapabilitiesAndHiddenModelFields(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.accessKeys = []gatewaykeys.AccessKey{
		{ID: "d", Value: "obk_decide", Enabled: true, AllowedCapabilities: []string{obelisk.CapabilityDecisions}},
		{ID: "m", Value: "obk_model", Enabled: true, AllowedModels: []string{"m"}},
	}
	if rec := post(t, s, "/v1/chat/completions", "obk_decide", `{"model":"m"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("capability: %d", rec.Code)
	}
	if rec := post(t, s, "/v1/decisions", "obk_decide", `{"model":"m"}`); rec.Code != http.StatusOK {
		t.Fatalf("allowed capability: %d", rec.Code)
	}
	for _, body := range []string{
		`{"model":"m","plugins":[{"id":"fusion","analysis_models":["paid"]}]}`,
		`{"model":"m","tools":[{"type":"openrouter:image_generation","parameters":{"model":"paid"}}]}`,
		`{"model":"m","fallbacks":[{"model":"paid"}]}`,
		`{"model":"m","preset":"expensive"}`,
		`{"model":"m","requests":[{"custom_id":"1","body":{"model":"paid"}}]}`,
	} {
		if rec := post(t, s, "/v1/chat/completions", "obk_model", body); rec.Code != http.StatusForbidden {
			t.Errorf("%s: status=%d", body, rec.Code)
		}
	}
	// A client's own function may have a parameter called model.
	body := `{"model":"m","tools":[{"type":"function","function":{"name":"f","parameters":{"properties":{"model":{}}}}}]}`
	if rec := post(t, s, "/v1/chat/completions", "obk_model", body); rec.Code != http.StatusOK {
		t.Fatalf("function tool: %d %s", rec.Code, rec.Body)
	}
}

func TestModelListUnionAndDirectModelRouting(t *testing.T) {
	a := &capUpstream{models: `{"data":[{"id":"x/decider","architecture":{"output_modalities":["decisions"]}},{"id":"shared"}]}`}
	b := &capUpstream{models: `[{"id":"only-b"},{"id":"shared"}]`}
	s := newCapGateway(t, a, b)
	h := s.Handler()
	list := func(query string) string {
		rec := do(t, h, http.MethodGet, "/v1/models"+query, "obk_open", "", false)
		return strings.Join(modelIDs(t, rec.Body.Bytes()), ",")
	}
	if got := list(""); got != "a/x/decider,a/shared,b/shared,b/only-b" {
		t.Fatalf("union = %q", got)
	}
	if got := list("?capability=decisions"); got != "a/x/decider" {
		t.Fatalf("filtered = %q", got)
	}
	// Only the provider that lists a model is asked for it.
	for range 3 {
		post(t, s, "/v1/chat/completions", "obk_open", `{"model":"only-b"}`)
	}
	if len(a.take()) != 0 || len(b.take()) != 3 {
		t.Fatal("direct model went to a provider without it")
	}
}
