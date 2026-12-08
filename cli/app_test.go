package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The Mac app's login (plan 63 phase H): app.json, written by Connect Claude Code, with HOME in a temp dir.

// appHome makes HOME a temp dir with no HELM_API_KEY, and a key file holding the fake API's key.
func appHome(t *testing.T) (home, keyFile string) {
	home = t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("HELM_API_KEY", "")
	keyFile = filepath.Join(home, "stack", "helm_api_key")
	_ = os.MkdirAll(filepath.Dir(keyFile), 0o700)
	if err := os.WriteFile(keyFile, []byte("helm_test\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return home, keyFile
}

func writeApp(t *testing.T, c map[string]string) string {
	t.Helper()
	p, _ := appConfigPath()
	_ = os.MkdirAll(filepath.Dir(p), 0o700)
	b, _ := json.Marshal(c)
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

// A TLS stack signed by its own cert: helm trusts ca_file, refreshes and saves the tokens in app.json.
func TestAppLoginOverTLS(t *testing.T) {
	home, keyFile := appHome(t)
	f := &fakeAPI{t: t, access: "at9"} // the stored at1 is stale: helm refreshes once
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	ca := filepath.Join(home, "stack", "tls_ca")
	_ = os.WriteFile(ca, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw}), 0o644)
	p := writeApp(t, map[string]string{"url": srv.URL, "api_key_file": keyFile, "ca_file": ca, "email": "a@example.com",
		"access_token": "at1", "refresh_token": "rt1"})

	var out, errb bytes.Buffer
	if code := helm([]string{"whoami"}, nil, &out, &errb, nil); code != 0 || !strings.Contains(out.String(), "a@example.com") {
		t.Fatalf("whoami: %d %s %s", code, out.String(), errb.String())
	}
	a, _ := readConfig(p)
	if f.refreshes != 1 || a.AccessToken != "at2" || a.RefreshToken != "rt2" || a.CAFile != ca || a.URL != srv.URL {
		t.Fatalf("app.json after refresh: %d %+v", f.refreshes, a)
	}
	if st, _ := os.Stat(p); st.Mode().Perm() != 0o600 {
		t.Fatalf("app.json mode %v", st.Mode())
	}
	if cp, _ := configPath(); fileExists(cp) {
		t.Fatal("config.json written")
	}

	// without ca_file the stack's cert is refused
	writeApp(t, map[string]string{"url": srv.URL, "api_key_file": keyFile, "access_token": "at2", "refresh_token": "rt2"})
	errb.Reset()
	if code := helm([]string{"whoami"}, nil, &out, &errb, nil); code != 1 || !strings.Contains(errb.String(), "certificate") {
		t.Fatalf("no ca_file: %d %s", code, errb.String())
	}
}

// helm login's config.json with tokens wins over app.json; its --api-key-file is saved absolute.
func TestConfigWinsAndKeyFileAbsolute(t *testing.T) {
	_, keyFile := appHome(t)
	f := &fakeAPI{t: t, access: "at1"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	writeApp(t, map[string]string{"url": "http://127.0.0.1:1", "api_key_file": keyFile, "access_token": "x", "refresh_token": "y"})
	t.Chdir(filepath.Dir(keyFile))
	t.Setenv("HELM_PASSWORD", "secret pass 1")
	var out, errb bytes.Buffer
	if code := helm([]string{"login", "--url", srv.URL, "--email", "a@example.com", "--api-key-file", "helm_api_key"}, nil, &out, &errb, nil); code != 0 {
		t.Fatalf("login: %d %s", code, errb.String())
	}
	c, _ := loadConfig()
	if want, _ := filepath.EvalSymlinks(keyFile); c.APIKeyFile != keyFile && c.APIKeyFile != want {
		t.Fatalf("api_key_file %q, want %q", c.APIKeyFile, keyFile)
	}
	l, err := loadLogin()
	if err != nil || l.fromApp || l.URL != srv.URL {
		t.Fatalf("login used: %+v %v", l, err)
	}
}

// helm mcp always starts; each tool answers one line when it can't reach the app or isn't signed in.
func TestMCPReasons(t *testing.T) {
	_, keyFile := appHome(t)
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	closed := "http://" + ln.Addr().String()
	ln.Close()
	for _, tc := range []struct {
		app  map[string]string
		want string
	}{
		{nil, "Not signed in: open HelmStudio → Connect Claude Code"},
		{map[string]string{"url": closed, "api_key_file": keyFile + ".gone", "access_token": "a", "refresh_token": "r"}, "API key missing"},
		{map[string]string{"url": closed, "api_key_file": keyFile, "access_token": "a", "refresh_token": "r"}, "HelmStudio app not running"},
	} {
		p, _ := appConfigPath()
		_ = os.Remove(p)
		if tc.app != nil {
			writeApp(t, tc.app)
		}
		ctx := context.Background()
		st, ct := mcp.NewInMemoryTransports()
		if _, err := newMCPServer(mcpClient()).Connect(ctx, st, nil); err != nil {
			t.Fatal(err)
		}
		cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, ct, nil)
		if err != nil {
			t.Fatal(err)
		}
		res, _ := call(t, cs, "list_workflows", map[string]any{})
		if !res.IsError || text(res) != tc.want {
			t.Errorf("%v: %v %q, want %q", tc.app, res.IsError, text(res), tc.want)
		}
		cs.Close()
	}
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// Two helm mcp (two Claude Code sessions) on one app.json: the second takes the tokens the first refreshed to, never
// sending the spent refresh token (the auth service would revoke the session).
func TestAppSharedRefresh(t *testing.T) {
	_, keyFile := appHome(t)
	f := &fakeAPI{t: t, access: "at9"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	p := writeApp(t, map[string]string{"url": srv.URL, "api_key_file": keyFile, "access_token": "at1", "refresh_token": "rt1"})
	c1, c2 := mcpClient(), mcpClient()
	if err := c1.call("GET", "/auth/me", nil, 200, nil); err != nil {
		t.Fatal(err)
	}
	if err := c2.call("GET", "/auth/me", nil, 200, nil); err != nil {
		t.Fatal(err)
	}
	a, _ := readConfig(p)
	if f.refreshes != 1 || a.RefreshToken != "rt2" || c2.token() != "at2" {
		t.Fatalf("refreshes %d, file %+v, c2 %s", f.refreshes, a, c2.token())
	}
	if m, _ := filepath.Glob(filepath.Join(filepath.Dir(p), ".helm-*")); len(m) != 0 {
		t.Fatalf("temp files left: %v", m)
	}
}

// A helm mcp that started before Connect, or whose app moved to another port, reads app.json again; a shell's
// HELM_API_KEY never goes to the app's stack.
func TestAppReload(t *testing.T) {
	_, keyFile := appHome(t)
	t.Setenv("HELM_API_KEY", "the-dev-stack-key")
	f := &fakeAPI{t: t, access: "at1"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	c := mcpClient() // no app.json yet
	if err := c.call("GET", "/auth/me", nil, 200, nil); !errors.Is(err, errNotSignedIn) {
		t.Fatalf("before Connect: %v", err)
	}
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	closed := "http://" + ln.Addr().String()
	ln.Close()
	writeApp(t, map[string]string{"url": closed, "api_key_file": keyFile, "access_token": "at1", "refresh_token": "rt1"})
	if err := c.call("GET", "/auth/me", nil, 200, nil); !errors.Is(err, errAppDown) {
		t.Fatalf("app down: %v", err)
	}
	writeApp(t, map[string]string{"url": srv.URL, "api_key_file": keyFile, "access_token": "at1", "refresh_token": "rt1"})
	if err := c.call("GET", "/auth/me", nil, 200, nil); err != nil {
		t.Fatalf("app on another port: %v", err)
	}
}

// A connection the app's port resets or closes counts as the app not running.
func TestAppGone(t *testing.T) {
	for _, err := range []error{io.EOF, io.ErrUnexpectedEOF, &net.OpError{Op: "dial", Err: errors.New("i/o timeout")}} {
		if !appGone(fmt.Errorf("Get x: %w", err)) {
			t.Errorf("%v", err)
		}
	}
	if appGone(errors.New("x509: certificate signed by unknown authority")) {
		t.Error("a certificate error")
	}
}
