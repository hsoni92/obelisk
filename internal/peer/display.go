package peer

import "strings"

// DisplayName returns machine_name || machine_id || peer id for UI labels.
func DisplayName(rec PeerRecord) string {
	if rec.Identity != nil {
		if n := strings.TrimSpace(rec.Identity.MachineName); n != "" {
			return n
		}
	}
	if n := strings.TrimSpace(rec.MachineID); n != "" {
		return n
	}
	return strings.TrimSpace(rec.ID)
}