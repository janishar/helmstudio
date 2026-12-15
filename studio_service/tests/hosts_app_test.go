// Integration tests of app-added hosts (API 1.173, plan 83; contracts/README.md "App-added hosts"): the routes, the
// NATS auth callout and the join over an in-process nats-server configured as the stack's (accounts HELM, HOSTS, SYS,
// auth_callout), SeaweedFS's IAM as a fake recording its calls.
package tests

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nkeys"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/api/studio/message"
)

// FakeIAM is a SeaweedFS IAM stand-in: users, their keys and policies; every action recorded.
type FakeIAM struct {
	mu       sync.Mutex
	Users    map[string][]string // user -> key ids
	Policies map[string]string
	Calls    []string
	FailOn   string // an action answered 500
	Slashes  int    // how many next secrets hold a / (SeaweedFS's alphabet may)
	n        int
}

func (f *FakeIAM) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	raw, _ := io.ReadAll(r.Body)
	form, _ := url.ParseQuery(string(raw))
	action, user := form.Get("Action"), form.Get("UserName")
	if !strings.Contains(r.Header.Get("Authorization"), "/iam/aws4_request") || form.Get("Version") != "2010-05-08" {
		http.Error(w, "<ErrorResponse><Error><Code>SignatureDoesNotMatch</Code></Error></ErrorResponse>", 403)
		return
	}
	f.Calls = append(f.Calls, action+" "+user)
	if action == f.FailOn {
		http.Error(w, "<ErrorResponse><Error><Code>InternalError</Code></Error></ErrorResponse>", 500)
		return
	}
	if f.Users == nil {
		f.Users, f.Policies = map[string][]string{}, map[string]string{}
	}
	switch action {
	case "ListUsers":
		var b strings.Builder
		for u := range f.Users {
			b.WriteString("<member><UserName>" + u + "</UserName></member>")
		}
		io.WriteString(w, "<ListUsersResponse><ListUsersResult><Users>"+b.String()+"</Users></ListUsersResult></ListUsersResponse>")
	case "CreateUser":
		f.Users[user] = []string{}
		io.WriteString(w, "<CreateUserResponse/>")
	case "PutUserPolicy":
		f.Policies[user] = form.Get("PolicyDocument")
		io.WriteString(w, "<PutUserPolicyResponse/>")
	case "CreateAccessKey":
		f.n++
		id := fmt.Sprintf("KEY%015d", f.n)
		f.Users[user] = append(f.Users[user], id)
		secret := "secret-" + id + "-0123456789abcdef0123456789"
		if f.Slashes > 0 {
			f.Slashes--
			secret = strings.Replace(secret, "-", "/", 1)
		}
		io.WriteString(w, "<CreateAccessKeyResponse><CreateAccessKeyResult><AccessKey><UserName>"+user+"</UserName><AccessKeyId>"+id+
			"</AccessKeyId><SecretAccessKey>"+secret+"</SecretAccessKey></AccessKey></CreateAccessKeyResult></CreateAccessKeyResponse>")
	case "ListAccessKeys":
		var b strings.Builder
		for _, k := range f.Users[user] {
			b.WriteString("<member><AccessKeyId>" + k + "</AccessKeyId></member>")
		}
		io.WriteString(w, "<ListAccessKeysResponse><ListAccessKeysResult><AccessKeyMetadata>"+b.String()+"</AccessKeyMetadata></ListAccessKeysResult></ListAccessKeysResponse>")
	case "DeleteAccessKey":
		f.Users[user] = slices.DeleteFunc(f.Users[user], func(k string) bool { return k == form.Get("AccessKeyId") })
		io.WriteString(w, "<DeleteAccessKeyResponse/>")
	case "DeleteUserPolicy":
		delete(f.Policies, user)
		io.WriteString(w, "<DeleteUserPolicyResponse/>")
	case "DeleteUser":
		delete(f.Users, user)
		io.WriteString(w, "<DeleteUserResponse/>")
	}
}

