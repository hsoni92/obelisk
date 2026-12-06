package blueprint

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

type memRemote struct {
	mu        sync.Mutex
	files     map[string][]byte
	pushes    int
	failUntil int
}

func (m *memRemote) EnsureRepo(context.Context, string) (string, error) {
	return "octo/obelisk-appliance", nil
}

func (m *memRemote) Fetch(context.Context, string, string) (map[string][]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.files == nil {
		return nil, ErrEmptyRepo
	}
	out := map[string][]byte{}
	for k, v := range m.files {
		out[k] = append([]byte(nil), v...)
	}
	return out, nil
}

func (m *memRemote) Push(_ context.Context, _, _, _ string, files map[string][]byte) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.pushes++
	if m.pushes <= m.failUntil {
		return "", fmt.Errorf("temporary github outage")
	}
	m.files = map[string][]byte{}
	for k, v := range files {
		m.files[k] = append([]byte(nil), v...)
	}
	return fmt.Sprintf("sha%d", m.pushes), nil
}

func (m *memRemote) pushCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.pushes
}

func startSyncLoop(t *testing.T, s *Syncer) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		s.Loop(ctx)
		close(done)
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("blueprint sync loop did not exit after cancel")
		}
	})
}

func newTestSyncer(t *testing.T, remote Remote) (*Syncer, string) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "obelisk.yaml")
	spec := obelisk.DefaultSpec("vps")
	spec.Machine.ID = "obelisk-sync001"
	spec.Blueprint.GitHub.Repository = "octo/obelisk-appliance"
	spec.Blueprint.GitHub.Branch = "main"
	if err := config.SaveQuiet(path, spec); err != nil {
		t.Fatal(err)
	}
	kdf := testKDF(t)
	key, err := DeriveKey("phrase", kdf)
	if err != nil {
		t.Fatal(err)
	}
	session := &Session{}
	session.Set(key, kdf)
	s := NewSyncer(path, session, remote)
	s.Debounce = 30 * time.Millisecond
	s.Backoff = 20 * time.Millisecond
	s.MaxBackoff = 100 * time.Millisecond
	s.MinInterval = 0 // rate-limit tests set this explicitly
	return s, path
}

// pushErrRemote fails every push with err and counts attempts.
type pushErrRemote struct {
	memRemote
	err error
}

func (p *pushErrRemote) Push(context.Context, string, string, string, map[string][]byte) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pushes++
	return "", p.err
}

func TestSyncMinIntervalSpacesAutomaticPushes(t *testing.T) {
	remote := &memRemote{}
	s, _ := newTestSyncer(t, remote)
	s.MinInterval = 400 * time.Millisecond
	startSyncLoop(t, s)

	s.Enqueue()
	waitForPushes(t, remote, 1, 2*time.Second)

	// A save inside the window must not push right away.
	s.Enqueue()
	time.Sleep(150 * time.Millisecond)
	if got := remote.pushCount(); got != 1 {
		t.Fatalf("pushes inside MinInterval = %d, want 1", got)
	}
	waitForPushes(t, remote, 2, 2*time.Second)
}

func TestSyncCoalescesSavesDuringMinIntervalWindow(t *testing.T) {
	remote := &memRemote{}
	s, _ := newTestSyncer(t, remote)
	s.MinInterval = 400 * time.Millisecond
	startSyncLoop(t, s)

	s.Enqueue()
	waitForPushes(t, remote, 1, 2*time.Second)
	for i := 0; i < 20; i++ {
		s.Enqueue()
		time.Sleep(10 * time.Millisecond)
	}
	waitForPushes(t, remote, 2, 2*time.Second)
	time.Sleep(200 * time.Millisecond)
	if got := remote.pushCount(); got != 2 {
		t.Fatalf("pushes = %d, want 2 (saves during the window coalesce)", got)
	}
}

