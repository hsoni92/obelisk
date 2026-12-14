package peer

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/hashicorp/yamux"
)

// TunnelAuthFunc validates a peer's ID and bearer token during tunnel handshake.
type TunnelAuthFunc func(peerID, token string) bool

type tunnelHandshakeReq struct {
	PeerID string `json:"peer_id"`
	Token  string `json:"token,omitempty"`
}

type tunnelHandshakeResp struct {
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

type tunnelStreamHeader struct {
	Target string `json:"target"`
}

// TunnelHub runs on the gateway and manages active yamux sessions from local peers.
type TunnelHub struct {
	auth TunnelAuthFunc

	mu         sync.RWMutex
	sessions   map[string]*yamux.Session
	forwarders map[string]*tunnelForwarder
}

type tunnelForwarder struct {
	ln   net.Listener
	port int
}

// NewTunnelHub creates a gateway-side yamux tunnel hub.
func NewTunnelHub(auth TunnelAuthFunc) *TunnelHub {
	return &TunnelHub{
		auth:       auth,
		sessions:   make(map[string]*yamux.Session),
		forwarders: make(map[string]*tunnelForwarder),
	}
}

// ListenAndServe accepts incoming peer tunnel connections (TLS if tlsCfg != nil).
func (h *TunnelHub) ListenAndServe(ctx context.Context, addr string, tlsCfg *tls.Config) error {
	var ln net.Listener
	var err error
	if tlsCfg != nil {
		ln, err = tls.Listen("tcp", addr, tlsCfg)
	} else {
		ln, err = net.Listen("tcp", addr)
	}
	if err != nil {
		return fmt.Errorf("tunnel listen %s: %w", addr, err)
	}
	defer ln.Close()

	go func() {
		<-ctx.Done()
		_ = ln.Close()
	}()

	for {
		conn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		go h.ServeConn(conn)
	}
}

// ServeConn handles a single peer connection: handshake + yamux server session.
func (h *TunnelHub) ServeConn(conn net.Conn) {
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	br := bufio.NewReader(conn)
	line, err := br.ReadBytes('\n')
	if err != nil {
		_ = conn.Close()
		return
	}
	var req tunnelHandshakeReq
	if err := json.Unmarshal(line, &req); err != nil || strings.TrimSpace(req.PeerID) == "" {
		_ = writeJSONLine(conn, tunnelHandshakeResp{OK: false, Error: "invalid handshake"})
		_ = conn.Close()
		return
	}
	if h.auth != nil && !h.auth(req.PeerID, req.Token) {
		_ = writeJSONLine(conn, tunnelHandshakeResp{OK: false, Error: "unauthorized"})
		_ = conn.Close()
		return
	}
	if err := writeJSONLine(conn, tunnelHandshakeResp{OK: true}); err != nil {
		_ = conn.Close()
		return
	}
	_ = conn.SetDeadline(time.Time{})

	cfg := yamux.DefaultConfig()
	cfg.EnableKeepAlive = true
	cfg.KeepAliveInterval = 20 * time.Second

	sess, err := yamux.Server(&bufferedConn{Conn: conn, r: br}, cfg)
	if err != nil {
		_ = conn.Close()
		return
	}

	h.mu.Lock()
	if old, ok := h.sessions[req.PeerID]; ok && old != nil {
		_ = old.Close()
	}
	h.sessions[req.PeerID] = sess
	h.mu.Unlock()

	<-sess.CloseChan()

	h.mu.Lock()
	if cur, ok := h.sessions[req.PeerID]; ok && cur == sess {
		delete(h.sessions, req.PeerID)
	}
	h.mu.Unlock()
}

// IsConnected reports whether a peer currently has an active yamux session.
func (h *TunnelHub) IsConnected(peerID string) bool {
	h.mu.RLock()
	sess, ok := h.sessions[peerID]
	h.mu.RUnlock()
	return ok && sess != nil && !sess.IsClosed()
}

// OpenStream opens a multiplexed stream to peerID and instructs it to dial target.
func (h *TunnelHub) OpenStream(peerID, target string) (net.Conn, error) {
	h.mu.RLock()
	sess, ok := h.sessions[peerID]
	h.mu.RUnlock()
	if !ok || sess == nil || sess.IsClosed() {
		return nil, fmt.Errorf("peer %q tunnel not connected", peerID)
	}
	stream, err := sess.Open()
	if err != nil {
		return nil, fmt.Errorf("open stream to %q: %w", peerID, err)
	}
	if err := writeJSONLine(stream, tunnelStreamHeader{Target: target}); err != nil {
		_ = stream.Close()
		return nil, fmt.Errorf("write stream header: %w", err)
	}
	return stream, nil
}

// EnsureForwarder binds a local loopback port on the gateway that forwards to (peerID, target).
func (h *TunnelHub) EnsureForwarder(peerID, target string) (int, error) {
	key := peerID + "|" + target
	h.mu.Lock()
	if fw, ok := h.forwarders[key]; ok {
		h.mu.Unlock()
		return fw.port, nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		h.mu.Unlock()
		return 0, err
	}
	port := ln.Addr().(*net.TCPAddr).Port
	h.forwarders[key] = &tunnelForwarder{ln: ln, port: port}
	h.mu.Unlock()

	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func(client net.Conn) {
				defer client.Close()
				stream, err := h.OpenStream(peerID, target)
				if err != nil {
					return
				}
				defer stream.Close()
				bridgeConns(client, stream)
			}(c)
		}
	}()

	return port, nil
}