// Rotate makes the user with the runner policy and one key; again, the old key is gone; Remove deletes it all.
func TestIAMRotateRemove(t *testing.T) {
	fake := &FakeIAM{}
	srv := httptest.NewServer(fake)
	defer srv.Close()
	c := &studio.IAM{Endpoint: srv.URL, Region: "us-east-1", Key: "admin", Secret: "adminsecret", Bucket: "helmstudio"}
	ctx := context.Background()
	k1, s1, old, err := c.Rotate(ctx, "lab")
	if err != nil || k1 == "" || s1 == "" || old != nil || !slices.Equal(fake.Users["runner-lab"], []string{k1}) {
		t.Fatal(k1, err, fake.Users)
	}
	if p := fake.Policies["runner-lab"]; !strings.Contains(p, `"arn:aws:s3:::helmstudio/u/*/runs/*"`) || strings.Contains(p, "DeleteObject") ||
		!strings.Contains(p, `{"Action":["s3:ListBucketMultipartUploads"],"Effect":"Allow","Resource":["arn:aws:s3:::helmstudio"]}`) {
		t.Fatal(p)
	}
	fake.Slashes = 2 // a secret outside the join reply's pattern is made again
	k2, s2, old, err := c.Rotate(ctx, "lab")
	if err != nil || k2 == k1 || strings.Contains(s2, "/") || !slices.Equal(old, []string{k1}) ||
		!slices.Equal(fake.Users["runner-lab"], []string{k1, k2}) {
		t.Fatal("rotate:", err, old, fake.Users)
	}
	if err := c.DropKeys(ctx, "lab", old); err != nil || !slices.Equal(fake.Users["runner-lab"], []string{k2}) {
		t.Fatal("the old keys go:", err, fake.Users)
	}
	if exists, err := c.Exists(ctx, "lab"); !exists || err != nil {
		t.Fatal(exists, err)
	}
	if err := c.Remove(ctx, "lab"); err != nil || len(fake.Users) != 0 {
		t.Fatal(err, fake.Users)
	}
	if err := c.Remove(ctx, "lab"); err != nil {
		t.Fatal("removing a gone user is done:", err)
	}
	fake.FailOn = "CreateAccessKey"
	if _, _, _, err := c.Rotate(ctx, "lab"); err == nil || !strings.Contains(err.Error(), "InternalError") {
		t.Fatal(err)
	}
}

// natsStack runs a nats-server shaped like the stack's (plan 83 Build notes): HELM (studio, callout), HOSTS (callout
// users only), SYS (hostkick), auth_callout issued by issuer.
func natsStack(t *testing.T, issuer string) string {
	t.Helper()
	conf := fmt.Sprintf(`listen: "127.0.0.1:-1"
system_account: SYS
accounts {
  HELM {
    users: [
      {user: studio, password: studiopw}
      {user: callout, password: calloutpw, permissions: {publish: [], subscribe: ["$SYS.REQ.USER.AUTH"], allow_responses: true}}
    ]
    exports: [
      {service: "evt.run.>", accounts: [HOSTS]}
      {service: "hosts.join.*", accounts: [HOSTS]}
      {stream: "_INBOX_H.>", accounts: [HOSTS]}
    ]
  }
  HOSTS {
    limits: {max_connections: 64}
    imports: [
      {service: {account: HELM, subject: "evt.run.>"}}
      {service: {account: HELM, subject: "hosts.join.*"}}
      {stream: {account: HELM, subject: "_INBOX_H.>"}}
    ]
  }
  SYS {
    users: [{user: hostkick, password: kickpw, permissions: {publish: ["$SYS.REQ.SERVER.PING.CONNZ", "$SYS.REQ.SERVER.*.KICK"], subscribe: ["_INBOX_hostkick.>"]}}]
  }
}
authorization { auth_callout { issuer: %s, account: HELM, auth_users: [studio, callout, hostkick] } }
`, issuer)
	path := filepath.Join(t.TempDir(), "nats.conf")
	if err := os.WriteFile(path, []byte(conf), 0o600); err != nil {
		t.Fatal(err)
	}
	opts, err := server.ProcessConfigFile(path)
	if err != nil {
		t.Fatal(err)
	}
	opts.NoLog, opts.NoSigs = true, true
	ns, err := server.NewServer(opts)
	if err != nil {
		t.Fatal(err)
	}
	go ns.Start()
	if !ns.ReadyForConnections(5 * time.Second) {
		t.Fatal("nats-server not ready")
	}
	t.Cleanup(ns.Shutdown)
	return ns.ClientURL()
}

// testCA is a self-signed CA certificate, PEM.
func testCA(t *testing.T) string {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "helmstudio test CA"},
		NotBefore: time.Now(), NotAfter: time.Now().Add(time.Hour), IsCA: true, BasicConstraintsValid: true}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