func TestSyncStopsRetryingNonRetryableErrors(t *testing.T) {
	remote := &pushErrRemote{err: &StatusError{Code: http.StatusUnprocessableEntity, Body: `{"message":"Update is not a fast forward"}`}}
	s, _ := newTestSyncer(t, remote)
	startSyncLoop(t, s)
	s.Enqueue()
	waitForPushes(t, &remote.memRemote, 1, 2*time.Second)
	time.Sleep(400 * time.Millisecond)
	if got := remote.pushCount(); got != 1 {
		t.Fatalf("pushes = %d, want 1 (422 must not be retried automatically)", got)
	}
}

func TestSyncRateLimitWaitsLongRetry(t *testing.T) {
	remote := &pushErrRemote{err: &StatusError{Code: http.StatusForbidden, Body: `{"message":"API rate limit exceeded"}`}}
	s, _ := newTestSyncer(t, remote)
	s.Backoff = 10 * time.Millisecond
	s.MaxBackoff = time.Hour
	startSyncLoop(t, s)
	s.Enqueue()
	waitForPushes(t, &remote.memRemote, 1, 2*time.Second)
	time.Sleep(300 * time.Millisecond)
	if got := remote.pushCount(); got != 1 {
		t.Fatalf("pushes = %d, want 1 (rate limit must wait MaxBackoff, not retry at Backoff)", got)
	}
}

func TestRetryDelayCapsAtMaxBackoff(t *testing.T) {
	s := &Syncer{Backoff: 5 * time.Minute, MaxBackoff: time.Hour}
	for fails, want := range map[int]time.Duration{1: 5 * time.Minute, 2: 10 * time.Minute, 4: 40 * time.Minute, 9: time.Hour} {
		s.fails = fails
		if got := s.retryDelay(errors.New("temporary")); got != want {
			t.Fatalf("fails=%d delay=%v want %v", fails, got, want)
		}
	}
}

func waitForPushes(t *testing.T, remote *memRemote, n int, within time.Duration) {
	t.Helper()
	deadline := time.Now().Add(within)
	for time.Now().Before(deadline) && remote.pushCount() < n {
		time.Sleep(10 * time.Millisecond)
	}
	if got := remote.pushCount(); got < n {
		t.Fatalf("pushes = %d, want at least %d", got, n)
	}
}

