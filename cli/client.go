package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// apiTimeout bounds one plain API call (send, answer, decode): a healthy API answers in well under a second, but a
// complete can check a large file first (a LoRA's hash). Event streams and file transfers are not cut by it: they
// run under their caller's ctx (helm mcp: the tool call, which the client's cancel ends).
var apiTimeout = 2 * time.Minute

// config is ~/.config/helm/config.json (0600), or app.json, which the Mac app's Connect Claude Code writes (plan 63
// phase H). The API key itself is never stored: it comes from HELM_API_KEY or the file at APIKeyFile. CAFile, when set,
// is trusted besides the system's roots (the app's stack signs its own https cert).
type config struct {
	URL          string `json:"url"`
	APIKeyFile   string `json:"api_key_file,omitempty"`
	CAFile       string `json:"ca_file,omitempty"`
	Email        string `json:"email,omitempty"`
	AccessToken  string `json:"access_token,omitempty"`
	RefreshToken string `json:"refresh_token,omitempty"`
	fromApp      bool   // read from app.json: tokens are saved back there, and errors name the app
}

// The one-line answers when helm can't use the Mac app's login (helm mcp's tools answer them).
var (
	errNotSignedIn = errors.New("Not signed in: open HelmStudio → Connect Claude Code")
	errAppDown     = errors.New("HelmStudio app not running")
	errNoKey       = errors.New("API key missing")
)

func helmDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".config", "helm"), nil
}

func configPath() (string, error) {
	d, err := helmDir()
	return filepath.Join(d, "config.json"), err
}

func appConfigPath() (string, error) {
	d, err := helmDir()
	return filepath.Join(d, "app.json"), err
}

func readConfig(p string) (config, error) {
	var c config
	b, err := os.ReadFile(p)
	if err != nil {
		return c, err
	}
	return c, json.Unmarshal(b, &c)
}

func loadConfig() (config, error) {
	p, err := configPath()
	if err != nil {
		return config{}, err
	}
	c, err := readConfig(p)
	if errors.Is(err, os.ErrNotExist) {
		return c, errors.New("not logged in: run helm login")
	}
	return c, err
}

// loadLogin is the login helm uses: config.json with tokens (helm login; the dev stack keeps working), else the Mac
// app's app.json, else errNotSignedIn.
func loadLogin() (config, error) {
	c, err := loadConfig()
	if err == nil && c.AccessToken != "" {
		return c, nil
	}
	p, err := appConfigPath()
	if err != nil {
		return config{}, err
	}
	a, err := readConfig(p)
	if errors.Is(err, os.ErrNotExist) || (err == nil && a.AccessToken == "") {
		return config{}, errNotSignedIn
	}
	a.fromApp = true
	return a, err
}

func saveConfig(c config) error {
	p, err := configPath()
	if c.fromApp {
		p, err = appConfigPath()
	}
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	// a whole new file put in place: another helm (a second Claude Code session) never reads half of one
	tmp, err := os.CreateTemp(filepath.Dir(p), ".helm-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // gone after the rename
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), p)
}

// loginPath is the file c's login came from: app.json or config.json.
func loginPath(c config) (string, error) {
	if c.fromApp {
		return appConfigPath()
	}
	return configPath()
}

// lockLogin holds an exclusive lock (flock on <file>.lock) on the login file while one helm refreshes its tokens: each
// helm mcp (one per Claude Code session) shares the session, and a refresh token is spent once.
func lockLogin(c config) (unlock func(), err error) {
	p, err := loginPath(c)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(p+".lock", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX); err != nil {
		f.Close()
		return nil, err
	}
	return func() { _ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN); f.Close() }, nil
}

// apiKey is HELM_API_KEY, else the contents of the configured key file. For app.json it is always its key file: a
// shell's HELM_API_KEY (the dev stack's) would be refused by the app's stack.
func apiKey(c config) (string, error) {
	if k := os.Getenv("HELM_API_KEY"); k != "" && !c.fromApp {
		return k, nil
	}
	if c.APIKeyFile == "" {
		if c.fromApp {
			return "", errNoKey
		}
		return "", errors.New("no API key: set HELM_API_KEY or pass --api-key-file to helm login")
	}
	b, err := os.ReadFile(c.APIKeyFile)
	if err != nil {
		if c.fromApp {
			return "", errNoKey
		}
		return "", fmt.Errorf("read API key: %w", err)
	}
	return strings.TrimSpace(string(b)), nil
}

// dialTimeout bounds a connect: the studio is local or near, so a stack that is gone answers fast, not at apiTimeout.
const dialTimeout = 5 * time.Second

