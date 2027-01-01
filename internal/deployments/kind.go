package deployments

import (
	"fmt"
	"regexp"
	"strings"
)

// DefaultDeploymentKind is used when kind is unset on create or in persisted state.
const DefaultDeploymentKind = "default"

var deploymentKindRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,62}$`)

// NormalizeDeploymentKind trims and lowercases; empty becomes DefaultDeploymentKind.
func NormalizeDeploymentKind(kind string) string {
	kind = strings.TrimSpace(strings.ToLower(kind))
	if kind == "" {
		return DefaultDeploymentKind
	}
	return kind
}

// ValidateDeploymentKind reports whether kind is a valid discovery grouping label.
func ValidateDeploymentKind(kind string) error {
	kind = NormalizeDeploymentKind(kind)
	if !deploymentKindRe.MatchString(kind) {
		return fmt.Errorf("kind must be 1–63 characters, start with a letter, and use only lowercase letters, digits, and hyphens")
	}
	return nil
}