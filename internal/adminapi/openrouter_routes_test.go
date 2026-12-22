package adminapi

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/openrouter"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Goes through Handler so names with ':' are checked as the browser sends them (%3A).
func TestLLMGatewayRejectsLookAlikeNames(t *testing.T) {
	s, cfg := newOpenRouterKeyTestServer(t)
	spec, err := config.Load(cfg)
	if err != nil {
		t.Fatal(err)
	}
	spec.OpenRouterGateway.Accounts = []obelisk.OpenRouterAccount{{ID: "a", Label: "Team", Enabled: true}}
	if err := config.Save(cfg, spec); err != nil {
		t.Fatal(err)
	}
	h := s.Handler()
	call := func(method, path, body string) int {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(method, "/api/v1/openrouter"+path, strings.NewReader(body)))
		return rec.Code
	}
	tiers := `"tiers":[{"targets":[{"account_id":"a","model":"m"}]}]`
	for _, tc := range []struct {
		name, method, path, body string
		want                     int
	}{
		{"route", "POST", "/routes", `{"name":"free-chat",` + tiers + `}`, 200},
		{"colon look-alike", "POST", "/routes", `{"name":"free:chat",` + tiers + `}`, 409},
		{"case look-alike", "POST", "/routes", `{"name":"Free_Chat",` + tiers + `}`, 409},
		{"colon route", "POST", "/routes", `{"name":"a:b",` + tiers + `}`, 200},
		{"edit colon route", "PUT", "/routes/a%3Ab", `{` + tiers + `}`, 200},
		{"delete colon route", "DELETE", "/routes/a%3Ab", "", 200},
		{"provider label", "POST", "/accounts", `{"label":" team ","api_key":"k2","kind":"openai_compat","base_url":"http://x/v1"}`, 409},
		{"key", "POST", "/access-keys", `{"name":"ci"}`, 200},
		{"key name", "POST", "/access-keys", `{"name":"CI"}`, 409},
	} {
		if got := call(tc.method, tc.path, tc.body); got != tc.want {
			t.Errorf("%s: status=%d want %d", tc.name, got, tc.want)
		}
	}
}

// The gateway flushes usage counts into the same file the admin handlers edit.
func TestUsageFlushDoesNotUndoKeyEdits(t *testing.T) {
	s, cfg := newOpenRouterKeyTestServer(t)
	rec := httptest.NewRecorder()
	s.handlePostOpenRouterAccessKey(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"k"}`)))
	id := decodeAccessKeyView(t, rec).AccessKey.ID

	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				_ = openrouter.RecordAccessKeyUsage(cfg, map[string]int64{id: 1})
			}
		}
	}()
	defer func() { close(stop); <-done }()
	for i := range 40 {
		name := "k" + strconv.Itoa(i)
		if rec := patchAccessKey(t, s, id, `{"name":"`+name+`"}`); rec.Code != http.StatusOK {
			t.Fatalf("patch %d: %d %s", i, rec.Code, rec.Body)
		}
		time.Sleep(time.Millisecond)
		if creds, _, err := openrouter.LoadCredentials(cfg); err != nil || creds.AccessKeys[0].Name != name {
			t.Fatalf("edit %d was undone by a usage flush: %v", i, err)
		}
	}
}

func TestProviderRenameAndKeyReplacement(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer bad" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"data":[]}`))
	}))
	defer up.Close()
	s, cfg := newOpenRouterKeyTestServer(t)
	spec, err := config.Load(cfg)
	if err != nil {
		t.Fatal(err)
	}
	spec.OpenRouterGateway.Accounts = []obelisk.OpenRouterAccount{{ID: "a", Label: "Old", Kind: obelisk.ProviderKindOpenAICompat, BaseURL: up.URL, Enabled: true}}
	if err := config.Save(cfg, spec); err != nil {
		t.Fatal(err)
	}
	patch := func(body string) int {
		req := httptest.NewRequest(http.MethodPatch, "/", strings.NewReader(body))
		req.SetPathValue("id", "a")
		rec := httptest.NewRecorder()
		s.handlePatchOpenRouterAccount(rec, req)
		return rec.Code
	}
	for _, tc := range []struct {
		body string
		want int
	}{
		{`{"label":"  "}`, http.StatusBadRequest},
		{`{"label":"Renamed","api_key":"bad"}`, http.StatusBadRequest},
		{`{"label":"New","api_key":"good-key"}`, http.StatusOK},
	} {
		if got := patch(tc.body); got != tc.want {
			t.Errorf("%s: status=%d want %d", tc.body, got, tc.want)
		}
	}
	spec, _ = config.Load(cfg)
	creds, _, _ := openrouter.LoadCredentials(cfg)
	if a := spec.OpenRouterGateway.Accounts[0]; a.Label != "New" || a.BaseURL != up.URL || creds.Accounts["a"] != "good-key" {
		t.Fatalf("account=%+v", a)
	}
}

func TestLLMRouteSaveGuardsRestrictedKeys(t *testing.T) {
	s, cfg := newOpenRouterKeyTestServer(t)
	spec, err := config.Load(cfg)
	if err != nil {
		t.Fatal(err)
	}
	spec.OpenRouterGateway.Accounts = []obelisk.OpenRouterAccount{{ID: "a", Label: "A", Enabled: true}}
	if err := config.Save(cfg, spec); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	s.handlePostOpenRouterAccessKey(rec, httptest.NewRequest(http.MethodPost, "/",
		strings.NewReader(`{"name":"ci","allowed_models":["free-chat"]}`)))

	create := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		s.handlePostLLMRoute(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		return rec
	}
	put := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPut, "/", strings.NewReader(body))
		req.SetPathValue("name", "free-chat")
		rec := httptest.NewRecorder()
		s.handlePutLLMRoute(rec, req)
		return rec
	}
	one := `"tiers":[{"targets":[{"account_id":"a","model":"m1"}]}]`
	two := `"tiers":[{"targets":[{"account_id":"a","model":"m1"}]},{"strategy":"priority","targets":[{"account_id":"a","model":"paid"}]}]`

	for name, body := range map[string]string{
		"slash in name":    `{"name":"vendor/model",` + one + `}`,
		"no targets":       `{"name":"x","tiers":[{"targets":[]}]}`,
		"unknown provider": `{"name":"x","tiers":[{"targets":[{"account_id":"zz","model":"m"}]}]}`,
	} {
		if rec := create(body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status=%d", name, rec.Code)
		}
	}
	// The key already names the route, so creating it grants targets and needs confirmation.
	if rec := create(`{"name":"free-chat",` + one + `}`); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "access_expansion") {
		t.Fatalf("create: status=%d body=%s", rec.Code, rec.Body)
	}
	if rec := create(`{"name":"free-chat","confirm_access_expansion":true,` + one + `}`); rec.Code != http.StatusOK {
		t.Fatalf("confirmed create: status=%d body=%s", rec.Code, rec.Body)
	}
	if rec := put(`{` + one + `}`); rec.Code != http.StatusOK {
		t.Fatalf("unchanged targets: status=%d body=%s", rec.Code, rec.Body)
	}
	if rec := put(`{` + two + `}`); rec.Code != http.StatusConflict {
		t.Fatalf("added target: status=%d body=%s", rec.Code, rec.Body)
	}
	spec, _ = config.Load(cfg)
	if got := spec.OpenRouterGateway.Routes; len(got) != 1 || len(got[0].Targets()) != 1 || got[0].Tiers[0].Strategy != obelisk.StrategyRoundRobin {
		t.Fatalf("routes=%+v", got)
	}
}