func transport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DialContext = (&net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}).DialContext
	return t
}

// httpClient trusts caFile's certificates besides the system's.
func httpClient(caFile string) (*http.Client, error) {
	if caFile == "" {
		return &http.Client{Transport: transport()}, nil
	}
	pem, err := os.ReadFile(caFile)
	if err != nil {
		return nil, fmt.Errorf("read ca_file: %w", err)
	}
	roots, err := x509.SystemCertPool()
	if err != nil {
		roots = x509.NewCertPool()
	}
	if !roots.AppendCertsFromPEM(pem) {
		return nil, fmt.Errorf("ca_file %s: no certificate", caFile)
	}
	t := transport()
	t.TLSClientConfig = &tls.Config{RootCAs: roots}
	return &http.Client{Transport: t}, nil
}

// client calls the API with the client's key and the user's token; a 401 refreshes the tokens once and retries.
// helm mcp calls it from several goroutines: mu guards cfg, key, http and down (reload swaps them), and one refresh
// runs at a time (rmu).
type client struct {
	cfg  config
	key  string
	app  string // X-Helm-Client (API 1.49: a timeline revision's via): helm, or mcp in helm mcp
	http *http.Client
	mu   sync.Mutex
	rmu  sync.Mutex
	down error // helm mcp with no usable login: every call answers this, until reload finds one
}

func (c *client) token() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cfg.AccessToken
}

// baseURL is the studio's URL now (reload may change it).
func (c *client) baseURL() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cfg.URL
}

// hc is the HTTP client now (reload may change it).
func (c *client) hc() *http.Client {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.http
}

// reload reads the login again (loadLogin): a helm mcp that started before Connect, or that kept an old URL or tokens
// while the app restarted on another port or was disconnected and connected again. changed says it now differs (a
// call is worth sending again); a login that can't be read leaves the client as it was.
func (c *client) reload() (changed bool) {
	cfg, err := loadLogin()
	if err != nil {
		return false
	}
	key, err := apiKey(cfg)
	if err != nil {
		return false
	}
	hc, err := httpClient(cfg.CAFile)
	if err != nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	changed = c.down != nil || cfg.URL != c.cfg.URL || cfg.AccessToken != c.cfg.AccessToken || key != c.key
	if changed {
		c.cfg, c.key, c.http, c.down = cfg, key, hc, nil
	}
	return changed
}

func newClient(c config) (*client, error) {
	key, err := apiKey(c)
	if err != nil {
		return nil, err
	}
	hc, err := httpClient(c.CAFile)
	if err != nil {
		return nil, err
	}
	return &client{cfg: c, key: key, app: "helm", http: hc}, nil
}

// fileLink resolves a signed link against the CLI's own API address. A /files/ link goes there even when absolute:
// the studio prefixes PUBLIC_BASE_URL (the Mac app: https with a self-signed cert the CLI does not trust), as the
// web does (web_service/lib/format.ts).
func (c *client) fileLink(link string) (string, error) {
	base, err := url.Parse(c.baseURL() + "/")
	if err != nil {
		return "", err
	}
	u, err := url.Parse(link)
	if err != nil {
		return "", err
	}
	if strings.HasPrefix(u.Path, "/files/") {
		u = &url.URL{Path: u.Path, RawPath: u.RawPath, RawQuery: u.RawQuery}
	}
	return base.ResolveReference(u).String(), nil
}

// apiError is a non-2xx answer; detail is the server's {"detail"} when it sent one.
type apiError struct {
	status int
	detail string
}

func (e *apiError) Error() string { return fmt.Sprintf("%d: %s", e.status, e.detail) }

func readError(resp *http.Response) error {
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	var body struct {
		Detail  string `json:"detail"`
		Message string `json:"message"`
	}
	d := strings.TrimSpace(string(b))
	if json.Unmarshal(b, &body) == nil && body.Detail+body.Message != "" {
		d = body.Detail + body.Message
	}
	return &apiError{status: resp.StatusCode, detail: d}
}