func TestSyncCoalescesSaves(t *testing.T) {
	remote := &memRemote{}
	s, _ := newTestSyncer(t, remote)
	startSyncLoop(t, s)
	for i := 0; i < 5; i++ {
		s.Enqueue()
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && remote.pushCount() < 1 {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(150 * time.Millisecond)
	if got := remote.pushCount(); got != 1 {
		t.Fatalf("pushes = %d, want 1", got)
	}
}

func TestSyncRetriesFailures(t *testing.T) {
	remote := &memRemote{failUntil: 2}
	s, _ := newTestSyncer(t, remote)
	startSyncLoop(t, s)
	s.Enqueue()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && remote.pushCount() < 3 {
		time.Sleep(20 * time.Millisecond)
	}
	if got := remote.pushCount(); got < 3 {
		t.Fatalf("pushes = %d, want at least 3", got)
	}
	if remote.files == nil {
		t.Fatal("expected a successful push to store files")
	}
}

func TestSyncRefusesRemoteGenerationAhead(t *testing.T) {
	remote := &memRemote{files: map[string][]byte{
		FileManifest: []byte(`{"blueprint_schema_version":1,"generation":9,"content_sha256":"different","machine_id":"obelisk-sync001"}`),
		FilePublic:   []byte("apiVersion: obelisk.dev/v1\n"),
		FileSecrets:  []byte("cipher"),
	}}
	s, path := newTestSyncer(t, remote)
	spec, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	spec.Blueprint.GitHub.Generation = 5
	spec.Blueprint.GitHub.LastCommitSHA = "abc"
	if err := config.SaveQuiet(path, spec); err != nil {
		t.Fatal(err)
	}
	err = s.PushNow(context.Background())
	if err != ErrImportRequired {
		t.Fatalf("err = %v", err)
	}
	if remote.pushCount() != 0 {
		t.Fatalf("pushed over a newer remote generation")
	}
}

func TestFailSkipsImportPersistWhenNeverSynced(t *testing.T) {
	s, path := newTestSyncer(t, &memRemote{})
	err := s.fail(ErrImportRequired)
	if err != ErrImportRequired {
		t.Fatalf("err = %v", err)
	}
	spec, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Blueprint.GitHub.LastPushError != "" {
		t.Fatalf("last_push_error = %q", spec.Blueprint.GitHub.LastPushError)
	}
}

func TestSyncRefusesForeignMachineWhenNeverSynced(t *testing.T) {
	remote := &memRemote{files: map[string][]byte{
		FileManifest: []byte(`{"blueprint_schema_version":1,"generation":9,"content_sha256":"different","machine_id":"obelisk-other000"}`),
		FilePublic:   []byte("apiVersion: obelisk.dev/v1\n"),
		FileSecrets:  []byte("cipher"),
	}}
	s, _ := newTestSyncer(t, remote)
	err := s.PushNow(context.Background())
	if !errors.Is(err, ErrMachineIDClobber) {
		t.Fatalf("err = %v", err)
	}
	if remote.pushCount() != 0 {
		t.Fatal("push should not run")
	}
}

func TestSyncOverwritesJunkRemoteWhenNeverSynced(t *testing.T) {
	remote := &memRemote{files: map[string][]byte{
		FileManifest: []byte(`{"blueprint_schema_version":1,"generation":9,"content_sha256":"different","machine_id":"obelisk-sync001"}`),
		FilePublic:   []byte("apiVersion: obelisk.dev/v1\n"),
		FileSecrets:  []byte("cipher"),
	}}
	s, path := newTestSyncer(t, remote)
	err := s.PushNow(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	spec, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Blueprint.GitHub.Generation != 10 {
		t.Fatalf("generation = %d", spec.Blueprint.GitHub.Generation)
	}
}

func TestSyncForcePushOverwritesRemoteAhead(t *testing.T) {
	remote := &memRemote{files: map[string][]byte{
		FileManifest: []byte(`{"blueprint_schema_version":1,"generation":105,"content_sha256":"different","machine_id":"obelisk-sync001"}`),
		FilePublic:   []byte("apiVersion: obelisk.dev/v1\n"),
		FileSecrets:  []byte("cipher"),
	}}
	s, path := newTestSyncer(t, remote)
	spec, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	spec.Blueprint.GitHub.Generation = 103
	spec.Blueprint.GitHub.LastCommitSHA = "abc"
	spec.Blueprint.GitHub.SyncStatus = obelisk.SyncFailed
	spec.Blueprint.GitHub.LastPushError = ErrImportRequired.Error()
	if err := config.SaveQuiet(path, spec); err != nil {
		t.Fatal(err)
	}
	if err := s.ForcePush(context.Background()); err != nil {
		t.Fatalf("ForcePush err = %v", err)
	}
	if remote.pushCount() != 1 {
		t.Fatalf("pushes = %d, want 1", remote.pushCount())
	}
	got, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if got.Blueprint.GitHub.Generation != 106 {
		t.Fatalf("generation = %d, want 106", got.Blueprint.GitHub.Generation)
	}
	if got.Blueprint.GitHub.SyncStatus != obelisk.SyncSynced {
		t.Fatalf("sync_status = %q, want %q", got.Blueprint.GitHub.SyncStatus, obelisk.SyncSynced)
	}
	if got.Blueprint.GitHub.LastPushError != "" {
		t.Fatalf("last_push_error = %q, want empty", got.Blueprint.GitHub.LastPushError)
	}
}

func TestImportUsesUnlockedSessionKeyWithoutPassphrase(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "obelisk.yaml")
	local := obelisk.DefaultSpec("vps")
	local.Machine.ID = "obelisk-same01"
	local.Blueprint.GitHub.Repository = "octo/obelisk-appliance"
	local.Blueprint.GitHub.Branch = "main"
	local.Blueprint.GitHub.Generation = 103
	local.Blueprint.GitHub.LastCommitSHA = "sha103"
	if err := config.SaveQuiet(path, local); err != nil {
		t.Fatal(err)
	}

	kdf := testKDF(t)
	key, err := DeriveKey("phrase", kdf)
	if err != nil {
		t.Fatal(err)
	}
	remoteSpec := local
	remoteSpec.Exposure.Funnel.RustFSS3.Enabled = true
	bundle, err := Pack(remoteSpec, Secrets{}, nil, 0, key, kdf, 105)
	if err != nil {
		t.Fatal(err)
	}

	srv := fakeGitHubContentsServer(t, bundle.Files)
	defer srv.Close()

	rt, err := NewRuntime(path, dir)
	if err != nil {
		t.Fatal(err)
	}
	rt.Git = &GitHub{
		APIBase: srv.URL,
		Client:  srv.Client(),
		Token:   func(context.Context) (string, error) { return "tok", nil },
	}
	rt.Session.Set(key, kdf)

	if err := rt.Import(context.Background(), "", "", "", ""); err != nil {
		t.Fatalf("Import err = %v", err)
	}
	got, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if got.Blueprint.GitHub.Generation != 105 {
		t.Fatalf("generation = %d, want 105", got.Blueprint.GitHub.Generation)
	}
	if !got.Exposure.Funnel.RustFSS3.Enabled {
		t.Fatal("expected imported spec change to be applied")
	}
}

func TestImportRejectsEmptyPassphraseWhenKeyDiffers(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "obelisk.yaml")
	local := obelisk.DefaultSpec("vps")
	local.Machine.ID = "obelisk-same01"
	local.Blueprint.GitHub.Repository = "octo/obelisk-appliance"
	local.Blueprint.GitHub.Branch = "main"
	if err := config.SaveQuiet(path, local); err != nil {
		t.Fatal(err)
	}

	kdf := testKDF(t)
	remoteKey, err := DeriveKey("remote-phrase", kdf)
	if err != nil {
		t.Fatal(err)
	}
	localKey, err := DeriveKey("local-phrase", kdf)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := Pack(local, Secrets{}, nil, 0, remoteKey, kdf, 105)
	if err != nil {
		t.Fatal(err)
	}

	srv := fakeGitHubContentsServer(t, bundle.Files)
	defer srv.Close()

	rt, err := NewRuntime(path, dir)
	if err != nil {
		t.Fatal(err)
	}
	rt.Git = &GitHub{
		APIBase: srv.URL,
		Client:  srv.Client(),
		Token:   func(context.Context) (string, error) { return "tok", nil },
	}
	rt.Session.Set(localKey, kdf)

	err = rt.Import(context.Background(), "", "", "", "")
	if !errors.Is(err, ErrWrongPassphrase) {
		t.Fatalf("err = %v, want ErrWrongPassphrase", err)
	}
}

func fakeGitHubContentsServer(t *testing.T, files map[string][]byte) *httptest.Server {
	t.Helper()
	const commitSHA = "aaaa0000bbbb1111cccc2222dddd3333eeee4444"
	const treeSHA = "bbbb1111cccc2222dddd3333eeee4444ffff5555"
	blobSHA := map[string]string{
		FileManifest: "c0ffee01",
		FilePublic:   "c0ffee02",
		FileSecrets:  "c0ffee03",
	}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/git/ref/heads/") {
			_ = json.NewEncoder(w).Encode(map[string]any{"object": map[string]string{"sha": commitSHA}})
			return
		}
		if r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/git/commits/"+commitSHA) {
			_ = json.NewEncoder(w).Encode(map[string]any{"tree": map[string]string{"sha": treeSHA}})
			return
		}
		if r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/git/trees/"+treeSHA) {
			var ents []map[string]string
			for path, sha := range blobSHA {
				ents = append(ents, map[string]string{"path": path, "type": "blob", "sha": sha})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"tree": ents})
			return
		}
		if r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/git/blobs/") {
			for path, sha := range blobSHA {
				if strings.HasSuffix(r.URL.Path, "/"+sha) {
					content, ok := files[path]
					if !ok {
						http.NotFound(w, r)
						return
					}
					_ = json.NewEncoder(w).Encode(map[string]string{
						"encoding": "base64",
						"content":  base64.StdEncoding.EncodeToString(content),
					})
					return
				}
			}
		}
		http.NotFound(w, r)
	}))
}
