package openroutergateway

import "sync"

type upstreamAccount struct {
	ID      string
	Key     string
	Label   string
	Kind    string
	BaseURL string
	Alias   string
}

// Selector round-robins across enabled accounts with upstream keys.
type Selector struct {
	mu       sync.Mutex
	next     int
	accounts []upstreamAccount
}

func NewSelector(accounts []upstreamAccount) *Selector {
	cp := make([]upstreamAccount, len(accounts))
	copy(cp, accounts)
	return &Selector{accounts: cp}
}

func (s *Selector) Len() int {
	return len(s.accounts)
}

func (s *Selector) Snapshot() []upstreamAccount {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]upstreamAccount, len(s.accounts))
	copy(out, s.accounts)
	return out
}

// RotateList returns accounts starting at the next round-robin cursor and advances it.
func (s *Selector) RotateList() []upstreamAccount {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := len(s.accounts)
	if n == 0 {
		return nil
	}
	start := s.next % n
	s.next++
	out := make([]upstreamAccount, n)
	for i := 0; i < n; i++ {
		out[i] = s.accounts[(start+i)%n]
	}
	return out
}

func (s *Selector) Next() (upstreamAccount, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.accounts) == 0 {
		return upstreamAccount{}, false
	}
	acc := s.accounts[s.next%len(s.accounts)]
	s.next++
	return acc, true
}
