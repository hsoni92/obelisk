package adminapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/security"
)

func secWriteJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func secWriteErr(w http.ResponseWriter, code int, msg string) {
	secWriteJSON(w, code, map[string]string{"error": msg})
}

func (s *Server) securityStore() *security.Store {
	return security.NewStore()
}

func (s *Server) securityProfileRole() (string, string) {
	profile := "vps"
	role := "standalone"
	if cfg, err := config.Load(s.ConfigPath); err == nil {
		if strings.TrimSpace(cfg.Deployment.Profile) != "" {
			profile = strings.TrimSpace(cfg.Deployment.Profile)
		}
		if strings.TrimSpace(cfg.Deployment.Role) != "" {
			role = strings.TrimSpace(cfg.Deployment.Role)
		}
	}
	return profile, role
}

func (s *Server) handleSecurityOverview(w http.ResponseWriter, r *http.Request) {
	profile, role := s.securityProfileRole()
	ov, err := s.securityStore().Overview(profile, role)
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, ov)
}

func (s *Server) handleSecurityCrowdSecDecisions(w http.ResponseWriter, r *http.Request) {
	out, err := s.securityStore().CrowdSec()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityCrowdSecUnban(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IP string `json:"ip"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.IP) == "" {
		secWriteErr(w, http.StatusBadRequest, "ip is required")
		return
	}
	resp, err := s.securityStore().CallHelper(r.Context(), security.HelperRequest{
		Action: "unban_ip",
		Target: strings.TrimSpace(body.IP),
		Actor:  r.Header.Get("X-Obelisk-Actor"),
	})
	if err != nil {
		secWriteErr(w, http.StatusBadGateway, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSecurityAIDE(w http.ResponseWriter, r *http.Request) {
	out, err := s.securityStore().AIDE()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityAIDEBaseline(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm bool `json:"confirm"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || !body.Confirm {
		secWriteErr(w, http.StatusBadRequest, "confirm=true is required to accept a new AIDE baseline")
		return
	}
	resp, err := s.securityStore().CallHelper(r.Context(), security.HelperRequest{
		Action: "update_aide_baseline",
		Actor:  r.Header.Get("X-Obelisk-Actor"),
	})
	if err != nil {
		secWriteErr(w, http.StatusBadGateway, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSecurityLynis(w http.ResponseWriter, r *http.Request) {
	out, err := s.securityStore().Lynis()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityTrivy(w http.ResponseWriter, r *http.Request) {
	out, err := s.securityStore().Trivy()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityFirewall(w http.ResponseWriter, r *http.Request) {
	profile, role := s.securityProfileRole()
	out, err := s.securityStore().Firewall(profile, role)
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityUpdates(w http.ResponseWriter, r *http.Request) {
	out, err := s.securityStore().Updates()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, out)
}

func (s *Server) handleSecurityRunScan(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Tool string `json:"tool"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		secWriteErr(w, http.StatusBadRequest, "invalid json body")
		return
	}
	tool := strings.ToLower(strings.TrimSpace(body.Tool))
	if tool != "aide" && tool != "lynis" && tool != "trivy" {
		secWriteErr(w, http.StatusBadRequest, "tool must be one of: aide, lynis, trivy")
		return
	}
	resp, err := s.securityStore().CallHelper(r.Context(), security.HelperRequest{
		Action: "trigger_scan",
		Target: tool,
		Actor:  r.Header.Get("X-Obelisk-Actor"),
	})
	if err != nil {
		secWriteErr(w, http.StatusBadGateway, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSecurityListExternalScans(w http.ResponseWriter, r *http.Request) {
	list, err := s.securityStore().ListExternalScans()
	if err != nil {
		secWriteErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	secWriteJSON(w, http.StatusOK, map[string]any{"scans": list})
}

func (s *Server) handleSecurityImportExternalScan(w http.ResponseWriter, r *http.Request) {
	var rec security.ExternalScanRecord
	if err := json.NewDecoder(r.Body).Decode(&rec); err != nil {
		secWriteErr(w, http.StatusBadRequest, "invalid json body")
		return
	}
	saved, err := s.securityStore().SaveExternalScan(rec)
	if err != nil {
		secWriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	secWriteJSON(w, http.StatusCreated, saved)
}