// hostsEnv is setup with app hosts on: the NATS stack, the fake IAM, the callout and join answerer serving.
type hostsEnv struct {
	*env
	url  string
	iam  *FakeIAM
	apps *studio.AppHosts
}

func setupHosts(t *testing.T) *hostsEnv {
	e := setup(t)
	issuer, _ := nkeys.CreateAccount()
	pub, _ := issuer.PublicKey()
	h := &hostsEnv{env: e, url: natsStack(t, pub), iam: &FakeIAM{}}
	// before the secrets: Add a machine is off
	e.call(admin, "POST", "/v1/studio/admin/hosts", map[string]any{"name": "lab", "machine": "nvidia", "link": "direct"}, 503)
	iamSrv := httptest.NewServer(h.iam)
	t.Cleanup(iamSrv.Close)
	connect := func(user, pw string, opts ...nats.Option) *nats.Conn {
		nc, err := nats.Connect(h.url, append(opts, nats.UserInfo(user, pw))...)
		if err != nil {
			t.Fatal(user, err)
		}
		t.Cleanup(nc.Close)
		return nc
	}
	kick := connect("hostkick", "kickpw", nats.CustomInboxPrefix("_INBOX_hostkick"))
	configHosts := filepath.Join(t.TempDir(), "config_hosts") // make-secrets': a host whose keys expired, fakeb
	if err := os.WriteFile(configHosts, []byte("gpu\nfakeb\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	h.apps = &studio.AppHosts{Issuer: issuer, CA: testCA(t), Ref: "main", Kick: studio.NatsKick(kick), ConfigHosts: configHosts,
		IAM: &studio.IAM{Endpoint: iamSrv.URL, Region: "us-east-1", Key: "admin", Secret: "adminsecret", Bucket: "helmstudio"}}
	if err := e.service.SetAppHosts(h.apps); err != nil {
		t.Fatal(err)
	}
	if err := e.service.ServeCallout(connect("callout", "calloutpw")); err != nil {
		t.Fatal(err)
	}
	if err := e.service.ServeJoins(connect("studio", "studiopw")); err != nil {
		t.Fatal(err)
	}
	return h
}

// login connects as an app host's user (no reconnects); kicked is closed when the server drops it.
func (h *hostsEnv) login(user, pw string) (nc *nats.Conn, kicked chan struct{}, err error) {
	kicked = make(chan struct{})
	prefix := "_INBOX_" + user
	if strings.HasPrefix(user, "runner_") {
		prefix = "_INBOX_H." + user
	}
	nc, err = nats.Connect(h.url, nats.UserInfo(user, pw), nats.CustomInboxPrefix(prefix), nats.NoReconnect(),
		nats.ClosedHandler(func(*nats.Conn) { close(kicked) }))
	if err == nil {
		h.t.Cleanup(nc.Close)
	}
	return nc, kicked, err
}

// tokenOf is the join token in a command.
func tokenOf(t *testing.T, command any) string {
	_, rest, ok := strings.Cut(command.(string), ".tools/join-host ")
	if !ok {
		t.Fatal(command)
	}
	return strings.Fields(rest)[0]
}

// join redeems token for host over NATS as join_<host>.
func (h *hostsEnv) join(host, token, machine string) (map[string]any, error) {
	nc, _, err := h.login("join_"+host, token)
	if err != nil {
		return nil, err
	}
	defer nc.Close()
	body, _ := json.Marshal(map[string]any{"machine": machine, "hostname": "lab-pc"})
	m, err := nc.Request("hosts.join."+host, body, 10*time.Second)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	return out, json.Unmarshal(m.Data, &out)
}

// machine is host's entry of HostList.machines as admin sees it.
func (h *hostsEnv) machine(host string) map[string]any {
	for _, m := range h.call(admin, "GET", "/v1/studio/hosts", nil, 200)["machines"].([]any) {
		if m.(map[string]any)["host"] == host {
			return m.(map[string]any)
		}
	}
	return nil
}

// Add, join, connect, rename, rotate, expire and remove an app host, end to end; admins only.
func TestAppHostLifecycle(t *testing.T) {
	h := setupHosts(t)
	add := "/v1/studio/admin/hosts"
	lab := map[string]any{"name": "lab", "machine": "nvidia", "link": "tunnel", "ssh": map[string]any{"target": "ali@203.0.113.7"}}

	// admins only; others never see machines or link
	h.call(userA, "POST", add, lab, 403)
	h.call(userA, "PATCH", add+"/fake", map[string]any{"label": "x"}, 403)
	h.call(userA, "DELETE", add+"/lab", nil, 403)
	h.call(userA, "POST", add+"/lab/command", nil, 403)
	if list := h.call(userA, "GET", "/v1/studio/hosts", nil, 200); list["machines"] != nil || list["link"] != nil ||
		list["hosts"].([]any)[0].(map[string]any)["added"] != "config" {
		t.Fatal(list)
	}

	for body, why := range map[string]string{
		`{"name": "Lab", "machine": "nvidia", "link": "direct"}`:                                             "name must be 2-16 lower-case letters and digits, starting with a letter",
		`{"name": "mac", "machine": "mac", "link": "direct"}`:                                                "mac is reserved",
		`{"name": "lab", "machine": "nvidia", "link": "tunnel"}`:                                             "ssh is needed for a tunnel",
		`{"name": "lab", "machine": "nvidia", "link": "direct"}`:                                             "no link address is set",
		`{"name": "lab", "machine": "amd", "link": "direct"}`:                                                "machine must be nvidia or mac",
		`{"name": "lab", "machine": "nvidia", "link": "direct", "label": "` + strings.Repeat("x", 41) + `"}`: "label must be at most 40 characters",
	} {
		var b map[string]any
		_ = json.Unmarshal([]byte(body), &b)
		if got := h.call(admin, "POST", add, b, 422); got["detail"] != why {
			t.Fatal(body, got)
		}
	}
	h.gcp(time.Now(), nil, nil) // a make-secrets host
	if got := h.call(admin, "POST", add, map[string]any{"name": "gcp", "machine": "nvidia", "link": "tunnel",
		"ssh": map[string]any{"target": "a@b"}}, 409); got["detail"] != "gcp is taken" {
		t.Fatal(got)
	}
	// a make-secrets host without keys (config_hosts): its static logins are never an app host's
	if got := h.call(admin, "POST", add, map[string]any{"name": "gpu", "machine": "nvidia", "link": "tunnel",
		"ssh": map[string]any{"target": "a@b"}}, 409); got["detail"] != "gpu is taken" {
		t.Fatal(got)
	}
	h.call(admin, "DELETE", add+"/gpu", nil, 409)
	h.call(admin, "POST", add+"/gpu/command", nil, 409)
	h.call(admin, "PATCH", add+"/gpu", map[string]any{"label": "GPU"}, 200)

	cmd := h.call(admin, "POST", add, lab, 201)
	token := tokenOf(t, cmd["command"])
	if !strings.HasPrefix(cmd["command"].(string), "git clone -b main https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_") ||
		cmd["stack_command"] != ".tools/gpu-host-tunnel start ali@203.0.113.7 22" || !strings.HasSuffix(token, ".lab."+fingerprint(t, h.apps.CA)) {
		t.Fatal(cmd)
	}
	if m := cmd["host"].(map[string]any); m["join"] != "waiting" || m["machine"] != "nvidia" || m["link"] != "tunnel" {
		t.Fatal(m)
	}
	h.call(admin, "POST", add, lab, 409)
	if n := h.count(`SELECT count(*) FROM host_joins WHERE token_hash LIKE '%' || $1 || '%'`, token); n != 0 {
		t.Fatal("the token is never kept")
	}
	list := h.call(admin, "GET", "/v1/studio/hosts", nil, 200)
	if list["link"] != nil || len(list["machines"].([]any)) != 1 || h.machine("lab")["join"] != "waiting" {
		t.Fatal(list)
	}

	// the callout: a wrong token, an unknown user, a runner before the join are refused
	if _, _, err := h.login("join_lab", "hj_wrong.lab.00"); err == nil {
		t.Fatal("wrong token")
	}
	if _, _, err := h.login("runner_lab_torch", "anything"); err == nil {
		t.Fatal("runner before the join")
	}
	if _, _, err := h.login("someone", "x"); err == nil {
		t.Fatal("unknown user")
	}
	// one login per token: a second one is refused while the first is open; a new command kicks the first
	first, firstKicked, err := h.login("join_lab", token)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.login("join_lab", token); err == nil {
		t.Fatal("a second login with one token")
	}
	cmd = h.call(admin, "POST", add+"/lab/command", nil, 201)
	select {
	case <-firstKicked:
	case <-time.After(3 * time.Second):
		t.Fatal("an older command's session stays connected")
	}
	first.Close()
	if _, err := h.join("lab", token, "nvidia"); err == nil {
		t.Fatal("the older token")
	}
	token = tokenOf(t, cmd["command"])
	// the wrong machine kind does not redeem the token, and frees its login (after the session's kick): the right
	// machine joins with the same command
	if got, err := h.join("lab", token, "mac"); err != nil || got["code"] != "machine" {
		t.Fatal(got, err)
	}
	for end := time.Now().Add(5 * time.Second); h.count(`SELECT count(*) FROM host_joins WHERE host = 'lab' AND claimed_at IS NULL`) == 0; {
		if time.Now().After(end) {
			t.Fatal("the claim is not freed")
		}
		time.Sleep(20 * time.Millisecond)
	}
	got, err := h.join("lab", token, "nvidia")
	if err != nil || got["host"] != "lab" || got["inbox_prefix"] != "_INBOX_H" || got["tls_ca"] != h.apps.CA {
		t.Fatal(got, err)
	}
	creds := got["nats"].(map[string]any)
	if len(creds) != 2 || creds["torch"] == nil || creds["native"] == nil || got["s3"].(map[string]any)["key"] != h.iam.Users["runner-lab"][0] {
		t.Fatal(got)
	}
	if _, err := h.join("lab", token, "nvidia"); err == nil {
		t.Fatal("a used token's login is refused")
	}
	if m := h.machine("lab"); m["join"] != "joining" || m["joined_at"] == nil || m["expires_at"] != nil {
		t.Fatal(m)
	}
	runner, kicked, err := h.login("runner_lab_torch", creds["torch"].(string))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.login("runner_lab_torch", creds["native"].(string)); err == nil {
		t.Fatal("another env's password")
	}
	if _, _, err := h.login("runner_lab_mlx", creds["torch"].(string)); err == nil {
		t.Fatal("an env not of an nvidia machine")
	}
	// its permissions: its own events, not another host's
	helm, _ := nats.Connect(h.url, nats.UserInfo("studio", "studiopw"))
	defer helm.Close()
	events, _ := helm.SubscribeSync("evt.run.>")
	helm.Flush()
	runner.Publish("evt.run.gcp.r1.status", []byte("x"))
	runner.Publish("evt.run.lab.r1.status", []byte("x"))
	runner.Flush()
	if m, err := events.NextMsg(2 * time.Second); err != nil || m.Subject != "evt.run.lab.r1.status" {
		t.Fatal(m, err)
	}

	// a runner reported: joined; the label shows on its entries
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "lab", "env": "torch", "state": "idle",
		"run_id": nil, "updated_at": time.Now().UTC()})
	if err := h.registry.SetHost("lab.torch", value); err != nil {
		t.Fatal(err)
	}
	if got := h.call(admin, "PATCH", add+"/lab", map[string]any{"label": " Lab PC "}, 200); got["label"] != "Lab PC" {
		t.Fatal(got)
	}
	h.call(admin, "PATCH", add+"/gcp", map[string]any{"label": "Cloud"}, 200)
	h.call(admin, "PATCH", add+"/nope", map[string]any{"label": "x"}, 404)
	h.call(admin, "PATCH", add+"/lab", map[string]any{"label": strings.Repeat("é", 41)}, 422)
	labels := map[string]any{}
	for _, e := range h.call(userA, "GET", "/v1/studio/hosts", nil, 200)["hosts"].([]any) {
		e := e.(map[string]any)
		labels[e["host"].(string)] = []any{e["label"], e["added"]}
	}
	if fmt.Sprint(labels) != "map[fake:[<nil> config] gcp:[Cloud config] lab:[Lab PC app]]" {
		t.Fatal(labels)
	}
	if m := h.machine("lab"); m["join"] != nil || m["label"] != "Lab PC" {
		t.Fatal(m)
	}
	h.call(admin, "DELETE", add+"/gcp", nil, 409)
	h.call(admin, "POST", add+"/gcp/command", nil, 409)
	h.call(admin, "DELETE", add+"/nope", nil, 404)
	h.call(admin, "POST", add+"/nope/command", nil, 404)

	// rotate: a new command for a joined host; redeemed, the old logins and key stop working
	cmd = h.call(admin, "POST", add+"/lab/command", map[string]any{"link": "tunnel"}, 201)
	oldKey := h.iam.Users["runner-lab"][0]
	got, err = h.join("lab", tokenOf(t, cmd["command"]), "nvidia")
	if err != nil || got["host"] != "lab" {
		t.Fatal(got, err)
	}
	select {
	case <-kicked:
	case <-time.After(3 * time.Second):
		t.Fatal("the old login stays connected")
	}
	if _, _, err := h.login("runner_lab_torch", creds["torch"].(string)); err == nil {
		t.Fatal("the old password")
	}
	if keys := h.iam.Users["runner-lab"]; len(keys) != 1 || keys[0] == oldKey {
		t.Fatal(keys)
	}
	creds = got["nats"].(map[string]any)
	_, kicked, err = h.login("runner_lab_torch", creds["torch"].(string))
	if err != nil {
		t.Fatal(err)
	}

	// a re-join whose new key fails keeps the host working: its key and logins stay
	cmd = h.call(admin, "POST", add+"/lab/command", nil, 201)
	keys := h.iam.Users["runner-lab"]
	h.iam.FailOn = "CreateAccessKey"
	if got, err := h.join("lab", tokenOf(t, cmd["command"]), "nvidia"); err != nil || got["code"] != "internal" {
		t.Fatal(got, err)
	}
	h.iam.FailOn = ""
	if !slices.Equal(h.iam.Users["runner-lab"], keys) {
		t.Fatal(keys, h.iam.Users)
	}
	nc, _, err := h.login("runner_lab_torch", creds["torch"].(string))
	if err != nil {
		t.Fatal("the old login after a failed re-join:", err)
	}
	nc.Close()

	// expired: an unused token after its hour is refused and shows as expired
	cmd = h.call(admin, "POST", add+"/lab/command", nil, 201)
	h.exec(`UPDATE host_joins SET expires_at = now() - interval '1 second' WHERE host = 'lab'`)
	if _, err := h.join("lab", tokenOf(t, cmd["command"]), "nvidia"); err == nil {
		t.Fatal("expired token")
	}
	if m := h.machine("lab"); m["join"] != "expired" {
		t.Fatal(m)
	}

	// remove: the storage identity, the rows, the connection
	h.call(admin, "DELETE", add+"/lab", nil, 204)
	if _, ok := h.iam.Users["runner-lab"]; ok {
		t.Fatal(h.iam.Users)
	}
	select {
	case <-kicked:
	case <-time.After(3 * time.Second):
		t.Fatal("not kicked")
	}
	if _, _, err := h.login("runner_lab_torch", creds["torch"].(string)); err == nil {
		t.Fatal("a removed host's login")
	}
	if n := h.count(`SELECT count(*) FROM hosts WHERE host = 'lab'`) + h.count(`SELECT count(*) FROM host_creds`); n != 0 {
		t.Fatal(n)
	}
	h.call(admin, "POST", add+"/lab/command", nil, 404)

	// a restart within the hour brings its keys back from the KV: the name stays free (removed_hosts)
	if err := h.registry.SetHost("lab.torch", value); err != nil {
		t.Fatal(err)
	}
	h.call(admin, "PATCH", add+"/lab", map[string]any{"label": "x"}, 404)
	h.call(admin, "DELETE", add+"/lab", nil, 404)
	h.call(admin, "POST", add, lab, 201)
}

