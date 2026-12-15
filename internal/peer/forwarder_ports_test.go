package peer

import "testing"

func TestForwarderPortsStable(t *testing.T) {
	h1, n1 := ForwarderPorts("peer-a")
	h2, n2 := ForwarderPorts("peer-a")
	if h1 != h2 || n1 != n2 || n1 != h1+1 {
		t.Fatalf("ports %d %d %d %d", h1, n1, h2, n2)
	}
	h3, _ := ForwarderPorts("peer-b")
	if h3 == h1 {
		t.Fatalf("expected different slot for different peer")
	}
}