// Close closes all active sessions and forwarders.
func (h *TunnelHub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for id, sess := range h.sessions {
		if sess != nil {
			_ = sess.Close()
		}
		delete(h.sessions, id)
	}
	for k, fw := range h.forwarders {
		_ = fw.ln.Close()
		delete(h.forwarders, k)
	}
}

// TunnelClient runs on a local Obelisk and maintains an outbound yamux session to the gateway.
type TunnelClient struct {
	PeerID      string
	Token       string
	GatewayAddr string
	TLSConfig   *tls.Config
}

// NewTunnelClient creates a local-side yamux tunnel client.
func NewTunnelClient(peerID, token, gatewayAddr string, tlsCfg *tls.Config) *TunnelClient {
	return &TunnelClient{
		PeerID:      peerID,
		Token:       token,
		GatewayAddr: gatewayAddr,
		TLSConfig:   tlsCfg,
	}
}

// Run connects to the gateway and reconnects with backoff until ctx is cancelled.
func (c *TunnelClient) Run(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		err := c.DialOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		_ = err
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 30*time.Second {
			backoff *= 2
		}
	}
}

// DialOnce establishes one tunnel session and serves incoming streams until it closes.
func (c *TunnelClient) DialOnce(ctx context.Context) error {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	var err error
	if c.TLSConfig != nil {
		conn, err = tls.DialWithDialer(dialer, "tcp", c.GatewayAddr, c.TLSConfig)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", c.GatewayAddr)
	}
	if err != nil {
		return err
	}
	defer conn.Close()

	if err := writeJSONLine(conn, tunnelHandshakeReq{PeerID: c.PeerID, Token: c.Token}); err != nil {
		return err
	}
	br := bufio.NewReader(conn)
	line, err := br.ReadBytes('\n')
	if err != nil {
		return err
	}
	var resp tunnelHandshakeResp
	if err := json.Unmarshal(line, &resp); err != nil {
		return err
	}
	if !resp.OK {
		return errors.New("tunnel handshake rejected: " + resp.Error)
	}

	cfg := yamux.DefaultConfig()
	cfg.EnableKeepAlive = true
	cfg.KeepAliveInterval = 20 * time.Second

	sess, err := yamux.Client(&bufferedConn{Conn: conn, r: br}, cfg)
	if err != nil {
		return err
	}
	defer sess.Close()

	go func() {
		<-ctx.Done()
		_ = sess.Close()
	}()

	for {
		stream, err := sess.Accept()
		if err != nil {
			return err
		}
		go handleLocalTunnelStream(stream)
	}
}

func handleLocalTunnelStream(stream net.Conn) {
	defer stream.Close()
	br := bufio.NewReader(stream)
	line, err := br.ReadBytes('\n')
	if err != nil {
		return
	}
	var hdr tunnelStreamHeader
	if err := json.Unmarshal(line, &hdr); err != nil || strings.TrimSpace(hdr.Target) == "" {
		return
	}
	targetConn, err := net.DialTimeout("tcp", hdr.Target, 5*time.Second)
	if err != nil {
		return
	}
	defer targetConn.Close()
	bridgeConns(&bufferedConn{Conn: stream, r: br}, targetConn)
}

func bridgeConns(a, b net.Conn) {
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(a, b)
		if tc, ok := a.(interface{ CloseWrite() error }); ok {
			_ = tc.CloseWrite()
		}
	}()
	go func() {
		defer wg.Done()
		_, _ = io.Copy(b, a)
		if tc, ok := b.(interface{ CloseWrite() error }); ok {
			_ = tc.CloseWrite()
		}
	}()
	wg.Wait()
}

func writeJSONLine(w io.Writer, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	b = append(b, '\n')
	_, err = w.Write(b)
	return err
}

type bufferedConn struct {
	net.Conn
	r *bufio.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) {
	return b.r.Read(p)
}
