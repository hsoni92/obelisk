package adminapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/controller"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type instanceLogTenantView struct {
	BootstrapTenant string                       `json:"bootstrap_tenant"`
	Additional      []obelisk.LogTenant          `json:"additional_tenants"`
	Tenants         []obelisk.LogTenantConnection `json:"tenants"`
}

func (s *Server) handleGetInstanceLogTenants(w http.ResponseWriter, r *http.Request) {
	inst, spec, ok := s.loadVictoriaLogsInstance(w, r)
	if !ok {
		return
	}
	writeJSON(w, instanceLogTenantResponse(spec, spec, inst))
}

func (s *Server) handlePostInstanceLogTenant(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name      string `json:"name"`
		AccountID uint32 `json:"account_id"`
		ProjectID uint32 `json:"project_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	name := strings.TrimSpace(strings.ToLower(body.Name))
	if err := obelisk.ValidateLogTenantName(name); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	inst, idx, ok := findInstanceInRequest(r, &spec)
	if !ok || !obelisk.IsVictoriaLogsEngine(inst.Type) {
		s.mu.Unlock()
		http.Error(w, "instance not found", http.StatusNotFound)
		return
	}
	for _, existing := range inst.LogTenants {
		if strings.EqualFold(existing.Name, name) {
			s.mu.Unlock()
			http.Error(w, "tenant already registered", http.StatusConflict)
			return
		}
	}
	inst.LogTenants = append(inst.LogTenants, obelisk.LogTenant{
		Name:      name,
		AccountID: body.AccountID,
		ProjectID: body.ProjectID,
	})
	spec.Instances[idx] = inst
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Unlock()
	s.recordAudit("InstanceLogTenant", "created", inst.Type+"/"+inst.ID+"/"+name)
	controller.ReconcileAsync(s.reconciler(cfg))
	writeJSON(w, map[string]any{
		"accepted": true,
		"tenant":   instanceLogTenantResponse(spec, spec, inst),
	})
}

func (s *Server) handleDeleteInstanceLogTenant(w http.ResponseWriter, r *http.Request) {
	tenantName := strings.TrimSpace(strings.ToLower(r.PathValue("tenant")))
	if tenantName == "" {
		http.Error(w, "tenant name required", http.StatusBadRequest)
		return
	}
	if tenantName == obelisk.BootstrapLogTenantName {
		http.Error(w, "cannot remove bootstrap tenant", http.StatusBadRequest)
		return
	}
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	inst, idx, ok := findInstanceInRequest(r, &spec)
	if !ok || !obelisk.IsVictoriaLogsEngine(inst.Type) {
		s.mu.Unlock()
		http.Error(w, "instance not found", http.StatusNotFound)
		return
	}
	if inst.Locked {
		s.mu.Unlock()
		writeJSONStatus(w, http.StatusConflict, map[string]string{"error": "instance_locked"})
		return
	}
	var kept []obelisk.LogTenant
	var found bool
	for _, t := range inst.LogTenants {
		if strings.EqualFold(t.Name, tenantName) {
			found = true
			continue
		}
		kept = append(kept, t)
	}
	if !found {
		s.mu.Unlock()
		http.Error(w, "tenant not registered", http.StatusNotFound)
		return
	}
	inst.LogTenants = kept
	spec.Instances[idx] = inst
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Unlock()
	s.recordAudit("InstanceLogTenant", "deleted", inst.Type+"/"+inst.ID+"/"+tenantName)
	controller.ReconcileAsync(s.reconciler(cfg))
	writeJSON(w, map[string]any{
		"accepted": true,
		"tenant":   instanceLogTenantResponse(spec, spec, inst),
	})
}

func (s *Server) loadVictoriaLogsInstance(w http.ResponseWriter, r *http.Request) (obelisk.ServiceInstance, obelisk.Spec, bool) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	spec, err := config.Load(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return obelisk.ServiceInstance{}, obelisk.Spec{}, false
	}
	inst, _, ok := findInstanceInRequest(r, &spec)
	if !ok || !obelisk.IsVictoriaLogsEngine(inst.Type) {
		http.Error(w, "victorialogs instance not found", http.StatusNotFound)
		return obelisk.ServiceInstance{}, obelisk.Spec{}, false
	}
	return inst, spec, true
}

func instanceLogTenantResponse(spec obelisk.Spec, credSpec obelisk.Spec, inst obelisk.ServiceInstance) instanceLogTenantView {
	resolvedInst := inst
	for _, in := range credSpec.Instances {
		if in.Type == inst.Type && in.ID == inst.ID {
			resolvedInst = in
			break
		}
	}
	desired := obelisk.DesiredLogTenants(resolvedInst)
	return instanceLogTenantView{
		BootstrapTenant: obelisk.BootstrapLogTenantName,
		Additional:      append([]obelisk.LogTenant(nil), resolvedInst.LogTenants...),
		Tenants:         obelisk.BuildLogTenantConnections(spec, resolvedInst, desired),
	}
}