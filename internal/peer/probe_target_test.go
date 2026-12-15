package peer

import "testing"

func TestGatewayCanProbeHost(t *testing.T) {
	cases := []struct {
		host string
		want bool
	}{
		{"", false},
		{"100.76.4.29", true},
		{"dell-optiplex.tail020282.ts.net", true},
		{"dell-optiplex.tail020282.ts.net.", true},
		{"obelisk-controller-58df65987b-cbdqr", false},
		{"obelisk-controller.default.svc.cluster.local", false},
		{"my-host", true},
	}
	for _, c := range cases {
		if got := GatewayCanProbeHost(c.host); got != c.want {
			t.Errorf("GatewayCanProbeHost(%q) = %v want %v", c.host, got, c.want)
		}
	}
}