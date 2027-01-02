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

func TestCIRunnersFeatureDisabledByDefault(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := config.Save(cfg, obelisk.DefaultSpec("vps")); err != nil {
		t.Fatal(err)
	}
	s := &Server{ConfigPath: cfg}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/workflows/ci-runners", nil)
	w := httptest.NewRecorder()
	s.handleGetCIRunnersFeature(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d", w.Code)
	}
	var body ciRunnersFeatureResponse
	if err := json.NewDecoder(w.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.Enabled {
		t.Fatal("expected ci runners disabled by default")
	}
}

func TestPatchCIRunnersFeatureEnable(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")
	if err := config.Save(cfg, obelisk.DefaultSpec("vps")); err != nil {
		t.Fatal(err)
	}
	s := &Server{ConfigPath: cfg}
	body, _ := json.Marshal(map[string]bool{"enabled": true})
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/workflows/ci-runners", bytes.NewReader(body))
	w := httptest.NewRecorder()
	s.handlePatchCIRunnersFeature(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d body %s", w.Code, w.Body.String())
	}
	spec, err := config.Load(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if !spec.Workflows.CIRunners.Enabled {
		t.Fatal("expected enabled in spec")
	}
}