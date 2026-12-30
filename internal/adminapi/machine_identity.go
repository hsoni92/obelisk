package adminapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/internal/blueprint"
	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/peer"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type machineIdentityResponse struct {
	MachineID   string `json:"machine_id"`
	MachineName string `json:"machine_name"`
	DisplayName string `json:"display_name"`
	InstanceID  string `json:"instance_id"`
}

func (s *Server) handleGetMachineIdentity(w http.ResponseWriter, r *http.Request) {
	spec, err := config.Load(s.ConfigPath)
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSONStatus(w, http.StatusOK, machineIdentityResponse{
		MachineID:   strings.TrimSpace(spec.Machine.ID),
		MachineName: strings.TrimSpace(spec.Machine.Name),
		DisplayName: obelisk.MachineDisplayName(spec),
		InstanceID:  peer.LoadOrCreateInstanceID(),
	})
}

func (s *Server) handleUpdateMachineIdentity(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MachineName string `json:"machine_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(body.MachineName)
	if err := obelisk.ValidateMachineName(name); err != nil {
		writeJSONStatus(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	spec, err := config.Load(s.ConfigPath)
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	spec.Machine.Name = name
	if err := config.Save(s.ConfigPath, spec); err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSONStatus(w, http.StatusOK, machineIdentityResponse{
		MachineID:   strings.TrimSpace(spec.Machine.ID),
		MachineName: name,
		DisplayName: obelisk.MachineDisplayName(spec),
		InstanceID:  peer.LoadOrCreateInstanceID(),
	})
}

type blueprintMachineEntry struct {
	MachineID   string               `json:"machine_id"`
	MachineName string               `json:"machine_name,omitempty"`
	DisplayName string               `json:"display_name"`
	Branch      string               `json:"branch"`
	LeaseBranch string               `json:"lease_branch"`
	LeaseState  blueprint.LeaseState `json:"lease_state"`
	Current     bool                 `json:"current,omitempty"`
}

func (s *Server) handleBlueprintMachines(w http.ResponseWriter, r *http.Request) {
	spec, err := config.Load(s.ConfigPath)
	if err != nil {
		writeJSONStatus(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	items := []blueprintMachineEntry{}
	if id := strings.TrimSpace(spec.Machine.ID); id != "" {
		items = append(items, blueprintMachineEntry{
			MachineID:   id,
			MachineName: strings.TrimSpace(spec.Machine.Name),
			DisplayName: obelisk.MachineDisplayName(spec),
			Branch:      obelisk.EffectiveBlueprintBranch(spec),
			LeaseBranch: blueprint.LeaseBranch(id),
			LeaseState:  blueprint.LeaseStateIdle,
			Current:     true,
		})
	}
	writeJSONStatus(w, http.StatusOK, map[string]any{
		"machines": items,
	})
}
