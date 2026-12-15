package peer

import (
	"hash/crc32"
)

const (
	forwarderPortBase = 29000
	forwarderSlots    = 50
)

// ForwarderPorts returns stable local gateway listener ports for one peer's HTTP and native forwarders.
func ForwarderPorts(peerID string) (httpPort, nativePort int) {
	slot := int(crc32.ChecksumIEEE([]byte(peerID)) % forwarderSlots)
	httpPort = forwarderPortBase + slot*2
	nativePort = httpPort + 1
	return httpPort, nativePort
}