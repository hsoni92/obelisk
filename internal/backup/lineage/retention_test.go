package lineage

import (
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestPruneGFSKeepsTiersAndProtectsActive(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")

	base := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	idx := Index{
		Version: 1,
		Forests: map[string]Forest{},
	}
	nodes := map[string]Node{}
	// Create 12 daily backups (newest first conceptually) + 1 extra on day 0.
	for i := 0; i < 12; i++ {
		id := fmt.Sprintf("bk-%02d", i)
		ts := base.Add(-time.Duration(i) * 24 * time.Hour)
		nodes[id] = Node{
			ID:          id,
			CreatedAt:   ts.Format(time.RFC3339),
			ObjectKey:   "data/postgres/app/" + id + ".dump",
			ManifestKey: "data/postgres/app/" + id + ".manifest.json",
		}
	}
	// Very old backup that is the active pointer — must stay protected.
	oldActive := "bk-active-old"
	nodes[oldActive] = Node{
		ID:          oldActive,
		CreatedAt:   base.Add(-120 * 24 * time.Hour).Format(time.RFC3339),
		ObjectKey:   "data/postgres/app/" + oldActive + ".dump",
		ManifestKey: "data/postgres/app/" + oldActive + ".manifest.json",
	}

	idx.Forests["postgres/app"] = Forest{
		ServiceType:    "postgres",
		InstanceID:     "app",
		ActiveBackupID: oldActive,
		Nodes:          nodes,
	}
	if err := Save(cfg, idx); err != nil {
		t.Fatalf("save index: %v", err)
	}

	slots := obelisk.GFSSlots{Recent: 2, Daily: 3, Weekly: 2, Monthly: 0}
	dry, err := PruneGFS(cfg, slots, true)
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if dry.ProtectedID != oldActive {
		t.Fatalf("expected protected active id %s, got %s", oldActive, dry.ProtectedID)
	}
	if len(dry.PrunedIDs) == 0 || len(dry.ObjectKeys) != len(dry.PrunedIDs) {
		t.Fatalf("unexpected dry run report: %+v", dry)
	}

	applied, err := PruneGFS(cfg, slots, false)
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	if len(applied.PrunedIDs) != len(dry.PrunedIDs) {
		t.Fatalf("apply pruned count %d != dry run %d", len(applied.PrunedIDs), len(dry.PrunedIDs))
	}

	loaded, err := Load(cfg)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	f := loaded.Forests["postgres/app"]
	if f.Nodes[oldActive].Tombstone {
		t.Fatalf("active node must never be tombstoned")
	}

	objKeys, manKeys, err := SweepTombstonedKeys(cfg)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if len(objKeys) != len(applied.PrunedIDs) || len(manKeys) != len(applied.PrunedIDs) {
		t.Fatalf("expected %d swept keys, got obj=%d man=%d", len(applied.PrunedIDs), len(objKeys), len(manKeys))
	}
}

func TestPruneGFSForScopesToTargetInstance(t *testing.T) {
	dir := t.TempDir()
	cfg := filepath.Join(dir, "obelisk.yaml")

	base := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	makeNodes := func(prefix string, count int) map[string]Node {
		m := make(map[string]Node, count)
		for i := 0; i < count; i++ {
			id := fmt.Sprintf("%s-%02d", prefix, i)
			m[id] = Node{
				ID:        id,
				CreatedAt: base.Add(-time.Duration(i) * 24 * time.Hour).Format(time.RFC3339),
				ObjectKey: "data/" + prefix + "/" + id + ".dump",
			}
		}
		return m
	}

	idx := Index{
		Version: 1,
		Forests: map[string]Forest{
			"postgres/light-db":    {ServiceType: "postgres", InstanceID: "light-db", Nodes: makeNodes("light", 10)},
			"postgres/extended-db": {ServiceType: "postgres", InstanceID: "extended-db", Nodes: makeNodes("ext", 10)},
		},
	}
	if err := Save(cfg, idx); err != nil {
		t.Fatalf("save: %v", err)
	}

	report, err := PruneGFSFor(cfg, "postgres", "light-db", func(_, id string) obelisk.GFSSlots {
		if id == "light-db" {
			return obelisk.GFSSlots{Recent: 2}
		}
		return obelisk.GFSSlots{Recent: 100}
	}, false)
	if err != nil {
		t.Fatalf("prune scoped: %v", err)
	}
	if len(report.PrunedIDs) != 8 {
		t.Fatalf("expected 8 pruned from light-db, got %d (%v)", len(report.PrunedIDs), report.PrunedIDs)
	}

	reloaded, err := Load(cfg)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	for id, n := range reloaded.Forests["postgres/extended-db"].Nodes {
		if n.Tombstone {
			t.Fatalf("extended-db node %s must not be touched by scoped prune", id)
		}
	}
}
