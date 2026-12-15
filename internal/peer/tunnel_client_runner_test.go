package peer

import (
	"context"
	"net"
	"testing"
	"time"
)

func TestSyncTunnelClientSurvivesShortAdvertiseContext(t *testing.T) {
	BindTunnelLifetime(context.Background())

	hub := NewTunnelHub(func(peerID, token string) bool {
		return peerID == "home" && token == "secret"
	})
	defer hub.Close()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, e := ln.Accept()
			if e != nil {
				return
			}
			go hub.ServeConn(c)
		}
	}()

	advCtx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	SyncTunnelClient(advCtx, "home", "secret", ln.Addr().String())

	deadline := time.Now().Add(2 * time.Second)
	for !hub.IsConnected("home") {
		if time.Now().After(deadline) {
			t.Fatal("tunnel dropped when advertise context ended")
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(100 * time.Millisecond)
	if !hub.IsConnected("home") {
		t.Fatal("tunnel should stay up after advertise ctx timeout")
	}
}