package openroutergateway

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestBatchCannotSidestepKeyLimits(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.accessKeys = []gatewaykeys.AccessKey{
		{ID: "c", Value: "obk_chat", Enabled: true, AllowedCapabilities: []string{obelisk.CapabilityChat}},
		{ID: "m", Value: "obk_model", Enabled: true, AllowedModels: []string{"m"}},
	}
	for _, tc := range []struct{ token, body string }{
		{"obk_chat", `{"model":"m","endpoint":"/v1/images/generations"}`},
		{"obk_chat", `{"model":"m","endpoint":"/v1/audio/speech"}`},
		{"obk_chat", `{"model":"m","endpoint":"/v1/something-new"}`},
		// The models inside an external input file are never seen.
		{"obk_model", `{"model":"m","endpoint":"/v1/chat/completions","input":{"uri":"gs://b/f.jsonl"}}`},
		{"obk_model", `{"model":"m","endpoint":"/v1/chat/completions","input_file_id":"file-1"}`},
	} {
		if rec := post(t, s, "/v1/batches", tc.token, tc.body); rec.Code != http.StatusForbidden {
			t.Errorf("%s %s: status=%d", tc.token, tc.body, rec.Code)
		}
	}
	if len(a.take())+len(b.take()) != 0 {
		t.Fatal("refused batches reached a provider")
	}
}

func TestMultipartOnlyWhereUploadsBelong(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.accessKeys = []gatewaykeys.AccessKey{{ID: "m", Value: "obk_model", Enabled: true, AllowedModels: []string{"ok"}}}
	// Multipart ignores text before the first boundary; a lenient JSON parser reads only that.
	body := "{\"model\":\"paid\"}\r\n--x\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nok\r\n--x--\r\n"
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer obk_model")
	req.Header.Set("Content-Type", "multipart/form-data; boundary=x")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || len(a.take())+len(b.take()) != 0 {
		t.Fatalf("status=%d", rec.Code)
	}
}

func TestAnthropicStyleClientToolIsNotAHiddenModel(t *testing.T) {
	a, b := &capUpstream{}, &capUpstream{}
	s := newCapGateway(t, a, b)
	s.accessKeys = []gatewaykeys.AccessKey{{ID: "m", Value: "obk_model", Enabled: true, AllowedModels: []string{"m"}}}
	body := `{"model":"m","tools":[{"name":"f","input_schema":{"type":"object","properties":{"model":{"type":"string"}}}}]}`
	if rec := post(t, s, "/v1/messages", "obk_model", body); rec.Code != http.StatusOK {
		t.Fatalf("status=%d %s", rec.Code, rec.Body)
	}
}

func TestJobReplyWithoutBodyAndProviderCookies(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Set-Cookie", "provider=1")
		if r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer up.Close()
	s := newMultiProviderGateway([]upstreamAccount{{ID: "a", Key: "k", BaseURL: up.URL + "/v1"}})
	id := s.encodeJob(jobRef{Account: "a", ID: "b1", Key: "open", Capability: obelisk.CapabilityChat})
	if rec := do(t, s.Handler(), http.MethodDelete, "/v1/batches/"+id, "obk_open", "", false); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: status=%d %s", rec.Code, rec.Body)
	}
	if rec := post(t, s, "/v1/chat/completions", "obk_open", `{"model":"m"}`); rec.Header().Get("Set-Cookie") != "" {
		t.Fatal("provider cookie reached the client")
	}
}

// Two of three accounts serve the model; they must share its traffic evenly.
func TestDirectModelRoundRobinsOverTheProvidersThatServeIt(t *testing.T) {
	up := &capUpstream{}
	srv := httptest.NewServer(up)
	defer srv.Close()
	var accounts []upstreamAccount
	for _, id := range []string{"a", "b", "c"} {
		accounts = append(accounts, upstreamAccount{ID: id, Key: "k" + id, BaseURL: srv.URL + "/v1"})
	}
	s := newMultiProviderGateway(accounts)
	s.listings = map[string]providerListing{
		"a": {at: time.Now(), models: []listedModel{{id: "m"}}},
		"b": {at: time.Now(), models: []listedModel{{id: "other"}}},
		"c": {at: time.Now(), models: []listedModel{{id: "m"}}},
	}
	for range 6 {
		post(t, s, "/v1/chat/completions", "obk_open", `{"model":"m"}`)
	}
	count := map[string]int{}
	for _, call := range up.take() {
		count[call[:2]]++
	}
	if count["ka"] != 3 || count["kc"] != 3 {
		t.Fatalf("split=%v", count)
	}
}

func TestStaleListingIsRefreshed(t *testing.T) {
	up := &capUpstream{models: `{"data":[{"id":"new-model"}]}`}
	srv := httptest.NewServer(up)
	defer srv.Close()
	account := upstreamAccount{ID: "a", Key: "k", BaseURL: srv.URL + "/v1"}
	s := newMultiProviderGateway([]upstreamAccount{account})
	s.listings = map[string]providerListing{"a": {at: time.Now().Add(-time.Hour), models: []listedModel{{id: "old"}}}}
	s.serving([]upstreamAccount{account}, "new-model")
	for range 100 {
		s.mu.RLock()
		id := s.listings["a"].models[0].id
		s.mu.RUnlock()
		if id == "new-model" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("listing never refreshed")
}
