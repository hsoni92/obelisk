package obelisk

import (
	"fmt"
	"strings"
)

// DeploymentMemberPrefix is the prefix for deployment refs in project instance_ids.
// Local deployments use "deployment/<name>".
// Remote peer deployments use "deployment/<peerID>/<name>".
const DeploymentMemberPrefix = "deployment/"

// DeploymentMemberRef returns the stable project member ref for a deployment.
func DeploymentMemberRef(peerID, name string) string {
	name = strings.TrimSpace(name)
	peerID = strings.TrimSpace(peerID)
	if peerID != "" {
		return DeploymentMemberPrefix + peerID + "/" + name
	}
	return DeploymentMemberPrefix + name
}

// IsDeploymentMemberRef reports whether ref is a local or remote deployment member ref.
func IsDeploymentMemberRef(ref string) bool {
	ref = strings.TrimSpace(ref)
	if !strings.HasPrefix(ref, DeploymentMemberPrefix) {
		return false
	}
	rest := strings.TrimPrefix(ref, DeploymentMemberPrefix)
	return rest != "" && !strings.HasPrefix(rest, "/") && !strings.HasSuffix(rest, "/")
}

// ParseDeploymentMemberRef extracts optional peerID and name from a deployment member ref.
func ParseDeploymentMemberRef(ref string) (peerID, name string, ok bool) {
	ref = strings.TrimSpace(ref)
	if !IsDeploymentMemberRef(ref) {
		return "", "", false
	}
	rest := strings.TrimPrefix(ref, DeploymentMemberPrefix)
	if idx := strings.IndexByte(rest, '/'); idx >= 0 {
		p := strings.TrimSpace(rest[:idx])
		n := strings.TrimSpace(rest[idx+1:])
		if p == "" || n == "" || strings.Contains(n, "/") {
			return "", "", false
		}
		return p, n, true
	}
	return "", rest, true
}

// DeploymentMemberLabel returns a human-readable label for a deployment member ref.
func DeploymentMemberLabel(ref string) string {
	peerID, name, ok := ParseDeploymentMemberRef(ref)
	if !ok {
		return ref
	}
	if peerID != "" {
		return fmt.Sprintf("%s (%s)", name, peerID)
	}
	return name
}

// DeploymentDiscoveryInfo describes a deployment for project discovery output.
type DeploymentDiscoveryInfo struct {
	Ref       string
	ID        string
	Name      string
	PeerID    string
	PublicURL string
	Token     string
}

func buildDeploymentConnection(info DeploymentDiscoveryInfo) (InstanceConnection, bool) {
	url := strings.TrimSpace(info.PublicURL)
	if url == "" {
		return InstanceConnection{}, false
	}
	name := strings.TrimSpace(info.Name)
	id := strings.TrimSpace(info.ID)
	if id == "" {
		id = name
	}
	display := name
	if strings.TrimSpace(info.PeerID) != "" {
		display = fmt.Sprintf("%s (%s)", name, strings.TrimSpace(info.PeerID))
	}
	ic := InstanceConnection{
		ID:          id,
		Type:        "deployment",
		DisplayName: display,
		RouteID:     info.Ref,
		PublicPath:  url,
	}
	tok := strings.TrimSpace(info.Token)
	if tok == "" {
		ic.Use = fmt.Sprintf("# %s — auth token not configured on host\n%s", display, url)
	} else {
		ic.Use = strings.Join([]string{
			fmt.Sprintf("# %s (Bearer token)", display),
			"DEPLOYMENT_URL=" + url,
			"DEPLOYMENT_TOKEN=" + tok,
			"Authorization: Bearer " + tok,
		}, "\n")
	}
	return ic, true
}