func (c *client) send(ctx context.Context, method, path string, body []byte, hdr http.Header) (*http.Response, error) {
	c.mu.Lock()
	down := c.down
	c.mu.Unlock()
	if down != nil && !c.reload() { // helm mcp started before Connect: read the login again
		return nil, down
	}
	c.mu.Lock()
	base, key, tok, hc, fromApp := c.cfg.URL, c.key, c.cfg.AccessToken, c.http, c.cfg.fromApp
	c.mu.Unlock()
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(base, "/")+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	for k, v := range hdr {
		req.Header[k] = v
	}
	req.Header.Set("X-API-Key", key)
	if c.app != "" {
		req.Header.Set("X-Helm-Client", c.app)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := hc.Do(req)
	if err != nil && fromApp && ctx.Err() == nil && appGone(err) {
		return nil, errAppDown
	}
	return resp, err
}

// appGone is a connect or answer that failed the way a quit app's port does: refused, reset, closed or timed out on
// connect (a VM port forwarder may still listen after the app quits).
func appGone(err error) bool {
	var op *net.OpError
	return errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.ECONNRESET) || errors.Is(err, io.EOF) ||
		errors.Is(err, io.ErrUnexpectedEOF) || (errors.As(err, &op) && op.Op == "dial")
}

// do sends the request; on a 401 it refreshes the tokens (saving them) and sends it once more.
func (c *client) do(ctx context.Context, method, path string, in any, hdr http.Header) (*http.Response, error) {
	var body []byte
	if in != nil {
		var err error
		if body, err = json.Marshal(in); err != nil {
			return nil, err
		}
	}
	resp, err := c.send(ctx, method, path, body, hdr)
	if errors.Is(err, errAppDown) && c.reload() { // the app came back on another port, or was connected again
		resp, err = c.send(ctx, method, path, body, hdr)
	}
	c.mu.Lock()
	stale, canRefresh := c.cfg.AccessToken, c.cfg.RefreshToken != ""
	c.mu.Unlock()
	if err != nil || resp.StatusCode != http.StatusUnauthorized || !canRefresh {
		return resp, err
	}
	resp.Body.Close()
	if err := c.refresh(ctx, stale); err != nil {
		return nil, err
	}
	return c.send(ctx, method, path, body, hdr)
}

// refresh gets new tokens unless another call or another helm already replaced the stale ones. Every helm on the same
// login (each Claude Code session runs its own helm mcp) refreshes under one file lock and reads the file first: a
// refresh token another helm spent is never sent again (the auth service would revoke the whole session).
func (c *client) refresh(ctx context.Context, stale string) error {
	c.rmu.Lock()
	defer c.rmu.Unlock()
	if c.token() != stale {
		return nil
	}
	c.mu.Lock()
	mine := c.cfg
	c.mu.Unlock()
	expired := func(err error) error {
		if mine.fromApp {
			return errNotSignedIn
		}
		return fmt.Errorf("session expired, run helm login (%w)", err)
	}
	unlock, err := lockLogin(mine)
	if err != nil {
		return err
	}
	defer unlock()
	p, err := loginPath(mine)
	if err != nil {
		return err
	}
	cur, err := readConfig(p) // Disconnect deleted app.json, or helm logout emptied config.json: never made again here
	if err != nil || cur.RefreshToken == "" {
		return expired(errors.New("signed out"))
	}
	cur.fromApp = mine.fromApp
	if cur.RefreshToken != mine.RefreshToken { // another helm refreshed (or Connect ran again): its tokens
		c.mu.Lock()
		c.cfg = cur
		c.mu.Unlock()
		return nil
	}
	c.mu.Lock()
	c.cfg.URL = cur.URL // the app may have moved it
	c.mu.Unlock()
	var s session
	resp, err := c.send(ctx, http.MethodPost, "/auth/refresh", mustJSON(map[string]string{"refresh_token": mine.RefreshToken}), nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return expired(readError(resp))
	}
	if err := json.NewDecoder(resp.Body).Decode(&s); err != nil {
		return err
	}
	cur.AccessToken, cur.RefreshToken = s.AccessToken, s.RefreshToken
	c.mu.Lock()
	c.cfg = cur
	c.mu.Unlock()
	return saveConfig(cur)
}

// call sends a JSON request and decodes a JSON answer into out (nil = discard); a status other than want is an error.
func (c *client) call(method, path string, in any, want int, out any) error {
	return c.callCtx(context.Background(), method, path, in, want, out)
}

// anyOK as want takes any 2xx (a route that answers 201 or 202 by what it did).
const anyOK = 0

// callCtx is call under ctx, and at most apiTimeout.
func (c *client) callCtx(ctx context.Context, method, path string, in any, want int, out any) error {
	ctx, cancel := context.WithTimeout(ctx, apiTimeout)
	defer cancel()
	resp, err := c.do(ctx, method, path, in, nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != want && (want != anyOK || resp.StatusCode/100 != 2) {
		return readError(resp)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

type user struct {
	ID    string   `json:"id"`
	Email string   `json:"email"`
	Name  string   `json:"name"`
	Roles []string `json:"roles"`
}

type session struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	User         user   `json:"user"`
}