// Two machines redeeming one token at once: exactly one gets credentials.
func TestJoinTokenSingleUse(t *testing.T) {
	h := setupHosts(t)
	h.apps.Link = "studio.local"
	cmd := h.call(admin, "POST", "/v1/studio/admin/hosts", map[string]any{"name": "m2", "machine": "mac", "link": "direct"}, 201)
	if !strings.HasPrefix(cmd["command"].(string), "xcode-select -p >/dev/null || xcode-select --install; git clone") ||
		!strings.HasSuffix(cmd["command"].(string), " --stack studio.local") || cmd["stack_command"] != nil {
		t.Fatal(cmd)
	}
	// an unclaimed token (no join login) is never redeemed
	if got, _ := json.Marshal(h.service.Join(context.Background(), "m2", []byte(`{"machine": "mac"}`))); !strings.Contains(string(got), `"refused"`) {
		t.Fatal(string(got))
	}
	h.exec(`UPDATE host_joins SET claimed_at = now() WHERE host = 'm2'`)
	var wg sync.WaitGroup
	replies := make([]any, 2)
	for i := range replies {
		wg.Go(func() {
			replies[i] = h.service.Join(context.Background(), "m2", []byte(`{"machine": "mac"}`))
		})
	}
	wg.Wait()
	ok := 0
	for _, r := range replies {
		raw, _ := json.Marshal(r)
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		if m["host"] == "m2" {
			ok++
			if nats := m["nats"].(map[string]any); len(nats) != 3 || nats["mlx"] == nil {
				t.Fatal(m)
			}
		} else if m["code"] != "refused" {
			t.Fatal(m)
		}
	}
	if ok != 1 || len(h.iam.Users["runner-m2"]) != 1 {
		t.Fatal(replies, h.iam.Users)
	}
	if list := h.call(admin, "GET", "/v1/studio/hosts", nil, 200); list["link"] != "studio.local" {
		t.Fatal(list)
	}
}

