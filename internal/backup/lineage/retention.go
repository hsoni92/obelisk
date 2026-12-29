package lineage

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// PruneReport summarizes retention dry-run or apply results.
type PruneReport struct {
	DryRun       bool     `json:"dry_run"`
	PrunedIDs    []string `json:"pruned_ids,omitempty"`
	KeptIDs      []string `json:"kept_ids,omitempty"`
	ProtectedID  string   `json:"protected_active_id,omitempty"`
	ObjectKeys   []string `json:"object_keys,omitempty"`
	ManifestKeys []string `json:"manifest_keys,omitempty"`
}

// PruneGFS applies Grandfather-Father-Son retention across all forests.
// It always protects each forest's ActiveBackupID, returns the object/manifest
// keys of newly tombstoned nodes so the caller can delete them from remote storage.
func PruneGFS(configPath string, slots obelisk.GFSSlots, dryRun bool) (PruneReport, error) {
	return PruneGFSFor(configPath, "", "", func(_, _ string) obelisk.GFSSlots { return slots }, dryRun)
}

// PruneGFSFor applies Grandfather-Father-Son retention with a per-instance slot resolver.
// When filterType and filterID are non-empty, only that instance's forest is evaluated.
func PruneGFSFor(
	configPath, filterType, filterID string,
	resolveSlots func(serviceType, instanceID string) obelisk.GFSSlots,
	dryRun bool,
) (PruneReport, error) {
	report := PruneReport{DryRun: dryRun}
	if resolveSlots == nil {
		resolveSlots = func(_, _ string) obelisk.GFSSlots {
			return obelisk.GFSSlotsForPreset(obelisk.RetentionPresetStandard)
		}
	}
	idx, err := Load(configPath)
	if err != nil {
		return report, err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	changed := false
	filterType = strings.TrimSpace(filterType)
	filterID = strings.TrimSpace(filterID)

	for key, f := range idx.Forests {
		if len(f.Nodes) == 0 {
			continue
		}
		if filterType != "" && filterID != "" && (f.ServiceType != filterType || f.InstanceID != filterID) {
			continue
		}
		slots := resolveSlots(f.ServiceType, f.InstanceID)
		type candidate struct {
			id   string
			node Node
			ts   time.Time
		}
		var cands []candidate
		for id, n := range f.Nodes {
			if n.Tombstone {
				continue
			}
			ts, err := time.Parse(time.RFC3339, strings.TrimSpace(n.CreatedAt))
			if err != nil {
				// Never silently drop a node with an unparseable timestamp.
				report.KeptIDs = append(report.KeptIDs, id)
				continue
			}
			cands = append(cands, candidate{id: id, node: n, ts: ts.UTC()})
		}
		// Newest first.
		sort.Slice(cands, func(i, j int) bool {
			if cands[i].ts.Equal(cands[j].ts) {
				return cands[i].id > cands[j].id
			}
			return cands[i].ts.After(cands[j].ts)
		})

		days := make(map[string]bool)
		weeks := make(map[string]bool)
		months := make(map[string]bool)
		recentCount := 0

		for _, c := range cands {
			keep := false
			if c.id == f.ActiveBackupID {
				report.ProtectedID = c.id
				keep = true
			}
			if recentCount < slots.Recent {
				recentCount++
				keep = true
			}
			dayKey := c.ts.Format("2006-01-02")
			if slots.Daily > 0 && !days[dayKey] && len(days) < slots.Daily {
				days[dayKey] = true
				keep = true
			}
			isoYear, isoWeek := c.ts.ISOWeek()
			weekKey := fmt.Sprintf("%04d-W%02d", isoYear, isoWeek)
			if slots.Weekly > 0 && !weeks[weekKey] && len(weeks) < slots.Weekly {
				weeks[weekKey] = true
				keep = true
			}
			monthKey := c.ts.Format("2006-01")
			if slots.Monthly > 0 && !months[monthKey] && len(months) < slots.Monthly {
				months[monthKey] = true
				keep = true
			}
			if keep {
				report.KeptIDs = append(report.KeptIDs, c.id)
				continue
			}
			report.PrunedIDs = append(report.PrunedIDs, c.id)
			if k := strings.TrimSpace(c.node.ObjectKey); k != "" {
				report.ObjectKeys = append(report.ObjectKeys, k)
			}
			if k := strings.TrimSpace(c.node.ManifestKey); k != "" {
				report.ManifestKeys = append(report.ManifestKeys, k)
			}
			if dryRun {
				continue
			}
			n := f.Nodes[c.id]
			n.Tombstone = true
			n.TombstoneAt = now
			f.Nodes[c.id] = n
			changed = true
		}
		idx.Forests[key] = f
	}
	if !dryRun && changed {
		if err := Save(configPath, idx); err != nil {
			return report, err
		}
	}
	return report, nil
}

// SweepTombstonedKeys returns object and manifest keys for all already-tombstoned nodes
// so callers can reclaim orphaned remote objects left behind by prior tombstone-only pruning.
func SweepTombstonedKeys(configPath string) (objectKeys, manifestKeys []string, err error) {
	idx, err := Load(configPath)
	if err != nil {
		return nil, nil, err
	}
	for _, f := range idx.Forests {
		for _, n := range f.Nodes {
			if !n.Tombstone {
				continue
			}
			if k := strings.TrimSpace(n.ObjectKey); k != "" {
				objectKeys = append(objectKeys, k)
			}
			if k := strings.TrimSpace(n.ManifestKey); k != "" {
				manifestKeys = append(manifestKeys, k)
			}
		}
	}
	return objectKeys, manifestKeys, nil
}

// PruneRetention tombstones nodes older than retention days, never the active pointer.
func PruneRetention(configPath string, retentionDays int, dryRun bool) (PruneReport, error) {
	report := PruneReport{DryRun: dryRun}
	if retentionDays <= 0 {
		return report, nil
	}
	idx, err := Load(configPath)
	if err != nil {
		return report, err
	}
	cutoff := time.Now().UTC().Add(-time.Duration(retentionDays) * 24 * time.Hour)
	changed := false
	for key, f := range idx.Forests {
		if f.Nodes == nil {
			continue
		}
		for id, n := range f.Nodes {
			if n.Tombstone {
				continue
			}
			if id == f.ActiveBackupID {
				report.ProtectedID = id
				continue
			}
			t, err := time.Parse(time.RFC3339, strings.TrimSpace(n.CreatedAt))
			if err != nil {
				continue
			}
			if t.After(cutoff) {
				continue
			}
			report.PrunedIDs = append(report.PrunedIDs, id)
			if k := strings.TrimSpace(n.ObjectKey); k != "" {
				report.ObjectKeys = append(report.ObjectKeys, k)
			}
			if k := strings.TrimSpace(n.ManifestKey); k != "" {
				report.ManifestKeys = append(report.ManifestKeys, k)
			}
			if dryRun {
				continue
			}
			n.Tombstone = true
			n.TombstoneAt = time.Now().UTC().Format(time.RFC3339)
			f.Nodes[id] = n
			changed = true
		}
		idx.Forests[key] = f
	}
	if !dryRun && changed {
		if err := Save(configPath, idx); err != nil {
			return report, err
		}
	}
	return report, nil
}
