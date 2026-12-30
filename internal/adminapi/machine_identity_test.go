package adminapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestMachineIdentityGetPatchAndValidation(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "obelisk.yaml")
	spec := obelisk.DefaultSpec("local")
	spec.Machine.ID = "test-machine-1"
	if err := config.Save(cfgPath, spec); err != nil {
		t.Fatalf("save spec: %v", err)
	}

	srv := &Server{ConfigPath: cfgPath}
	h := srv.Handler()

	// GET defaults display_name to machine_id when machine.name is empty.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/machine/identity", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var got machineIdentityResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal GET: %v", err)
	}
	if got.DisplayName != "test-machine-1" {
		t.Fatalf("expected fallback display_name test-machine-1, got %q", got.DisplayName)
	}
	if got.InstanceID == "" {
		t.Fatal("expected non-empty instance_id")
	}

	// PATCH valid name persists and updates display_name.
	body, _ := json.Marshal(map[string]string{"machine_name": "  prod-eu-1  "})
	req = httptest.NewRequest(http.MethodPatch, "/api/v1/machine/identity", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal PATCH: %v", err)
	}
	if got.MachineName != "prod-eu-1" || got.DisplayName != "prod-eu-1" {
		t.Fatalf("unexpected PATCH response: %+v", got)
	}

	// PATCH invalid name returns 400.
	badBody, _ := json.Marshal(map[string]string{"machine_name": "bad\nname"})
	req = httptest.NewRequest(http.MethodPatch, "/api/v1/machine/identity", bytes.NewReader(badBody))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid name, got %d", rec.Code)
	}
}

func TestBlueprintMachinesReturnsLocalEntry(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "obelisk.yaml")
	spec := obelisk.DefaultSpec("local")
	spec.Machine.ID = "local-m1"
	spec.Machine.Name = "home-lab"
	if err := config.Save(cfgPath, spec); err != nil {
		t.Fatalf("save spec: %v", err)
	}

	srv := &Server{ConfigPath: cfgPath}
	h := srv.Handler()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/blueprint/machines", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET blueprint/machines status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Machines []blueprintMachineEntry `json:"machines"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(payload.Machines) != 1 || payload.Machines[0].DisplayName != "home-lab" {
		t.Fatalf("unexpected machines payload: %+v", payload.Machines)
	}
}
