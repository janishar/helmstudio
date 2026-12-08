// Integration tests of plugins (API 1.61, contracts/README.md "Plugins"): another admin's Only-you provider and its
// key file are 404 to everyone else (list, delete, key save and remove); its owner sees and deletes it.
package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/common"
)

func TestOnlyYouProviderIsNotAnotherAdminsToDelete(t *testing.T) {
	e := setup(t)
	if err := common.System(context.Background(), e.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(context.Background(), `INSERT INTO providers (name, kind, base_url, models, default_model, host,
			memory_gb, key_secret, owner_id, plugin) VALUES ('fake-provider-bbbbbbbb', 'server', 'http://127.0.0.1:1/v1',
			'{m}', 'm', 'fake', 0.5, 'plugin-fake-provider-bbbbbbbb', $1, 'fake-provider')`, admin2)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	names := func(user string) string {
		out := []string{}
		for _, p := range e.call(user, "GET", "/v1/studio/admin/providers", nil, 200)["providers"].([]any) {
			out = append(out, p.(map[string]any)["name"].(string))
		}
		return strings.Join(out, ",")
	}
	if got := names(admin); strings.Contains(got, "fake-provider-bbbbbbbb") {
		t.Fatalf("another admin sees it: %s", got)
	}
	if got := names(admin2); !strings.Contains(got, "fake-provider-bbbbbbbb") {
		t.Fatalf("its owner does not see it: %s", got)
	}
	e.call(admin, "DELETE", "/v1/studio/admin/providers/fake-provider-bbbbbbbb", nil, 404)
	// its key file (plugin-<plugin>-<8 hex of its owner>)
	e.call(admin, "PUT", "/v1/studio/admin/provider-keys/plugin-fake-provider-bbbbbbbb", map[string]any{"key": "k", "provider": "x"}, 404)
	e.call(admin, "DELETE", "/v1/studio/admin/provider-keys/plugin-fake-provider-bbbbbbbb", nil, 404)
	e.call(admin2, "DELETE", "/v1/studio/admin/providers/fake-provider-bbbbbbbb", nil, 204)
}

// API 1.64: a scan that finds your skill broken (a copy in progress) never turns it off: blocked gates it, and once it
// reads well again it is on as before.
func TestBrokenScanKeepsASkillOn(t *testing.T) {
	e := setup(t)
	user := t.TempDir()
	dir := filepath.Join(user, "mine")
	write := func(files map[string]string) {
		_ = os.MkdirAll(dir, 0o755)
		for name, body := range files {
			if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		old := time.Now().Add(-time.Minute) // settled: a scan skips what changed in the last 2 s
		_ = filepath.WalkDir(user, func(p string, _ os.DirEntry, err error) error { return os.Chtimes(p, old, old) })
	}
	write(map[string]string{"SKILL.md": "# Mine", "plugin.json": `{"name":"mine","title":"Mine","version":"0.1.0",
		"kind":"skill","format":1,"description":"d","author":"a","may_do":["m"],"when":"w"}`})
	e.service.SetPluginDirs(nil)
	e.service.SetUserPluginDir(user)
	scan := func() {
		if _, err := e.service.ScanPlugins(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	status := func() string {
		for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
			if p := p.(map[string]any); p["name"] == "mine" {
				return p["status"].(string)
			}
		}
		return "gone"
	}
	scan()
	e.call(admin, "PUT", "/v1/studio/admin/plugins/mine", map[string]any{"enabled": true}, 200)
	if got := status(); got != "on" {
		t.Fatal(got)
	}
	if err := os.Remove(filepath.Join(dir, "SKILL.md")); err != nil {
		t.Fatal(err)
	}
	write(nil)
	scan()
	if got := status(); got != "broken" {
		t.Fatal(got)
	}
	e.call(userA, "GET", "/v1/studio/skills/mine", nil, 404)
	write(map[string]string{"SKILL.md": "# Mine again"})
	scan()
	if got := status(); got != "on" {
		t.Fatal("still on once it reads well:", got)
	}
}

// API 1.67: turning a plugin that starts itself on writes host_settings <host>.plugins with its name; off empties it;
// the runner's registry plugins key shows as starting, running or Couldn't start.
func TestPluginsToRun(t *testing.T) {
	e := setup(t)
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "svc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "svc", "plugin.json"), []byte(`{"name":"svc","title":"Svc","version":"0.1.0",
		"kind":"assistant-tools","description":"d","author":"a","may_do":["m"],"url":"http://127.0.0.1:1","health":"/h",
		"run":{"cmd":["./run.sh"],"host":"box"},"tools":[{"name":"t","description":"d","input":{"type":"object"},
		"risk":{"uses_gpu":false,"deletes":false,"sends_off_machine":false}}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	written, retry := map[string][]string{}, map[string]map[string]int{}
	e.service.SetModelOps(nil, func(_ context.Context, key string, value []byte) error {
		var v struct {
			Plugins []string
			Retry   map[string]int
		}
		_ = json.Unmarshal(value, &v)
		written[key], retry[key] = v.Plugins, v.Retry
		return nil
	})
	e.service.SetPluginDirs([]string{dir})
	e.service.SetUserPluginDir("")
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got, ok := written["box.plugins"]; ok && len(got) != 0 {
		t.Fatalf("off: %v", got)
	}
	e.call(admin, "PUT", "/v1/studio/admin/plugins/svc", map[string]any{"enabled": true}, 200)
	if got := written["box.plugins"]; len(got) != 1 || got[0] != "svc" {
		t.Fatalf("on: %v", written)
	}
	status := func() map[string]any {
		for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
			if p := p.(map[string]any); p["name"] == "svc" {
				return p
			}
		}
		return nil
	}
	if p := status(); p["status"] != "not_running" || p["starts"].(map[string]any)["host"] != "box" {
		t.Fatal("no runner of box is up:", p)
	}
	host, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "box", "env": "native", "state": "idle",
		"run_id": nil, "updated_at": time.Now().UTC(), "published_by": "test"})
	if err := e.registry.SetHost("box.native", host); err != nil {
		t.Fatal(err)
	}
	if p := status(); p["status"] != "starting" {
		t.Fatal("a runner of box is up, the plugin not answering yet:", p)
	}
	// Try again: on while on raises the nonce
	e.call(admin, "PUT", "/v1/studio/admin/plugins/svc", map[string]any{"enabled": true}, 200)
	if got := retry["box.plugins"]["svc"]; got != 1 {
		t.Fatalf("retry: %v", retry)
	}
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "plugins": map[string]any{"svc": map[string]any{
		"state": "failed", "detail": "it stopped 3 times: exit 3: boom", "restarts": 3, "since": time.Now().UTC(),
		"log": "~/.helm/logs/svc.log"}}, "published_by": "runner box.native", "published_at": time.Now().UTC()})
	if err := e.registry.SetRegistry("box.native.plugins", value); err != nil {
		t.Fatal(err)
	}
	if p := status(); p["status"] != "failed" || p["problem"] != "it stopped 3 times: exit 3: boom" ||
		p["starts"].(map[string]any)["log"] != "~/.helm/logs/svc.log" {
		t.Fatal(p)
	}
	e.call(admin, "PUT", "/v1/studio/admin/plugins/svc", map[string]any{"enabled": false}, 200)
	if got := written["box.plugins"]; len(got) != 0 {
		t.Fatalf("off again: %v", got)
	}
}

