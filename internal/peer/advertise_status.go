package peer

import (
	"sync"
	"time"
)

// AdvertiseStatus is the last outcome of a local→gateway catalog push (in-memory).
type AdvertiseStatus struct {
	OK            bool      `json:"ok"`
	LastOKAt      time.Time `json:"last_ok_at,omitempty"`
	LastAttemptAt time.Time `json:"last_attempt_at,omitempty"`
	LastError     string    `json:"last_error,omitempty"`
	// Pairing is pending, approved or denied once the gateway has answered.
	Pairing        string `json:"pairing,omitempty"`
	PairingMessage string `json:"pairing_message,omitempty"`
}

var advertiseStatusMu sync.RWMutex
var lastAdvertiseStatus AdvertiseStatus

// RecordAdvertiseAttempt stores success or failure for the admin UI.
func RecordAdvertiseAttempt(err error) {
	advertiseStatusMu.Lock()
	defer advertiseStatusMu.Unlock()
	now := time.Now().UTC()
	lastAdvertiseStatus.LastAttemptAt = now
	if err == nil {
		lastAdvertiseStatus.OK = true
		lastAdvertiseStatus.LastOKAt = now
		lastAdvertiseStatus.LastError = ""
		lastAdvertiseStatus.Pairing = PairingApproved
		lastAdvertiseStatus.PairingMessage = ""
		return
	}
	lastAdvertiseStatus.OK = false
	lastAdvertiseStatus.LastError = err.Error()
}

// GetAdvertiseStatus returns a snapshot of the local advertiser loop.
func GetAdvertiseStatus() AdvertiseStatus {
	advertiseStatusMu.RLock()
	defer advertiseStatusMu.RUnlock()
	return lastAdvertiseStatus
}

// RecordPairing stores a pending or denied answer from the gateway. The push
// itself reached the gateway, so this is not an error, but it is not OK either.
func RecordPairing(status, message string) {
	advertiseStatusMu.Lock()
	defer advertiseStatusMu.Unlock()
	lastAdvertiseStatus.LastAttemptAt = time.Now().UTC()
	lastAdvertiseStatus.OK = false
	lastAdvertiseStatus.LastError = ""
	lastAdvertiseStatus.Pairing = status
	lastAdvertiseStatus.PairingMessage = message
}

// ResetAdvertiseStatus clears state after unregistering.
func ResetAdvertiseStatus() {
	advertiseStatusMu.Lock()
	defer advertiseStatusMu.Unlock()
	lastAdvertiseStatus = AdvertiseStatus{}
}