// fingerprint is the sha256 hex of a PEM certificate's DER.
func fingerprint(t *testing.T, ca string) string {
	block, _ := pem.Decode([]byte(ca))
	sum := sha256.Sum256(block.Bytes)
	return fmt.Sprintf("%x", sum)
}

// The Assistant's manage_hosts (admins only): add answers the command, rename the label, remove its card's preview
// first and acts on the Yes.
func TestManageHostsTool(t *testing.T) {
	h := setupHosts(t)
	h.assistantOn()
	calls := 0
	roles := func(user string) []string {
		if user == admin {
			return []string{"user", "admin"}
		}
		return []string{"user"}
	}
	ask := func(user string, confirmed bool, call string, args map[string]any) message.ToolsReply {
		thread := h.call(user, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
		h.exec(`UPDATE assistant_threads SET roles = $2 WHERE id = $1`, thread, roles(user)) // its last input's
		raw, _ := json.Marshal(args)
		if call == "" {
			calls++
			call = fmt.Sprint(calls)
		}
		return h.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: user, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: "manage_hosts", Args: raw, Confirmed: confirmed})
	}
	result := func(r message.ToolsReply) map[string]any {
		raw, _ := json.Marshal(r.Result)
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return out
	}
	if r := ask(admin, false, "", map[string]any{"action": "rename", "name": "../x", "label": "x"}); r.Code != "invalid" {
		t.Fatal(r)
	}
	if r := ask(userA, false, "", map[string]any{"action": "rename", "name": "fake", "label": "x"}); r.Code != "forbidden" {
		t.Fatal(r)
	}
	add := map[string]any{"action": "add", "name": "lab", "machine": "nvidia", "link": "tunnel", "ssh": map[string]any{"target": "a@b", "port": 2200}}
	r := ask(admin, false, "", add)
	if out := result(r); r.Code != "" || !strings.Contains(out["command"].(string), ".tools/join-host hj_") ||
		out["stack_command"] != ".tools/gpu-host-tunnel start a@b 2200" {
		t.Fatal(r)
	}
	if r := ask(admin, false, "", add); r.Code != "conflict" {
		t.Fatal(r)
	}
	if r := ask(admin, false, "", map[string]any{"action": "rename", "name": "lab", "label": "Lab"}); result(r)["label"] != "Lab" {
		t.Fatal(r)
	}
	if r := ask(admin, false, "", map[string]any{"action": "remove", "name": "fake"}); r.Code != "conflict" {
		t.Fatal(r)
	}
	thread := h.call(admin, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	h.exec(`UPDATE assistant_threads SET roles = $2 WHERE id = $1`, thread, roles(admin))
	remove := func(confirmed bool) message.ToolsReply {
		return h.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: admin, ThreadID: thread,
			CallID: thread + ":1:99", Tool: "manage_hosts", Args: []byte(`{"action": "remove", "name": "lab"}`), Confirmed: confirmed})
	}
	if p := remove(false); p.Preview == nil || h.machine("lab") == nil {
		t.Fatal(p)
	}
	if r := remove(true); r.Code != "" || result(r)["removed"] != "lab" || h.machine("lab") != nil {
		t.Fatal(r)
	}
	if r := remove(true); result(r)["removed"] != "lab" {
		t.Fatal("asked again: the first answer", r)
	}
}