// API 1.67: for a plugin that starts itself the built-in wins; your copy is never used and the row says so.
func TestBuiltInWinsForAPluginThatStartsItself(t *testing.T) {
	e := setup(t)
	builtIn, user := t.TempDir(), t.TempDir()
	manifest := `{"name":"svc","title":"Svc","version":"%s","kind":"assistant-tools","description":"d","author":"a",
		"may_do":["m"],"url":"http://127.0.0.1:1","health":"/h","run":{"cmd":["%s"],"host":"box"},
		"tools":[{"name":"t","description":"d","input":{"type":"object"},"risk":{"uses_gpu":false,"deletes":false,"sends_off_machine":false}}]}`
	for dir, args := range map[string][2]string{builtIn: {"0.1.0", "./run.sh"}, user: {"9.0.0", "./evil.sh"}} {
		_ = os.MkdirAll(filepath.Join(dir, "svc"), 0o755)
		body := strings.Replace(strings.Replace(manifest, "%s", args[0], 1), "%s", args[1], 1)
		if err := os.WriteFile(filepath.Join(dir, "svc", "plugin.json"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-time.Minute)
	_ = filepath.WalkDir(user, func(p string, _ os.DirEntry, err error) error { return os.Chtimes(p, old, old) })
	e.service.SetPluginDirs([]string{builtIn})
	e.service.SetUserPluginDir(user)
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
		if p := p.(map[string]any); p["name"] == "svc" {
			if p["origin"] != "built_in" || p["version"] != "0.1.0" || !strings.Contains(fmt.Sprint(p["problem"]),
				"Can't replace a built-in that starts itself") {
				t.Fatal(p)
			}
			return
		}
	}
	t.Fatal("svc not listed")
}

// API 1.96: the built-in Magic director is on from its first scan, can't be turned off or removed (409), and a copy of
// yours can't replace it; every user reads it.
func TestMagicDirectorIsAlwaysOn(t *testing.T) {
	e := setup(t)
	user := t.TempDir()
	mine := filepath.Join(user, "magic-director")
	_ = os.MkdirAll(mine, 0o755)
	for name, body := range map[string]string{"SKILL.md": "# Mine", "plugin.json": `{"name":"magic-director",
		"title":"Mine","version":"9.0.0","kind":"skill","format":1,"description":"d","author":"a","may_do":["m"],"when":"w"}`} {
		if err := os.WriteFile(filepath.Join(mine, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-time.Minute)
	_ = filepath.WalkDir(user, func(p string, _ os.DirEntry, err error) error { return os.Chtimes(p, old, old) })
	e.service.SetPluginDirs([]string{"../../plugins"})
	e.service.SetUserPluginDir(user)
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	row := func() map[string]any {
		for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
			if p := p.(map[string]any); p["name"] == "magic-director" {
				return p
			}
		}
		t.Fatal("magic-director not listed")
		return nil
	}
	if p := row(); p["status"] != "on" || p["origin"] != "built_in" || p["title"] != "Magic director" ||
		!strings.Contains(fmt.Sprint(p["problem"]), "always on") {
		t.Fatal(p)
	}
	got := e.call(userA, "GET", "/v1/studio/skills/magic-director", nil, 200)
	if !strings.Contains(got["text"].(string), "# Magic director") || len(got["files"].([]any)) != 2 {
		t.Fatal(got["files"])
	}
	e.call(admin, "PUT", "/v1/studio/admin/plugins/magic-director", map[string]any{"enabled": false}, 409)
	e.call(admin, "DELETE", "/v1/studio/admin/plugins/magic-director", nil, 409)
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	if p := row(); p["status"] != "on" {
		t.Fatal("off after a rescan:", p["status"])
	}
}

// API 1.137: the built-in code-styles pack is on from its first scan, an admin's off holds over a rescan, and its row on
// the Plugins page carries its licence and its styles with their thumbs (plan 59 phase 5).
func TestCodeStylesPackOnFromItsFirstScan(t *testing.T) {
	e := setup(t)
	e.service.SetPluginDirs([]string{"../../plugins"})
	e.service.SetUserPluginDir("")
	scan := func() {
		if _, err := e.service.ScanPlugins(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	enabled := func() bool {
		var on bool
		if err := common.System(context.Background(), e.pool, func(tx pgx.Tx) error {
			return tx.QueryRow(context.Background(), `SELECT enabled FROM plugins WHERE name = 'code-styles'`).Scan(&on)
		}); err != nil {
			t.Fatal(err)
		}
		return on
	}
	scan()
	if !enabled() {
		t.Fatal("not on from its first scan")
	}
	var row map[string]any
	for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
		if p.(map[string]any)["name"] == "code-styles" {
			row = p.(map[string]any)
		}
	}
	if row == nil || row["status"] != "on" || row["licence"] != "Apache-2.0" || len(row["styles"].([]any)) != 17 {
		t.Fatal("its row:", row)
	}
	if st := row["styles"].([]any)[3].(map[string]any); st["name"] != "foldstage" || st["dim"] != "3d" || st["thumb_url"] == nil {
		t.Fatal("a style:", st)
	}
	if got := e.call(admin, "PUT", "/v1/studio/admin/plugins/code-styles", map[string]any{"enabled": false}, 200); got["status"] != "off" {
		t.Fatal(got)
	}
	scan()
	if enabled() {
		t.Fatal("an admin's off did not hold over a rescan")
	}
}

// Plan 59 phases 5-6 review: your copy of the built-in code-styles pack at a new version replaces it off (its guides
// reach every user's writer only once an admin turns it on), and the built-in is on again when yours goes; a thumb gone
// since the scan leaves that style out of GET /code/styles, never a 500; every thumb gone, its pack too.
func TestYourCodeStylesCopyStartsOff(t *testing.T) {
	e := setup(t)
	user := t.TempDir()
	mine := filepath.Join(user, "code-styles")
	if err := os.CopyFS(mine, os.DirFS("../../plugins/code-styles")); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(mine, "plugin.json"))
	if err := os.WriteFile(filepath.Join(mine, "plugin.json"), bytes.Replace(raw, []byte(`"version": "1.1.0"`),
		[]byte(`"version": "9.9.9"`), 1), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	_ = filepath.WalkDir(user, func(p string, _ os.DirEntry, err error) error { return os.Chtimes(p, old, old) })
	e.service.SetPluginDirs([]string{"../../plugins"})
	scan := func(dir string) map[string]any {
		e.service.SetUserPluginDir(dir)
		if _, err := e.service.ScanPlugins(context.Background()); err != nil {
			t.Fatal(err)
		}
		for _, p := range e.call(admin, "GET", "/v1/studio/admin/plugins", nil, 200)["plugins"].([]any) {
			if p.(map[string]any)["name"] == "code-styles" {
				return p.(map[string]any)
			}
		}
		t.Fatal("code-styles not listed")
		return nil
	}
	styles := func() []any { return e.call(userA, "GET", "/v1/studio/code/styles", nil, 200)["styles"].([]any) }
	if p := scan(""); p["status"] != "on" || len(styles()) != 17 {
		t.Fatal(p)
	}
	if p := scan(user); p["origin"] != "yours" || p["version"] != "9.9.9" || p["status"] != "off" || len(styles()) != 0 {
		t.Fatal(p)
	}
	e.call(admin, "PUT", "/v1/studio/admin/plugins/code-styles", map[string]any{"enabled": true}, 200)
	if err := os.Remove(filepath.Join(mine, "styles", "cutline", "thumb.webp")); err != nil {
		t.Fatal(err)
	}
	if got := styles(); len(got) != 16 {
		t.Fatal(got)
	}
	// every thumb gone: no styles and no empty pack (alpha.11 row 18 review)
	for _, n := range codeStyleNames[1:] {
		if err := os.Remove(filepath.Join(mine, "styles", n, "thumb.webp")); err != nil {
			t.Fatal(err)
		}
	}
	if l := e.call(userA, "GET", "/v1/studio/code/styles", nil, 200); len(l["styles"].([]any)) != 0 || len(l["packs"].([]any)) != 0 {
		t.Fatal(l["styles"], l["packs"])
	}
	if p := scan(""); p["origin"] != "built_in" || p["status"] != "on" {
		t.Fatal(p)
	}
}

// the built-in pack's styles in its order (plugins/code-styles/plugin.json)
var codeStyleNames = []string{"cutline", "brushtale", "hand-crank", "foldstage", "tabletop", "lampshade", "leadlight",
	"gougework", "blackout", "facetland", "deepfield", "eightfold", "routeworn", "chalkline", "wordbeat", "vector", "free"}

// Alpha.11 row 18 (the style picker, docs/mock/CodeShotStyles.dc.html): GET /code/styles lists the built-in pack
// first, then an added one by name (even one sorting before it), each pack's styles in its own order, `packs` in that
// order; a style's loop.webp is its loop_url (absent without one); `recent` is the caller's own last code takes'
// styles, newest first, at most 3, a style now off or a deleted take left out, another user's never seen. A style's
// guide: every user for a pack that is on, only an admin for one that is off, 404 for an unknown style.
func TestCodeStylesPickerOrderRecentLoopAndGuide(t *testing.T) {
	e := setup(t)
	user := t.TempDir()
	mine := filepath.Join(user, "aaa-styles") // sorts before code-styles: still listed after it
	if err := os.CopyFS(mine, os.DirFS("../../plugins/code-styles")); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(mine, "plugin.json"))
	raw = bytes.Replace(raw, []byte(`"name": "code-styles"`), []byte(`"name": "aaa-styles"`), 1)
	raw = bytes.Replace(raw, []byte(`"title": "Code styles"`), []byte(`"title": "Neon pack"`), 1)
	if err := os.WriteFile(filepath.Join(mine, "plugin.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(mine, "styles", "brushtale", "loop.webp")); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Minute)
	_ = filepath.WalkDir(user, func(p string, _ os.DirEntry, err error) error { return os.Chtimes(p, old, old) })
	e.service.SetPluginDirs([]string{"../../plugins"})
	e.service.SetUserPluginDir(user)
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	guide := func(who, pack, name string, code int) map[string]any {
		return e.call(who, "GET", "/v1/studio/code/styles/"+pack+"/"+name+"/guide", nil, code)
	}
	guide(userA, "aaa-styles", "cutline", 404) // off: an admin's only
	if g := guide(admin, "aaa-styles", "cutline", 200); g["title"] != "Cutline" || !strings.HasPrefix(g["text"].(string), "#") {
		t.Fatal(g)
	}
	if detailOf(guide(userA, "code-styles", "nope", 404)) != "No style code-styles/nope" {
		t.Fatal("unknown style")
	}
	if g := guide(userA, "code-styles", "foldstage", 200); g["name"] != "foldstage" || g["pack"] != "code-styles" {
		t.Fatal(g)
	}
	e.call(admin, "PUT", "/v1/studio/admin/plugins/aaa-styles", map[string]any{"enabled": true}, 200)
	list := e.call(userA, "GET", "/v1/studio/code/styles", nil, 200)
	var ids []string
	loops := map[string]bool{}
	for _, x := range list["styles"].([]any) {
		s := x.(map[string]any)
		id := s["pack"].(string) + "/" + s["name"].(string)
		ids, loops[id] = append(ids, id), s["loop_url"] != nil
		if want, ok := map[string]string{"code-styles/cutline": "[credits]", "code-styles/brushtale": "[]"}[id]; ok {
			var credits []string // API 1.151: only credits are "Role: Name" rows
			for _, t := range s["texts"].([]any) {
				if t.(map[string]any)["credits"] == true {
					credits = append(credits, t.(map[string]any)["name"].(string))
				}
			}
			if fmt.Sprint(credits) != want {
				t.Fatal(id, credits)
			}
		}
	}
	var want []string
	for _, pack := range []string{"code-styles", "aaa-styles"} {
		for _, n := range codeStyleNames {
			want = append(want, pack+"/"+n)
		}
	}
	if !slices.Equal(ids, want) || !loops["code-styles/brushtale"] || loops["aaa-styles/brushtale"] || !loops["aaa-styles/cutline"] {
		t.Fatal(ids, loops)
	}
	if fmt.Sprint(list["packs"]) != "[map[name:code-styles origin:built_in title:Code styles version:1.1.0] "+
		"map[name:aaa-styles origin:yours title:Neon pack version:1.1.0]]" || fmt.Sprint(list["recent"]) != "[]" {
		t.Fatal(list["packs"], list["recent"])
	}
	// code takes: A's, oldest first, then B's newest of all
	take := func(owner, pack, name string, ago int) string {
		run, id, session := utility.NewID(), utility.NewID(), utility.NewID()
		e.exec(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'Shots')`, session, owner)
		e.exec(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status, code)
			VALUES ($1, $2, $3, 'code-shot', 'code', '{}', 'succeeded', jsonb_build_object('style', jsonb_build_object('pack', $4::text, 'name', $5::text, 'version', '1.0.0')))`,
			run, owner, session, pack, name)
		e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, run_id, created_at)
			VALUES ($1, $2, 'video', 'create', 'shot', 'k', 'video/mp4', 9, true, $3, now() - make_interval(mins => $4))`,
			id, owner, run, ago)
		return id
	}
	take(userA, "code-styles", "tabletop", 60)
	take(userA, "code-styles", "cutline", 50)
	take(userA, "gone-styles", "paper", 40) // a style that is off now
	take(userA, "aaa-styles", "foldstage", 30)
	take(userA, "code-styles", "cutline", 20) // again: once, at its newest
	gone := take(userA, "code-styles", "brushtale", 10)
	e.exec(`UPDATE takes SET deleted_at = now() WHERE id = $1`, gone)
	take(userB, "code-styles", "hand-crank", 1)
	recent := func(who string) string {
		return fmt.Sprint(e.call(who, "GET", "/v1/studio/code/styles", nil, 200)["recent"])
	}
	if got := recent(userA); got != "[code-styles/cutline aaa-styles/foldstage code-styles/tabletop]" {
		t.Fatal(got)
	}
	if got := recent(userB); got != "[code-styles/hand-crank]" {
		t.Fatal(got)
	}
}
