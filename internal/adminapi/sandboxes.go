package adminapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/controller"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

const sandboxNamespace = "obelisk-sandboxes"

type sandboxGuardrails struct {
	MaxConcurrent         int    `json:"max_concurrent"`
	DefaultTTLMinutes     int    `json:"default_ttl_minutes"`
	MaxTTLMinutes         int    `json:"max_ttl_minutes"`
	PoolCPULimit          string `json:"pool_cpu_limit"`
	PoolMemoryLimit       string `json:"pool_memory_limit"`
	PerSandboxCPULimit    string `json:"per_sandbox_cpu_limit"`
	PerSandboxMemoryLimit string `json:"per_sandbox_memory_limit"`
}

type sandboxItem struct {
	ID             string `json:"id"`
	Image          string `json:"image"`
	Status         string `json:"status"`
	CreatedAt      string `json:"created_at"`
	TTLMinutes     int    `json:"ttl_minutes"`
	TTLLeftSeconds int    `json:"ttl_left_seconds"`
	CPU            string `json:"cpu"`
	Memory         string `json:"memory"`
}

type sandboxPoolVitals struct {
	ActiveCount   int `json:"active_count"`
	MaxConcurrent int `json:"max_concurrent"`
}

type sandboxesResponse struct {
	Enabled    bool              `json:"enabled"`
	State      string            `json:"state,omitempty"`
	Ready      bool              `json:"ready"`
	Endpoint   string            `json:"endpoint"`
	APIKey     string            `json:"api_key"`
	Guardrails sandboxGuardrails `json:"guardrails"`
	Pool       sandboxPoolVitals `json:"pool"`
	Sandboxes  []sandboxItem     `json:"sandboxes"`
}

var currentSandboxGuardrails = defaultSandboxGuardrails()

func defaultSandboxGuardrails() sandboxGuardrails {
	return sandboxGuardrails{
		MaxConcurrent:         5,
		DefaultTTLMinutes:     10,
		MaxTTLMinutes:         60,
		PoolCPULimit:          "2",
		PoolMemoryLimit:       "3Gi",
		PerSandboxCPULimit:    "1",
		PerSandboxMemoryLimit: "1Gi",
	}
}

func findOpenSandboxInstance(spec obelisk.Spec) (obelisk.ServiceInstance, bool) {
	for _, inst := range spec.Instances {
		if inst.Type == "opensandbox" && inst.Enabled {
			return inst, true
		}
	}
	return obelisk.ServiceInstance{}, false
}

func (s *Server) handleListSandboxes(w http.ResponseWriter, r *http.Request) {
	spec, err := config.Load(config.EnsureReadablePath(s.ConfigPath))
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	inst, enabled := findOpenSandboxInstance(spec)
	g := currentSandboxGuardrails
	endpoint := ""
	apiKey := ""
	state := ""
	ready := false
	if enabled {
		endpoint = obelisk.PublicHTTPEdgeURL(inst)
		if endpoint == "" {
			endpoint = fmt.Sprintf("http://%s:8080", inst.ReleaseName())
		}
		apiKey = inst.Credentials.AccessKey
		rec := s.reconciler(config.EnsureReadablePath(s.ConfigPath))
		states := rec.ObserveServiceStates(r.Context(), spec)
		state = states[inst.StateKey()]
		if state == "" {
			state = "starting"
		}
		ready = state == "running"
	}

	items := []sandboxItem{}
	if ready {
		if listed, err := listSandboxPods(r.Context(), g.DefaultTTLMinutes); err == nil {
			items = listed
		}
	}

	writeJSON(w, sandboxesResponse{
		Enabled:    enabled,
		State:      state,
		Ready:      ready,
		Endpoint:   endpoint,
		APIKey:     apiKey,
		Guardrails: g,
		Pool: sandboxPoolVitals{
			ActiveCount:   len(items),
			MaxConcurrent: g.MaxConcurrent,
		},
		Sandboxes: items,
	})
}

