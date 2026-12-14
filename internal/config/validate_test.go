package config

import (
	"testing"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func TestValidate_VPSGatewayWithoutTailscale(t *testing.T) {
	spec := obelisk.DefaultSpec("vps")
	spec.Deployment.Role = obelisk.DeploymentRoleGateway
	spec.Deployment.Tailscale.Enabled = false
	if err := Validate(&spec); err != nil {
		t.Fatalf("expected gateway without tailscale valid: %v", err)
	}
}
