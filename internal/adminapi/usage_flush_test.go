package adminapi

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/mail"
	"github.com/hsoni92/obelisk/internal/mcpgateway"
)

// The mail and MCP gateways flush usage counts into the files their admin handlers edit.
func TestMailAndMCPUsageFlushDoesNotUndoKeyEdits(t *testing.T) {
	for _, gateway := range []struct {
		name        string
		post, patch func(*Server, http.ResponseWriter, *http.Request)
		record      func(string, map[string]int64) error
		keyName     func(string) (string, error)
	}{
		{
			"mail", (*Server).handlePostMailAccessKey, (*Server).handlePatchMailAccessKey, mail.RecordAccessKeyUsage,
			func(cfg string) (string, error) {
				c, _, err := mail.LoadCredentials(cfg)
				if err != nil || len(c.AccessKeys) == 0 {
					return "", err
				}
				return c.AccessKeys[0].Name, nil
			},
		},
		{
			"mcp", (*Server).handlePostMCPAccessKey, (*Server).handlePatchMCPAccessKey, mcpgateway.RecordAccessKeyUsage,
			func(cfg string) (string, error) {
				c, _, err := mcpgateway.LoadCredentials(cfg)
				if err != nil || len(c.AccessKeys) == 0 {
					return "", err
				}
				return c.AccessKeys[0].Name, nil
			},
		},
	} {
		t.Run(gateway.name, func(t *testing.T) {
			s, cfg := newOpenRouterKeyTestServer(t)
			rec := httptest.NewRecorder()
			gateway.post(s, rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"k"}`)))
			id := decodeAccessKeyView(t, rec).AccessKey.ID

			stop, done := make(chan struct{}), make(chan struct{})
			go func() {
				defer close(done)
				for {
					select {
					case <-stop:
						return
					default:
						_ = gateway.record(cfg, map[string]int64{id: 1})
					}
				}
			}()
			defer func() { close(stop); <-done }()
			for i := range 40 {
				name := "k" + strconv.Itoa(i)
				req := httptest.NewRequest(http.MethodPatch, "/", strings.NewReader(`{"name":"`+name+`"}`))
				req.SetPathValue("id", id)
				rec := httptest.NewRecorder()
				gateway.patch(s, rec, req)
				if rec.Code != http.StatusOK {
					t.Fatalf("patch %d: %d %s", i, rec.Code, rec.Body)
				}
				time.Sleep(time.Millisecond)
				if got, err := gateway.keyName(cfg); err != nil || got != name {
					t.Fatalf("edit %d was undone by a usage flush: got %q err %v", i, got, err)
				}
			}
		})
	}
}