func (s *Server) handleEnableSandbox(w http.ResponseWriter, r *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	var inst obelisk.ServiceInstance
	found := false
	for i := range spec.Instances {
		if spec.Instances[i].Type == "opensandbox" {
			found = true
			if spec.Instances[i].Enabled {
				inst = spec.Instances[i]
				s.mu.Unlock()
				writeJSON(w, map[string]any{"enabled": true, "id": inst.ID})
				return
			}
			spec.Instances[i].Enabled = true
			spec.Instances[i].Locked = true
			inst = spec.Instances[i]
			break
		}
	}
	if !found {
		id := obelisk.AllocateInstanceID(&spec)
		inst, err = obelisk.NewServiceInstance("opensandbox", id, "OpenSandbox")
		if err != nil {
			s.mu.Unlock()
			writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		inst.Locked = true
		spec.Instances = append(spec.Instances, inst)
	}

	obelisk.SyncLegacyServiceFlags(&spec)
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Unlock()

	s.recordAudit("Sandbox", "enabled", inst.ID)
	if eng := controller.GlobalEngine(); eng != nil {
		eng.TriggerInstance(inst.StateKey())
	} else {
		controller.ReconcileAsync(s.reconciler(cfg))
	}

	writeJSON(w, map[string]any{"enabled": true, "id": inst.ID})
}

func (s *Server) handleDisableSandbox(w http.ResponseWriter, r *http.Request) {
	cfg := config.EnsureReadablePath(s.ConfigPath)
	s.mu.Lock()
	spec, err := config.Load(cfg)
	if err != nil {
		s.mu.Unlock()
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var inst obelisk.ServiceInstance
	found := false
	for i := range spec.Instances {
		if spec.Instances[i].Type == "opensandbox" && spec.Instances[i].Enabled {
			spec.Instances[i].Enabled = false
			inst = spec.Instances[i]
			found = true
			break
		}
	}
	if !found {
		s.mu.Unlock()
		writeJSON(w, map[string]any{"enabled": false})
		return
	}
	obelisk.SyncLegacyServiceFlags(&spec)
	if err := config.Save(cfg, spec); err != nil {
		s.mu.Unlock()
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Unlock()

	// Best effort: remove running sandbox pods so nothing is left orphaned.
	_ = exec.CommandContext(r.Context(), "kubectl", "-n", sandboxNamespace, "delete", "pod", "--all", "--grace-period=0", "--force").Run()

	s.recordAudit("Sandbox", "disabled", inst.ID)
	if eng := controller.GlobalEngine(); eng != nil {
		eng.TriggerInstance(inst.StateKey())
	} else {
		controller.ReconcileAsync(s.reconciler(cfg))
	}
	writeJSON(w, map[string]any{"enabled": false, "id": inst.ID})
}

func ensureSandboxNamespace(ctx context.Context) error {
	if err := exec.CommandContext(ctx, "kubectl", "get", "namespace", sandboxNamespace).Run(); err == nil {
		return nil
	}
	out, err := exec.CommandContext(ctx, "kubectl", "create", "namespace", sandboxNamespace).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if strings.Contains(msg, "AlreadyExists") {
			return nil
		}
		return fmt.Errorf("%s", msg)
	}
	return nil
}

func (s *Server) handleCreateSandbox(w http.ResponseWriter, r *http.Request) {
	spec, err := config.Load(config.EnsureReadablePath(s.ConfigPath))
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_, enabled := findOpenSandboxInstance(spec)
	if !enabled {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": "opensandbox service is not enabled"})
		return
	}
	g := currentSandboxGuardrails

	var req struct {
		Image      string   `json:"image"`
		TTLMinutes int      `json:"ttl_minutes"`
		Command    []string `json:"command"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	image := strings.TrimSpace(req.Image)
	if image == "" {
		image = "python:3.12-slim"
	}
	ttl := req.TTLMinutes
	if ttl <= 0 {
		ttl = g.DefaultTTLMinutes
	}
	if ttl > g.MaxTTLMinutes {
		ttl = g.MaxTTLMinutes
	}

	existing, _ := listSandboxPods(r.Context(), g.DefaultTTLMinutes)
	if len(existing) >= g.MaxConcurrent {
		writeJSONStatus(w, http.StatusTooManyRequests, map[string]string{
			"error": fmt.Sprintf("max concurrent sandboxes (%d) reached", g.MaxConcurrent),
		})
		return
	}

	podName := fmt.Sprintf("sb-%d", time.Now().UnixNano()%1000000)
	args := []string{
		"-n", sandboxNamespace,
		"run", podName,
		"--image=" + image,
		"--restart=Never",
		"--labels=obelisk.io/sandbox=true,obelisk.io/ttl-minutes=" + strconv.Itoa(ttl),
	}
	if len(req.Command) > 0 {
		args = append(args, "--")
		args = append(args, req.Command...)
	} else {
		args = append(args, "--", "sleep", strconv.Itoa(ttl*60))
	}

	if err := ensureSandboxNamespace(r.Context()); err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{
			"error": fmt.Sprintf("failed to ensure sandbox namespace: %v", err),
		})
		return
	}

	out, err := exec.CommandContext(r.Context(), "kubectl", args...).CombinedOutput()
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{
			"error": fmt.Sprintf("failed to launch sandbox: %s", strings.TrimSpace(string(out))),
		})
		return
	}

	writeJSONStatus(w, http.StatusCreated, sandboxItem{
		ID:             podName,
		Image:          image,
		Status:         "Pending",
		CreatedAt:      time.Now().UTC().Format(time.RFC3339),
		TTLMinutes:     ttl,
		TTLLeftSeconds: ttl * 60,
		CPU:            g.PerSandboxCPULimit,
		Memory:         g.PerSandboxMemoryLimit,
	})
}

func (s *Server) handleDeleteSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" || !strings.HasPrefix(id, "sb-") {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": "invalid sandbox id"})
		return
	}
	out, err := exec.CommandContext(r.Context(), "kubectl", "-n", sandboxNamespace, "delete", "pod", id, "--grace-period=0", "--force").CombinedOutput()
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{
			"error": fmt.Sprintf("failed to kill sandbox: %s", strings.TrimSpace(string(out))),
		})
		return
	}
	writeJSON(w, map[string]string{"status": "deleted", "id": id})
}

func (s *Server) handleSandboxLogs(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" || !strings.HasPrefix(id, "sb-") {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": "invalid sandbox id"})
		return
	}
	out, err := exec.CommandContext(r.Context(), "kubectl", "-n", sandboxNamespace, "logs", id, "--tail=200").CombinedOutput()
	if err != nil {
		writeJSON(w, map[string]string{"id": id, "logs": strings.TrimSpace(string(out))})
		return
	}
	writeJSON(w, map[string]string{"id": id, "logs": string(out)})
}

func (s *Server) handlePatchSandboxGuardrails(w http.ResponseWriter, r *http.Request) {
	var req sandboxGuardrails
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if req.MaxConcurrent < 1 {
		req.MaxConcurrent = 1
	}
	if req.DefaultTTLMinutes < 1 {
		req.DefaultTTLMinutes = 1
	}
	if req.MaxTTLMinutes < req.DefaultTTLMinutes {
		req.MaxTTLMinutes = req.DefaultTTLMinutes
	}
	if strings.TrimSpace(req.PoolCPULimit) == "" {
		req.PoolCPULimit = currentSandboxGuardrails.PoolCPULimit
	}
	if strings.TrimSpace(req.PoolMemoryLimit) == "" {
		req.PoolMemoryLimit = currentSandboxGuardrails.PoolMemoryLimit
	}
	if strings.TrimSpace(req.PerSandboxCPULimit) == "" {
		req.PerSandboxCPULimit = currentSandboxGuardrails.PerSandboxCPULimit
	}
	if strings.TrimSpace(req.PerSandboxMemoryLimit) == "" {
		req.PerSandboxMemoryLimit = currentSandboxGuardrails.PerSandboxMemoryLimit
	}
	currentSandboxGuardrails = req
	writeJSON(w, req)
}

func listSandboxPods(ctx context.Context, defaultTTL int) ([]sandboxItem, error) {
	out, err := exec.CommandContext(ctx, "kubectl", "-n", sandboxNamespace, "get", "pods", "-l", "obelisk.io/sandbox=true", "-o", "json").Output()
	if err != nil {
		return nil, err
	}
	var podList struct {
		Items []struct {
			Metadata struct {
				Name              string            `json:"name"`
				CreationTimestamp string            `json:"creationTimestamp"`
				Labels            map[string]string `json:"labels"`
			} `json:"metadata"`
			Spec struct {
				Containers []struct {
					Image string `json:"image"`
				} `json:"containers"`
			} `json:"spec"`
			Status struct {
				Phase string `json:"phase"`
			} `json:"status"`
		} `json:"items"`
	}
	if err := json.Unmarshal(out, &podList); err != nil {
		return nil, err
	}
	items := make([]sandboxItem, 0, len(podList.Items))
	now := time.Now().UTC()
	for _, p := range podList.Items {
		img := ""
		if len(p.Spec.Containers) > 0 {
			img = p.Spec.Containers[0].Image
		}
		ttl := defaultTTL
		if v, ok := p.Metadata.Labels["obelisk.io/ttl-minutes"]; ok {
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				ttl = n
			}
		}
		ttlLeft := ttl * 60
		if t, err := time.Parse(time.RFC3339, p.Metadata.CreationTimestamp); err == nil {
			elapsed := int(now.Sub(t).Seconds())
			ttlLeft = ttl*60 - elapsed
			if ttlLeft < 0 {
				ttlLeft = 0
			}
		}
		items = append(items, sandboxItem{
			ID:             p.Metadata.Name,
			Image:          img,
			Status:         p.Status.Phase,
			CreatedAt:      p.Metadata.CreationTimestamp,
			TTLMinutes:     ttl,
			TTLLeftSeconds: ttlLeft,
		})
	}
	return items, nil
}
