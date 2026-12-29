package main

import (
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/security"
)

func main() {
	sockPath := strings.TrimSpace(os.Getenv("OBELISK_SECURITY_SOCKET"))
	if sockPath == "" {
		sockPath = security.DefaultSocketPath
	}
	if err := os.MkdirAll(filepath.Dir(sockPath), 0o750); err != nil {
		log.Fatalf("mkdir socket dir: %v", err)
	}
	_ = os.Remove(sockPath)

	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		log.Fatalf("listen unix %s: %v", sockPath, err)
	}
	if err := os.Chmod(sockPath, 0o660); err != nil {
		log.Printf("warn: chmod socket: %v", err)
	}
	defer ln.Close()

	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/action", handleAction)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	log.Printf("obelisk-securityd listening on %s", sockPath)
	if err := http.Serve(ln, mux); err != nil {
		log.Fatalf("serve: %v", err)
	}
}

func writeResp(w http.ResponseWriter, code int, resp security.HelperResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(resp)
}

func handleAction(w http.ResponseWriter, r *http.Request) {
	var req security.HelperRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeResp(w, http.StatusBadRequest, security.HelperResponse{OK: false, Error: "invalid json"})
		return
	}
	actor := strings.TrimSpace(req.Actor)
	if actor == "" {
		actor = "unknown"
	}
	log.Printf("AUDIT ts=%s actor=%q action=%q target=%q", time.Now().UTC().Format(time.RFC3339), actor, req.Action, req.Target)

	switch req.Action {
	case "unban_ip":
		ip := net.ParseIP(strings.TrimSpace(req.Target))
		if ip == nil {
			writeResp(w, http.StatusBadRequest, security.HelperResponse{OK: false, Error: "invalid IP address"})
			return
		}
		out, err := exec.Command("cscli", "decisions", "delete", "--ip", ip.String()).CombinedOutput()
		if err != nil {
			writeResp(w, http.StatusInternalServerError, security.HelperResponse{OK: false, Error: strings.TrimSpace(string(out))})
			return
		}
		writeResp(w, http.StatusOK, security.HelperResponse{OK: true, Message: "unbanned " + ip.String()})

	case "trigger_scan":
		var unit string
		switch strings.ToLower(strings.TrimSpace(req.Target)) {
		case "aide":
			unit = "obelisk-aide-check.service"
		case "lynis":
			unit = "obelisk-lynis-audit.service"
		case "trivy":
			unit = "obelisk-trivy-scan.service"
		default:
			writeResp(w, http.StatusBadRequest, security.HelperResponse{OK: false, Error: "unsupported scan target"})
			return
		}
		if out, err := exec.Command("systemctl", "start", "--no-block", unit).CombinedOutput(); err != nil {
			writeResp(w, http.StatusInternalServerError, security.HelperResponse{OK: false, Error: strings.TrimSpace(string(out))})
			return
		}
		writeResp(w, http.StatusOK, security.HelperResponse{OK: true, Message: "started " + unit})

	case "update_aide_baseline":
		out, err := exec.Command("aide", "--update").CombinedOutput()
		if err != nil {
			writeResp(w, http.StatusInternalServerError, security.HelperResponse{OK: false, Error: strings.TrimSpace(string(out))})
			return
		}
		if err := os.Rename("/var/lib/aide/aide.db.new", "/var/lib/aide/aide.db"); err != nil {
			writeResp(w, http.StatusInternalServerError, security.HelperResponse{OK: false, Error: err.Error()})
			return
		}
		writeResp(w, http.StatusOK, security.HelperResponse{OK: true, Message: "AIDE baseline updated"})

	default:
		writeResp(w, http.StatusBadRequest, security.HelperResponse{OK: false, Error: "action not allowed"})
	}
}
