package adminapi

import (
	"net/http"
	"slices"
	"strings"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/gatewaykeys"
	"github.com/hsoni92/obelisk/internal/mail"
	"github.com/hsoni92/obelisk/internal/mcpgateway"
	"github.com/hsoni92/obelisk/internal/openrouter"
)

// removeAccessKey drops the key with this id and reports whether it existed.
func removeAccessKey(keys *[]gatewaykeys.AccessKey, id string) bool {
	before := len(*keys)
	*keys = slices.DeleteFunc(*keys, func(k gatewaykeys.AccessKey) bool { return k.ID == id })
	return len(*keys) < before
}

// deleteAccessKey runs one gateway's delete. Each remove function edits its credentials file
// under that file's lock and clears any legacy single token, which would otherwise be migrated
// back into the key list once the list is empty.
func (s *Server) deleteAccessKey(w http.ResponseWriter, r *http.Request, remove func(cfg, id string) (bool, error), reload func()) {
	id := strings.TrimSpace(r.PathValue("id"))
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	found, err := remove(cfg, id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !found {
		http.NotFound(w, r)
		return
	}
	// The running gateway must stop accepting the key before we say it is gone.
	reload()
	writeJSON(w, map[string]string{"deleted": id})
}

func (s *Server) handleDeleteOpenRouterAccessKey(w http.ResponseWriter, r *http.Request) {
	s.deleteAccessKey(w, r, func(cfg, id string) (bool, error) {
		defer openrouter.LockCredentials()()
		creds, _, err := openrouter.LoadCredentials(cfg)
		if err != nil || !removeAccessKey(&creds.AccessKeys, id) {
			return false, err
		}
		creds.GatewayToken = ""
		return true, openrouter.SaveCredentials(cfg, creds)
	}, s.reloadGateway)
}

func (s *Server) handleDeleteMailAccessKey(w http.ResponseWriter, r *http.Request) {
	s.deleteAccessKey(w, r, func(cfg, id string) (bool, error) {
		defer mail.LockCredentials()()
		creds, _, err := mail.LoadCredentials(cfg)
		if err != nil || !removeAccessKey(&creds.AccessKeys, id) {
			return false, err
		}
		creds.GatewayToken = ""
		return true, mail.SaveCredentials(cfg, creds)
	}, s.reloadMailGateway)
}

func (s *Server) handleDeleteMCPAccessKey(w http.ResponseWriter, r *http.Request) {
	s.deleteAccessKey(w, r, func(cfg, id string) (bool, error) {
		defer mcpgateway.LockCredentials()()
		creds, _, err := mcpgateway.LoadCredentials(cfg)
		if err != nil || !removeAccessKey(&creds.AccessKeys, id) {
			return false, err
		}
		return true, mcpgateway.SaveCredentials(cfg, creds) // Save drops legacy tokens
	}, s.reloadMCPGateway)
}
