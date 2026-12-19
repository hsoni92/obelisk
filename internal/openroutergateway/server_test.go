package openroutergateway

import "testing"

func TestServerHandlerDoesNotPanic(t *testing.T) {
	s := &Server{}
	if h := s.Handler(); h == nil {
		t.Fatal("Handler() returned nil")
	}
}
