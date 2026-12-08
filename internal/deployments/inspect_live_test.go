//go:build inspectlive

package deployments

import (
	"context"
	"testing"
)

func TestInspectLiveDockerHubNginx(t *testing.T) {
	c := NewRegistryClient()
	cred := RegistryCredential{Provider: ProviderDockerHub}
	info, err := c.InspectImage(context.Background(), cred, "nginx", "latest")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("ExposedPorts=%v EnvKeys=%d", info.ExposedPorts, len(info.EnvKeys))
	if len(info.ExposedPorts) == 0 || info.ExposedPorts[0] != 80 {
		t.Fatalf("expected port 80 from nginx, got %v", info.ExposedPorts)
	}
}