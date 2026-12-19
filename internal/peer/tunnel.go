package peer

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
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

// TunnelPeerCallback runs when a peer yamux session is established or torn down.
type TunnelPeerCallback func(peerID string)

// TunnelHub runs on the gateway and manages active yamux sessions from local peers.
type TunnelHub struct {
	auth TunnelAuthFunc

	onConnect    TunnelPeerCallback
	onDisconnect TunnelPeerCallback

	mu          sync.RWMutex
	sessions    map[string]*yamux.Session
	forwarders  map[string]*tunnelForwarder
	peerPorts   map[string]forwarderPortPair
}

type forwarderPortPair struct {
	httpPort   int
	nativePort int
}

type tunnelForwarder struct {
	peerID string
	target string
	ln     net.Listener
	port   int
}

// NewTunnelHub creates a gateway-side yamux tunnel hub.
func NewTunnelHub(auth TunnelAuthFunc) *TunnelHub {
	return &TunnelHub{
		auth:       auth,
		sessions:   make(map[string]*yamux.Session),
		forwarders: make(map[string]*tunnelForwarder),
		peerPorts:  make(map[string]forwarderPortPair),
	}
}

// SetPeerCallbacks registers hooks used to refresh federation when tunnel sessions change.
func (h *TunnelHub) SetPeerCallbacks(onConnect, onDisconnect TunnelPeerCallback) {
	h.mu.Lock()
	h.onConnect = onConnect
	h.onDisconnect = onDisconnect
	h.mu.Unlock()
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
	peerID := req.PeerID
	h.sessions[peerID] = sess
	onConnect := h.onConnect
	h.mu.Unlock()
	if onConnect != nil {
		onConnect(peerID)
	}

	<-sess.CloseChan()

	h.mu.Lock()
	if cur, ok := h.sessions[peerID]; ok && cur == sess {
		delete(h.sessions, peerID)
	}
	onDisconnect := h.onDisconnect
	h.mu.Unlock()
	h.RemovePeerForwarders(peerID)
	if onDisconnect != nil {
		onDisconnect(peerID)
	}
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
	return h.EnsureForwarderOn(peerID, target, 0, "127.0.0.1")
}

// EnsureForwarderOn binds listenAddr:port (port 0 = ephemeral) and proxies to target via yamux.
func (h *TunnelHub) EnsureForwarderOn(peerID, target string, port int, listenAddr string) (int, error) {
	peerID = strings.TrimSpace(peerID)
	target = strings.TrimSpace(target)
	if peerID == "" || target == "" {
		return 0, fmt.Errorf("peer id and target required")
	}
	if listenAddr == "" {
		listenAddr = "0.0.0.0"
	}
	key := peerID + "|" + target
	h.mu.Lock()
	if fw, ok := h.forwarders[key]; ok {
		h.mu.Unlock()
		return fw.port, nil
	}
	h.mu.Unlock()

	ln, err := net.Listen("tcp", fmt.Sprintf("%s:%d", listenAddr, port))
	if err != nil {
		return 0, err
	}
	gotPort := ln.Addr().(*net.TCPAddr).Port

	h.mu.Lock()
	h.forwarders[key] = &tunnelForwarder{peerID: peerID, target: target, ln: ln, port: gotPort}
	h.mu.Unlock()

	go h.serveForwarder(ln, peerID, target)
	return gotPort, nil
}

func (h *TunnelHub) serveForwarder(ln net.Listener, peerID, target string) {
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
}

// EnsurePeerBackhaulForwarders opens stable HTTP and native forwarders for a connected peer.
func (h *TunnelHub) EnsurePeerBackhaulForwarders(rec PeerRecord) error {
	if h == nil || !h.IsConnected(rec.ID) {
		return fmt.Errorf("peer %q tunnel not connected", rec.ID)
	}
	httpPort, nativePort := ForwarderPorts(rec.ID)
	httpTarget := strings.TrimSpace(rec.HTTPBackhaulDial)
	if httpTarget == "" {
		httpTarget = HTTPBackhaulDialTarget("", rec.HTTPBackhaulPort)
	}
	nativeTarget := strings.TrimSpace(rec.NativeBackhaulDial)
	if nativeTarget == "" {
		nativeTarget = NativeBackhaulDialTarget("")
	}
	if _, err := h.EnsureForwarderOn(rec.ID, httpTarget, httpPort, "0.0.0.0"); err != nil {
		return err
	}
	if _, err := h.EnsureForwarderOn(rec.ID, nativeTarget, nativePort, "0.0.0.0"); err != nil {
		return err
	}
	h.mu.Lock()
	h.peerPorts[rec.ID] = forwarderPortPair{httpPort: httpPort, nativePort: nativePort}
	h.mu.Unlock()
	return nil
}

// HTTPForwarderPort reports the gateway listener port proxying peer HTTP backhaul.
func (h *TunnelHub) HTTPForwarderPort(peerID string) (int, bool) {
	if h == nil {
		return 0, false
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	p, ok := h.peerPorts[peerID]
	return p.httpPort, ok && p.httpPort > 0
}

// NativeForwarderPort reports the gateway listener port proxying peer native-edge backhaul.
func (h *TunnelHub) NativeForwarderPort(peerID string) (int, bool) {
	if h == nil {
		return 0, false
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	p, ok := h.peerPorts[peerID]
	return p.nativePort, ok && p.nativePort > 0
}

// RemovePeerForwarders closes forwarders owned by peerID.
func (h *TunnelHub) RemovePeerForwarders(peerID string) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for key, fw := range h.forwarders {
		if fw.peerID == peerID {
			_ = fw.ln.Close()
			delete(h.forwarders, key)
		}
	}
	delete(h.peerPorts, peerID)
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
	h.peerPorts = map[string]forwarderPortPair{}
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
		slog.Warn("tunnel stream header read failed", "component", "tunnel", "err", err)
		return
	}
	var hdr tunnelStreamHeader
	if err := json.Unmarshal(line, &hdr); err != nil || strings.TrimSpace(hdr.Target) == "" {
		slog.Warn("tunnel stream header invalid", "component", "tunnel", "err", err)
		return
	}
	targetConn, err := net.DialTimeout("tcp", hdr.Target, 5*time.Second)
	if err != nil {
		slog.Warn("tunnel stream dial failed", "component", "tunnel", "target", hdr.Target, "err", err)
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
