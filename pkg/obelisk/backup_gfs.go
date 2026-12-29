package obelisk

import "strings"

const (
	RetentionPresetLight    = "light"
	RetentionPresetStandard = "standard"
	RetentionPresetExtended = "extended"
)

// GFSSlots defines how many checkpoints to keep in each Grandfather-Father-Son tier.
type GFSSlots struct {
	Recent  int `json:"recent"`
	Daily   int `json:"daily"`
	Weekly  int `json:"weekly"`
	Monthly int `json:"monthly"`
}

// TotalApprox returns the maximum number of checkpoints retained by this slot layout.
func (s GFSSlots) TotalApprox() int {
	return s.Recent + s.Daily + s.Weekly + s.Monthly
}

// NormalizeRetentionPreset maps user input to a supported preset name, defaulting to "standard".
func NormalizeRetentionPreset(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case RetentionPresetLight:
		return RetentionPresetLight
	case RetentionPresetExtended:
		return RetentionPresetExtended
	default:
		return RetentionPresetStandard
	}
}

// IsValidRetentionPreset reports whether raw is empty or one of the supported presets.
func IsValidRetentionPreset(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", RetentionPresetLight, RetentionPresetStandard, RetentionPresetExtended:
		return true
	default:
		return false
	}
}

// GFSSlotsForPreset returns the checkpoint retention tiers for a named preset.
func GFSSlotsForPreset(preset string) GFSSlots {
	switch NormalizeRetentionPreset(preset) {
	case RetentionPresetLight:
		return GFSSlots{Recent: 2, Daily: 3, Weekly: 2, Monthly: 0}
	case RetentionPresetExtended:
		return GFSSlots{Recent: 6, Daily: 14, Weekly: 6, Monthly: 6}
	default:
		return GFSSlots{Recent: 4, Daily: 7, Weekly: 4, Monthly: 0}
	}
}
