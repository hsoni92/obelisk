package openroutergateway

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type ideUpstream struct {
	mu       sync.Mutex
	body     string
	headers  http.Header
	response string
}

func (u *ideUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	if r.Method == http.MethodGet {
		_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"vendor/model"}]}`))
		return
	}
	u.mu.Lock()
	u.body = string(raw)
	u.headers = r.Header.Clone()
	u.mu.Unlock()
	w.Header().Set("Content-Type", "text/event-stream")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, u.response)
}

func TestChatCompletionsForwardsToolsAndStreamsSSE(t *testing.T) {
	sse := "data: {\"id\":\"gen-1\",\"model\":\"vendor/model\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"read_file\",\"arguments\":\"{\\\"path\\\":\"}}]},\"finish_reason\":null}]}\n\n" +
		"data: {\"id\":\"gen-1\",\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"main.go\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n" +
		"data: [DONE]\n\n"
	up := &ideUpstream{response: sse}
	upSrv := httptest.NewServer(up)
	defer upSrv.Close()

	s := newMultiProviderGateway([]upstreamAccount{{ID: "a", Alias: "a", Key: "up", BaseURL: upSrv.URL + "/v1"}})
	s.routes = []obelisk.LLMRoute{{
		Name: "coder",
		Tiers: []obelisk.LLMRouteTier{{
			Strategy: obelisk.StrategyPriority,
			Targets:  []obelisk.LLMRouteTarget{{AccountID: "a", Model: "vendor/model"}},
		}},
	}}
	s.accessKeys = append(s.accessKeys, gatewaykeys.AccessKey{ID: "ide", Value: "obk_ide", Enabled: true})

	body := `{
		"model":"coder",
		"stream":true,
		"temperature":0.1,
		"messages":[
			{"role":"system","content":"You are a coding agent."},
			{"role":"user","content":"Read main.go"},
			{"role":"assistant","content":null,"tool_calls":[{"id":"call_0","type":"function","function":{"name":"read_file","arguments":"{\"path\":\"go.mod\"}"}}]},
			{"role":"tool","tool_call_id":"call_0","content":"module example.com/app"}
		],
		"tools":[{"type":"function","function":{"name":"read_file","description":"Read a file","parameters":{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}}}],
		"tool_choice":"auto"
	}`
	rec := do(t, s.Handler(), http.MethodPost, "/v1/chat/completions", "obk_ide", body, false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != sse {
		t.Fatalf("SSE changed:\n%s", rec.Body.String())
	}
	if rec.Header().Get("X-Accel-Buffering") != "no" {
		t.Fatalf("SSE must ask proxies not to buffer, headers=%v", rec.Header())
	}

	var sent map[string]json.RawMessage
	if err := json.Unmarshal([]byte(up.body), &sent); err != nil {
		t.Fatalf("upstream body invalid: %v\n%s", err, up.body)
	}
	var model string
	_ = json.Unmarshal(sent["model"], &model)
	if model != "vendor/model" {
		t.Fatalf("route model not rewritten: %q", model)
	}
	for _, key := range []string{"stream", "temperature", "messages", "tools", "tool_choice"} {
		if string(sent[key]) == "" {
			t.Fatalf("field %q was dropped:\n%s", key, up.body)
		}
	}
	if !strings.Contains(up.body, `"tool_call_id":"call_0"`) || !strings.Contains(up.body, `"arguments":"{\"path\":\"go.mod\"}"`) {
		t.Fatalf("tool history changed:\n%s", up.body)
	}
}
