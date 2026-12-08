package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	gomaps "maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/gen"
	"github.com/helmstudio/studio_service/migrations"
)

// Code shots: the writer (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer"): POST /code/shots
// holds the run while pipelines writes it (inputs copied into its code folder, cmd.code.write with the writer's
// settings), the writer's steps move Run.code (older ones and foreign stills dropped), Render and Fix go back to
// pipelines (only while it waits, Fix at most 3 rounds), the done fills the bundle and releases the run, a stop goes
// back when a held shot ends, a failed render retries as its next attempt, a deleted shot's folder is swept, and the
// Assistant's tools answer the same.

// codeSetup scans the built-in code-styles pack and turns the Assistant on (the writer).
func (e *env) codeSetup() {
	e.t.Helper()
	e.service.SetPluginDirs([]string{"../../plugins"})
	e.service.SetUserPluginDir("")
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		e.t.Fatal(err)
	}
	e.assistantOn()
}

// codeSent drains the outbox: the code commands sent, by Nats-Msg-Id, and every subject.
func (e *env) codeSent() (map[string]gen.Envelope, []string) {
	e.t.Helper()
	subjects, sent := e.relay()
	out := map[string]gen.Envelope{}
	for _, env := range sent {
		if strings.HasPrefix(env.Type, "cmd.code.") {
			var d struct {
				RunID string `json:"run_id"`
			}
			_ = json.Unmarshal(env.Data, &d)
			out[env.Type+" "+d.RunID] = env
		}
	}
	return out, subjects
}

// codeEvent applies one evt.code.<run>.<kind> as the projector would.
func (e *env) codeEvent(owner, runID, kind string, data map[string]any) {
	e.t.Helper()
	data["run_id"] = runID
	for _, k := range []string{"tokens_in", "tokens_out"} {
		if _, ok := data[k]; !ok {
			data[k] = 0
		}
	}
	raw, _ := json.Marshal(data)
	envelope := gen.Envelope{Type: "evt.code." + kind, Version: 1, ID: utility.NewID(), JobID: &runID, OwnerID: owner,
		OccurredAt: time.Now().UTC(), Trace: gen.Trace{Traceparent: utility.Traceparent()}, Data: raw}
	body, _ := json.Marshal(envelope)
	if err := e.events.Handle(context.Background(), "evt.code."+runID+"."+kind, body); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) shot(user string, body map[string]any, want int) map[string]any {
	e.t.Helper()
	return e.call(user, "POST", "/v1/studio/code/shots", body, want)
}

func detailOf(m map[string]any) string { s, _ := m["detail"].(string); return s }

// builtInOptions is a built-in style's options schema (plugins/code-styles/plugin.json).
func builtInOptions(t *testing.T, name string) []map[string]any {
	t.Helper()
	var pack struct {
		Styles []struct {
			Name    string           `json:"name"`
			Options []map[string]any `json:"options"`
		} `json:"styles"`
	}
	raw, _ := os.ReadFile("../../plugins/code-styles/plugin.json")
	_ = json.Unmarshal(raw, &pack)
	for _, s := range pack.Styles {
		if s.Name == name {
			return s.Options
		}
	}
	t.Fatal("no built-in style", name)
	return nil
}

func TestCodeShotIsHeldWrittenAndReleased(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	logo := e.image(userA)
	run := e.shot(userA, map[string]any{"style": "cutline", "prompt": "A title for a film about lighthouses",
		"texts": map[string]any{"title": "The Keeper", "credits": []string{"Written by Ana"}}, "inputs": map[string]any{"logo": logo},
		"options": map[string]any{"palette": "Lagoon"}, "width": 1280, "height": 720, "length_s": 4, "stills_first": true}, 202)
	id := run["id"].(string)
	code := run["code"].(map[string]any)
	if run["status"] != "queued" || code["step"] != "write" || run["workflow_id"] != "echo-code" ||
		fmt.Sprint(code["writer"]) != "map[model:qwen2.5:7b provider:ollama]" || code["budget"] != 300000.0 {
		t.Fatal(run)
	}
	sent, subjects := e.codeSent()
	write, ok := sent["cmd.code.write "+id]
	if !ok || strings.Contains(strings.Join(subjects, " "), "cmd.run.") {
		t.Fatal("not held:", subjects)
	}
	var w message.CodeWrite
	_ = json.Unmarshal(write.Data, &w)
	in := fmt.Sprintf("u/%s/code/%s/in/logo.png", userA, id)
	if len(w.Inputs) != 1 || w.Inputs[0].Key != in || w.Inputs[0].Kind != "image" || w.Settings.Source["provider"] != "ollama" ||
		w.Width != 1280 || w.FPS != 24 || w.DurationS != 4 || !w.StillsFirst || w.Style.Pack != "code-styles" ||
		w.Budget.Calls != 40 || w.Options["palette"] != "Lagoon" || w.Settings.Search != nil {
		t.Fatalf("%+v", w)
	}
	if _, err := e.store.Stat(context.Background(), in); err != nil {
		t.Fatal("input not copied:", err)
	}
	if got := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200); got["position"] != nil {
		t.Fatal("a held run has a place in line:", got["position"])
	}
	stills := []map[string]any{{"t": 1, "key": fmt.Sprintf("u/%s/code/%s/stills/0-0.jpg", userA, id)}}
	e.codeEvent(userA, id, "step", map[string]any{"seq": 10, "phase": "preview", "round": 0, "waiting": true, "stills": stills,
		"tokens_in": 900, "tokens_out": 100})
	e.codeEvent(userA, id, "step", map[string]any{"seq": 5, "phase": "write", "round": 0}) // older: dropped
	got := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)
	code = got["code"].(map[string]any)
	progress := got["progress"].(map[string]any)
	if code["step"] != "wait" || code["tokens_in"] != 900.0 || progress["phase"] != "Preview · waiting" ||
		progress["phase_id"] != "preview" || !strings.Contains(code["stills"].([]any)[0].(map[string]any)["url"].(string), "/stills/0-0.jpg") {
		t.Fatal(got)
	}
	// a step naming another owner's stills keeps the stills it had
	e.codeEvent(userA, id, "step", map[string]any{"seq": 11, "phase": "preview", "round": 0, "waiting": true,
		"stills": []map[string]any{{"t": 1, "key": fmt.Sprintf("u/%s/code/%s/stills/0-0.jpg", userB, id)}}})
	if s := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["code"].(map[string]any)["stills"].([]any); !strings.Contains(
		s[0].(map[string]any)["url"].(string), userA) {
		t.Fatal(s)
	}
	// another user: 404; not waiting: 409
	e.call(userB, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "render"}, 404)
	e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "fix"}, 422)
	if r := e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "fix", "note": "bigger title"}, 202); r["code"].(map[string]any)["step"] != "fix" {
		t.Fatal(r)
	}
	if detailOf(e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "render"}, 409)) != "Not waiting" {
		t.Fatal("a second answer was taken")
	}
	sent, _ = e.codeSent()
	var g message.CodeGo
	_ = json.Unmarshal(sent["cmd.code.go "+id].Data, &g)
	if g.Action != "fix" || g.Round != 0 || *g.Note != "bigger title" {
		t.Fatalf("%+v", g)
	}
	// rounds: after 3 only Render
	e.codeEvent(userA, id, "step", map[string]any{"seq": 20, "phase": "fix", "round": 3, "waiting": true, "stills": stills})
	if p := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["progress"].(map[string]any); p["phase"] != "Fixing 3/3 · waiting" || p["step"] != 3.0 {
		t.Fatal(p)
	}
	e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "fix", "note": "more"}, 409)
	e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "render"}, 202)
	// the done: the bundle filled by studio, step render, the run released with it
	bundle := fmt.Sprintf("u/%s/code/%s/bundle.zip", userA, id)
	e.codeEvent(userA, id, "done", map[string]any{"seq": 30, "bundle_key": bundle, "manifest": map[string]any{"width": 1280,
		"height": 720, "fps": 24, "duration_s": 4, "dim": "2d", "files": 3, "bytes": 900}, "tokens_in": 2000, "tokens_out": 300})
	if c := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["code"].(map[string]any); c["step"] != "render" || c["tokens_out"] != 300.0 {
		t.Fatal(c)
	}
	if p := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["progress"].(map[string]any); p["phase"] != "Rendering" || p["phase_id"] != "render" {
		t.Fatal(p) // its own progress event: a watcher sees the render begin, not the last step's note
	}
	stored := e.stored(id)
	if stored["render"].Params["bundle"] != bundle {
		t.Fatal("bundle not filled:", stored["render"].Params)
	}
	_, subjects = e.codeSent()
	if !strings.Contains(strings.Join(subjects, " "), "cmd.run.fake.fake") {
		t.Fatal("not released:", subjects)
	}
	// a late step changes nothing once it renders
	e.codeEvent(userA, id, "step", map[string]any{"seq": 40, "phase": "fix", "round": 3, "waiting": true})
	if c := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["code"].(map[string]any); c["step"] != "render" {
		t.Fatal(c)
	}
	// its take: Take.code and Download code
	take := utility.NewID()
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes, ready, run_id)
		VALUES ($1, $2, 'video', 'create', 'shot', $3, 'video/mp4', 1280, 720, 9, true, $4)`, take, userA,
		fmt.Sprintf("u/%s/runs/%s/1/0.mp4", userA, id), id)
	tc := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)["code"].(map[string]any)
	if tc["run_id"] != id || tc["tokens"] != 2300.0 || tc["dim"] != "2d" || tc["style"].(map[string]any)["name"] != "cutline" {
		t.Fatal(tc)
	}
	manifest := []byte(`{"format": 1, "entry": "index.html"}`)
	_ = e.store.Put(context.Background(), fmt.Sprintf("u/%s/code/%s/manifest.json", userA, id), bytes.NewReader(manifest), int64(len(manifest)), "application/json")
	dl := e.call(userA, "GET", "/v1/studio/takes/"+take+"/code", nil, 200)
	if dl["manifest"].(map[string]any)["entry"] != "index.html" || !strings.Contains(dl["url"].(string), "/bundle.zip?exp=") {
		t.Fatal(dl)
	}
	e.call(userB, "GET", "/v1/studio/takes/"+take+"/code", nil, 404)
	if detailOf(e.call(userA, "GET", "/v1/studio/takes/"+logo+"/code", nil, 422)) != "Not a code shot" {
		t.Fatal("a picture is a code shot")
	}
}

// plan 65 phase 5: an SVG take is copied as its .svg (inputs/<name>.svg in the bundle), not its PNG poster.
func TestCodeShotCopiesAnSvgTakeAsSvg(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	logo := e.image(userA)
	svgKey := "u/" + userA + "/runs/x/0.svg"
	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)
	if err := e.store.Put(context.Background(), svgKey, bytes.NewReader(svg), int64(len(svg)), "image/svg+xml"); err != nil {
		t.Fatal(err)
	}
	e.exec(`UPDATE takes SET svg = jsonb_build_object('key', $2::text, 'bytes', $3::int) WHERE id = $1`, logo, svgKey, len(svg))
	run := e.shot(userA, map[string]any{"style": "cutline", "prompt": "The mark drawn on", "inputs": map[string]any{"logo": logo},
		"texts": map[string]any{"title": "North"}, "width": 1280, "height": 720, "length_s": 4}, 202)
	id := run["id"].(string)
	sent, _ := e.codeSent()
	var w message.CodeWrite
	_ = json.Unmarshal(sent["cmd.code.write "+id].Data, &w)
	in := fmt.Sprintf("u/%s/code/%s/in/logo.svg", userA, id)
	if len(w.Inputs) != 1 || w.Inputs[0].Key != in || w.Inputs[0].Kind != "image" {
		t.Fatalf("%+v", w.Inputs)
	}
	if _, err := e.store.Stat(context.Background(), in); err != nil {
		t.Fatal("svg not copied:", err)
	}
}

func TestCodeShotRefusals(t *testing.T) {
	e := setup(t)
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	e.service.SetPluginDirs([]string{"../../plugins"})
	e.service.SetUserPluginDir("")
	if _, err := e.service.ScanPlugins(context.Background()); err != nil {
		t.Fatal(err)
	}
	base := map[string]any{"style": "cutline", "prompt": "titles"}
	with := func(extra map[string]any) map[string]any {
		out := map[string]any{}
		for k, v := range base {
			out[k] = v
		}
		for k, v := range extra {
			out[k] = v
		}
		return out
	}
	if d := detailOf(e.shot(userA, base, 422)); d != "No writer: set up the Assistant" {
		t.Fatal(d)
	}
	e.assistantOn()
	audio := e.image(userA, "audio")
	for body, want := range map[string]string{
		`{"style": "neon"}`:                              "Style is off: Plugins",
		`{"options": {"palette": "Neon"}}`:               "Options: palette must be one of Newsprint, Lagoon, Plum",
		`{"options": {"tempo": 300}}`:                    "Options: tempo must be between 96 and 144",
		`{"options": {"glow": true}}`:                    "Options: glow is not an option of Cutline",
		`{"texts": {"subtitle": "x"}}`:                   "texts: subtitle is not a text of Cutline",
		`{"texts": {"title": ["a", "b"]}}`:               "texts: title is one line of text",
		`{"inputs": {"logo": "` + audio + `"}}`:          "inputs: logo takes an image",
		`{"inputs": {"logo": "` + e.image(userB) + `"}}`: "inputs: logo: no such take",
		`{"inputs": {"poster": "` + audio + `"}}`:        "inputs: poster is not an input of Cutline",
		`{"inputs": {"logo": "not-a-take"}}`:             "inputs: logo: no such take",
		`{"width": 1921, "height": 1080}`:                "Size: 1921 × 1080: even sides, 320 to 3840",
		`{"width": 3840, "height": 3840}`:                "Size: 3840 × 3840 is over 3840 × 2160 pixels",
		`{"width": 318, "height": 1080}`:                 "Size: 318 × 1080: even sides, 320 to 3840",
		`{"length_s": 1201}`:                             "length_s: 2 to 1200",
		`{"writer": {"provider": "nope", "model": "x"}}`: "writer: no enabled provider nope with model x",
	} {
		var extra map[string]any
		_ = json.Unmarshal([]byte(body), &extra)
		if d := detailOf(e.shot(userA, with(extra), 422)); d != want {
			t.Errorf("%s: %q, want %q", body, d, want)
		}
	}
	remote := map[string]any{"kind": "remote", "base_url": "https://api.example.com/v1", "models": []string{"big"}, "key_secret": "provider-x"}
	e.service.SetRemote(true)
	e.call(admin, "PUT", "/v1/studio/admin/providers/remotex", remote, 201)
	e.service.SetRemote(false) // the deployment's switch turned off since
	if d := detailOf(e.shot(userA, with(map[string]any{"writer": map[string]any{"provider": "remotex", "model": "big"}}), 422)); d != "Writer is remote: remote is off" {
		t.Fatal(d)
	}
	// the plan: the cost and nothing made
	plan := e.shot(userA, with(map[string]any{"plan": true, "length_s": 600, "width": 3840, "height": 2160, "fps": 60}), 200)
	pc := plan["code"].(map[string]any)
	if plan["reason"] != nil || pc["budget"] != 631579.0 || pc["workers"] != 8.0 || pc["render_s"].(float64) < 300 || pc["fits"] != nil {
		t.Fatal(plan)
	}
	if n := e.count(`SELECT count(*) FROM runs`); n != 0 {
		t.Fatal("a plan made", n, "runs")
	}
	// a client never runs a real code render itself, and with no code env up a shot can't be made
	for _, kind := range []string{"nodes", "workflows", "models"} {
		data, _ := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "registry", "code."+kind+".valid.json"))
		if err := e.registry.SetRegistry("mac.code."+kind, data); err != nil {
			t.Fatal(err)
		}
	}
	mac := func(age time.Duration) {
		value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "mac", "env": "code", "state": "idle", "run_id": nil,
			"updated_at": time.Now().Add(-age).UTC(), "published_by": "test"})
		if err := e.registry.SetHost("mac.code", value); err != nil {
			t.Fatal(err)
		}
	}
	mac(0)
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	if d := detailOf(e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", map[string]any{"workflow_id": "code-shot"}, 422)); d != "Make a code shot with POST /v1/studio/code/shots" {
		t.Fatal(d)
	}
	if p := e.shot(userA, with(map[string]any{"plan": true}), 200); p["host"] != "mac" { // the real one first
		t.Fatal(p)
	}
	mac(time.Hour) // every code env gone
	e.host(time.Hour)
	if d := detailOf(e.shot(userA, base, 409)); d != "No render runner: start helmstudio on the Mac" {
		t.Fatal(d)
	}
	if p := e.shot(userA, with(map[string]any{"plan": true}), 200); p["code"].(map[string]any)["fits"] != "No render runner: start helmstudio on the Mac" || p["host"] != nil {
		t.Fatal(p)
	}
}

func TestCodeShotStopFailAndRetry(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	// a held shot cancelled: its write never leaves, its stop does
	held := e.shot(userA, map[string]any{"style": "cutline", "prompt": "a"}, 202)["id"].(string)
	e.call(userA, "POST", "/v1/studio/runs/"+held+"/cancel", nil, 202)
	sent, _ := e.codeSent()
	if _, ok := sent["cmd.code.stop "+held]; !ok || len(sent) != 1 {
		t.Fatal(sent)
	}
	if r := e.call(userA, "GET", "/v1/studio/runs/"+held, nil, 200); r["status"] != "cancelled" {
		t.Fatal(r["status"])
	}
	// the writer's failure fails the run with its words
	failing := e.shot(userA, map[string]any{"style": "cutline", "prompt": "b"}, 202)["id"].(string)
	e.codeEvent(userA, failing, "failed", map[string]any{"seq": 3, "detail": "Writer can't use tools: pick another model"})
	if r := e.call(userA, "GET", "/v1/studio/runs/"+failing, nil, 200); r["status"] != "failed" || r["error"] != "Writer can't use tools: pick another model" {
		t.Fatal(r)
	}
	if d := detailOf(e.call(userA, "POST", "/v1/studio/runs/"+failing+"/code", map[string]any{"action": "retry"}, 409)); d != "Not a failed render" {
		t.Fatal(d)
	}
	// a bundle key that climbs out of the run's folder is not the run's
	climb := e.shot(userA, map[string]any{"style": "cutline", "prompt": "e"}, 202)["id"].(string)
	e.codeEvent(userA, climb, "done", map[string]any{"seq": 3, "bundle_key": fmt.Sprintf("u/%s/code/%s/../%s/bundle.zip", userA, climb, failing),
		"manifest": map[string]any{"width": 1920, "height": 1080, "fps": 24, "duration_s": 10, "dim": "2d", "files": 3, "bytes": 900}})
	if r := e.call(userA, "GET", "/v1/studio/runs/"+climb, nil, 200); r["status"] != "failed" || r["error"] != "Bundle not yours" {
		t.Fatal(r)
	}
	// a render that failed retries as its next attempt
	id := e.shot(userA, map[string]any{"style": "cutline", "prompt": "c", "session_id": sid}, 202)["id"].(string)
	e.codeEvent(userA, id, "done", map[string]any{"seq": 9, "bundle_key": fmt.Sprintf("u/%s/code/%s/bundle.zip", userA, id),
		"manifest": map[string]any{"width": 1920, "height": 1080, "fps": 24, "duration_s": 10, "dim": "2d", "files": 3, "bytes": 900}})
	e.relay()
	e.emit(userA, sid, id, "status", 1, map[string]any{"status": "running"})
	e.emit(userA, sid, id, "status", 2, map[string]any{"status": "failed", "error": "render: Chunk 2 failed: made to fail"})
	r := e.call(userA, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "retry"}, 202)
	if r["status"] != "queued" || r["attempt"] != 2.0 || r["error"] != nil {
		t.Fatal(r)
	}
	subjects, _ := e.relay()
	if !strings.Contains(strings.Join(subjects, " "), "cmd.run.fake.fake") {
		t.Fatal("not sent again:", subjects)
	}
	e.call(userB, "POST", "/v1/studio/runs/"+id+"/code", map[string]any{"action": "retry"}, 404)
	// a deleted shot's folder is swept; its bundle stays while a take of it is in the gallery
	prefix := fmt.Sprintf("u/%s/code/%s/", userA, failing)
	for _, k := range []string{"in/logo.png", "stills/0-0.jpg", "chunks/1.mp4", "bundle.zip", "manifest.json"} {
		_ = e.store.Put(context.Background(), prefix+k, strings.NewReader("x"), 1, "application/octet-stream")
	}
	e.call(userA, "DELETE", "/v1/studio/runs/"+failing, nil, 204)
	for k, want := range map[string]bool{"in/logo.png": false, "stills/0-0.jpg": false, "bundle.zip": false} {
		if _, err := e.store.Stat(context.Background(), prefix+k); (err == nil) != want {
			t.Errorf("%s kept: %v", k, err == nil)
		}
	}
	// with a take in the gallery its bundle, manifest and inputs stay (a re-render or Edit cuts a video's frames
	// from in/); its stills and chunks go
	kept := e.shot(userA, map[string]any{"style": "cutline", "prompt": "d"}, 202)["id"].(string)
	e.codeEvent(userA, kept, "failed", map[string]any{"seq": 3, "detail": "x"})
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes, ready, run_id)
		VALUES ($1, $2, 'video', 'create', 'shot', $3, 'video/mp4', 1280, 720, 9, true, $4)`, utility.NewID(), userA,
		fmt.Sprintf("u/%s/runs/%s/1/0.mp4", userA, kept), kept)
	prefix = fmt.Sprintf("u/%s/code/%s/", userA, kept)
	for _, k := range []string{"in/clip.mp4", "stills/0-0.jpg", "chunks/1.mp4", "bundle.zip", "manifest.json"} {
		_ = e.store.Put(context.Background(), prefix+k, strings.NewReader("x"), 1, "application/octet-stream")
	}
	e.call(userA, "DELETE", "/v1/studio/runs/"+kept, nil, 204)
	for k, want := range map[string]bool{"in/clip.mp4": true, "bundle.zip": true, "manifest.json": true,
		"stills/0-0.jpg": false, "chunks/1.mp4": false} {
		if _, err := e.store.Stat(context.Background(), prefix+k); (err == nil) != want {
			t.Errorf("%s kept: %v", k, err == nil)
		}
	}
}

func TestCodeShotTools(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	n := 0
	ask := func(tool string, confirmed bool, args map[string]any) message.ToolsReply {
		n++
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: fmt.Sprintf("%s:1:%d", thread, n), Tool: tool, Args: raw, Confirmed: confirmed})
	}
	asMap := func(v any) map[string]any {
		raw, _ := json.Marshal(v)
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return out
	}
	styles := asMap(ask("code_styles", false, map[string]any{}).Result)["styles"].([]any)
	if st := styles[0].(map[string]any); len(styles) != 17 || st["name"] != "cutline" || styles[16].(map[string]any)["name"] != "free" || !strings.Contains(st["thumb_url"].(string), "/files/plugins/code-styles/code-styles/cutline-") {
		t.Fatal(styles)
	}
	// code_style_guide (alpha.11 row 18): the style's GUIDE.md; an unknown style is not_found
	if g := asMap(ask("code_style_guide", false, map[string]any{"pack": "code-styles", "name": "cutline"}).Result); g["title"] != "Cutline" || !strings.HasPrefix(g["text"].(string), "#") {
		t.Fatal(g)
	}
	if r := ask("code_style_guide", false, map[string]any{"pack": "code-styles", "name": "nope"}); r.Code != "not_found" {
		t.Fatal(r)
	}
	if r := ask("make_code_shot", false, map[string]any{"style": "cutline", "prompt": "t", "plan": true}); asMap(r.Result)["code"] == nil {
		t.Fatal(r)
	}
	if r := ask("make_code_shot", false, map[string]any{"style": "cutline", "prompt": "t", "seed": 3}); r.Code != "invalid" {
		t.Fatal(r)
	}
	// a long shot passes the ask rule's limit: the card first, then the Yes makes it
	r := ask("make_code_shot", false, map[string]any{"style": "cutline", "prompt": "credits", "length_s": 1200, "fps": 60,
		"width": 3840, "height": 2160})
	if r.Preview == nil {
		t.Fatal("no card:", r)
	}
	yes := e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
		CallID: fmt.Sprintf("%s:1:%d", thread, n), Tool: "make_code_shot", Confirmed: true,
		Args: json.RawMessage(`{"style": "cutline", "prompt": "credits", "length_s": 1200, "fps": 60, "width": 3840, "height": 2160}`)})
	run := asMap(yes.Result)
	if run["status"] != "queued" || run["code"].(map[string]any)["budget"] != 1000000.0 {
		t.Fatal(yes)
	}
	// a short one runs at once; go answers Not waiting until the stills
	short := asMap(ask("make_code_shot", false, map[string]any{"style": "cutline", "prompt": "t"}).Result)
	if short["status"] != "queued" {
		t.Fatal(short)
	}
	if r := ask("code_shot_go", false, map[string]any{"run_id": short["id"], "action": "render"}); r.Code != "conflict" || r.Error != "Not waiting" {
		t.Fatal(r)
	}
}

// Create's Code (plan 59 phase 3): GET /workflows lists the code template under Video, never under Image; a user's
// own copy of it is not listed (its render node is studio's to fill), nor is it a "Use in…" offer.
func TestCodeTemplateIsListedForCreate(t *testing.T) {
	e := setup(t)
	ids := func(query string) []string {
		var out []string
		for _, w := range e.call(userA, "GET", "/v1/studio/workflows"+query, nil, 200)["workflows"].([]any) {
			out = append(out, w.(map[string]any)["id"].(string))
		}
		return out
	}
	if !slices.Contains(ids("?media=video"), "echo-code") || slices.Contains(ids("?media=image"), "echo-code") {
		t.Fatal(ids("?media=video"))
	}
	wf := e.call(userA, "GET", "/v1/studio/workflows/echo-code", nil, 200)
	doc := map[string]any{"title": "My code", "family": wf["family"], "env": wf["env"], "nodes": wf["nodes"]}
	e.call(userA, "POST", "/v1/studio/workflows", doc, 201)
	if mine := ids("?source=mine"); len(mine) != 0 {
		t.Fatal("a copy of a code template is listed:", mine)
	}
}

// codeTake makes a code shot rendered into a take: held, done with its bundle and manifest (Cutline's options schema,
// its logo copied in in/), released, then its output. It returns the run and the take.
func (e *env) codeTake(sid string, body map[string]any) (string, string) {
	e.t.Helper()
	shot := map[string]any{"style": "cutline", "prompt": "titles", "session_id": sid}
	gomaps.Copy(shot, body)
	id := e.shot(userA, shot, 202)["id"].(string)
	prefix := fmt.Sprintf("u/%s/code/%s/", userA, id)
	var w message.CodeWrite
	sent, _ := e.codeSent()
	_ = json.Unmarshal(sent["cmd.code.write "+id].Data, &w)
	inputs := []map[string]any{}
	for _, in := range w.Inputs {
		inputs = append(inputs, map[string]any{"take_id": in.TakeID, "path": "inputs/" + filepath.Base(in.Key), "kind": in.Kind})
	}
	manifest, _ := json.Marshal(map[string]any{"format": 1, "entry": "index.html", "width": w.Width, "height": w.Height,
		"fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "seed": w.Seed, "style": w.Style, "writer": w.Writer,
		"libs": []any{}, "files": []any{}, "inputs": inputs, "options": w.Options, "options_schema": builtInOptions(e.t, "cutline"),
		"texts": w.Texts})
	_ = e.store.Put(context.Background(), prefix+"manifest.json", bytes.NewReader(manifest), int64(len(manifest)), "application/json")
	_ = e.store.Put(context.Background(), prefix+"bundle.zip", strings.NewReader("PK"), 2, "application/zip")
	e.codeEvent(userA, id, "done", map[string]any{"seq": 9, "bundle_key": prefix + "bundle.zip", "manifest": map[string]any{
		"width": w.Width, "height": w.Height, "fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "files": 3, "bytes": 900},
		"tokens_in": 500, "tokens_out": 100})
	e.relay()
	take := e.takeOf(userA, sid, id)
	e.emit(userA, sid, id, "status", 3, map[string]any{"status": "succeeded"})
	return id, take
}

// Edit (plan 59 phase 4): POST /takes/{id}/code-edit re-renders a code take from its own code (no writer, 0 tokens,
// its options checked against the manifest, its inputs copied by key, the style may be off) or edits it with a change
// (the writer, the style on); its take is a version of the take (first parent, same stack, same title); another
// user's take is 404, a picture 422. A failed write that kept its page is fixed into a new shot, once.
func TestCodeShotEdit(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	logo := e.image(userA)
	first, take := e.codeTake(sid, map[string]any{"inputs": map[string]any{"logo": logo}, "width": 1280, "height": 720,
		"length_s": 4, "options": map[string]any{"palette": "Lagoon"}, "texts": map[string]any{"title": "North Pier"}})
	// plan 62 G12: the take's made_with names what was asked; one made before gets it from migration 00086
	prompt := func() any {
		return e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)["made_with"].(map[string]any)["prompt"]
	}
	if p := prompt(); p != "titles" {
		t.Fatal("made_with.prompt:", p)
	}
	e.exec(`UPDATE takes SET made_with = jsonb_set(made_with, '{prompt}', 'null') WHERE id = $1`, take)
	up, _ := migrations.FS.ReadFile("00086_code_take_prompt.sql")
	e.exec(strings.Split(strings.Split(string(up), "-- +goose Up")[1], "-- +goose Down")[0])
	if p := prompt(); p != "titles" {
		t.Fatal("backfilled made_with.prompt:", p)
	}
	e.exec(`UPDATE takes SET title = 'North Pier titles' WHERE id = $1`, take)
	edit := "/v1/studio/takes/" + take + "/code-edit"
	// the plan: a re-render costs no tokens
	plan := e.call(userA, "POST", edit, map[string]any{"fps": 60, "plan": true}, 200)
	if c := plan["code"].(map[string]any); c["tokens"] != 0.0 || c["write_s"] != 15.0 || c["render_s"] == 0.0 {
		t.Fatal(plan)
	}
	e.call(userB, "POST", edit, map[string]any{}, 404)
	if d := detailOf(e.call(userA, "POST", "/v1/studio/takes/"+logo+"/code-edit", map[string]any{}, 422)); d != "Not a code shot" {
		t.Fatal(d)
	}
	if d := detailOf(e.call(userA, "POST", edit, map[string]any{"options": map[string]any{"palette": "Sky"}}, 422)); !strings.HasPrefix(d, "Options: palette") {
		t.Fatal(d)
	}
	e.call(userA, "POST", edit, map[string]any{"width": 1920}, 422) // a size is both or neither
	// a re-render with the style off: no writer, the bundle's style, its inputs copied from the earlier run by key
	e.exec(`UPDATE plugins SET enabled = false WHERE name = 'code-styles'`)
	e.exec(`UPDATE takes SET deleted_at = now() WHERE id = $1`, logo) // the input take gone: its copy is what counts
	rerun := e.call(userA, "POST", edit, map[string]any{"fps": 60, "options": map[string]any{"tempo": 132},
		"texts": map[string]any{"title": "South Pier"}}, 202)
	rid := rerun["id"].(string)
	if c := rerun["code"].(map[string]any); c["writer"] != nil || c["step"] != "write" || c["budget"] != 0.0 || rerun["session_id"] != sid {
		t.Fatal(rerun)
	}
	sent, _ := e.codeSent()
	var raw map[string]any
	_ = json.Unmarshal(sent["cmd.code.write "+rid].Data, &raw)
	in := fmt.Sprintf("u/%s/code/%s/in/logo.png", userA, rid)
	if _, has := raw["writer"]; has || raw["settings"] != nil || raw["fps"] != 60.0 || raw["stills_first"] != false ||
		fmt.Sprint(raw["edit"]) != fmt.Sprintf("map[bundle_key:u/%s/code/%s/bundle.zip]", userA, first) ||
		fmt.Sprint(raw["options"]) != "map[palette:Lagoon tempo:132]" || fmt.Sprint(raw["texts"]) != "map[title:South Pier]" ||
		raw["inputs"].([]any)[0].(map[string]any)["key"] != in || raw["style"].(map[string]any)["version"] != "1.1.0" {
		t.Fatal(raw)
	}
	if _, err := e.store.Stat(context.Background(), in); err != nil {
		t.Fatal("input not copied:", err)
	}
	// with a change the style must be on
	if d := detailOf(e.call(userA, "POST", edit, map[string]any{"change": "end on the logo"}, 422)); d != "Style is off: Plugins" {
		t.Fatal(d)
	}
	e.exec(`UPDATE plugins SET enabled = true WHERE name = 'code-styles'`)
	changed := e.call(userA, "POST", edit, map[string]any{"change": "end on the logo"}, 202)
	cid := changed["id"].(string)
	sent, _ = e.codeSent()
	var w message.CodeWrite
	_ = json.Unmarshal(sent["cmd.code.write "+cid].Data, &w)
	if w.Writer == nil || w.Settings == nil || w.Edit == nil || *w.Edit.Change != "end on the logo" || w.Budget.Tokens != 300000 ||
		w.Prompt != "titles" || w.Width != 1280 || w.Options["palette"] != "Lagoon" {
		t.Fatalf("%+v", w)
	}
	// the re-render's take: a version of the take (its first parent, its stack, its title)
	bundle := fmt.Sprintf("u/%s/code/%s/bundle.zip", userA, rid)
	e.codeEvent(userA, rid, "done", map[string]any{"seq": 9, "bundle_key": bundle, "manifest": map[string]any{"width": 1280,
		"height": 720, "fps": 60, "duration_s": 4, "dim": "2d", "files": 3, "bytes": 900}})
	e.relay()
	again := e.takeOf(userA, sid, rid)
	e.emit(userA, sid, rid, "status", 3, map[string]any{"status": "succeeded"})
	got := e.call(userA, "GET", "/v1/studio/takes/"+again, nil, 200)
	old := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)
	if fmt.Sprint(got["parents"]) != "["+take+"]" || got["stack_id"] != old["stack_id"] || got["title"] != "North Pier titles" ||
		got["code"].(map[string]any)["writer"] != nil || got["code"].(map[string]any)["title"] != "Cutline" {
		t.Fatal(got)
	}
	// a failed write that kept its page: Fix makes a new shot from it, once; one with no page is not waiting
	spent := e.shot(userA, map[string]any{"style": "cutline", "prompt": "long credits", "session_id": sid}, 202)["id"].(string)
	page := fmt.Sprintf("u/%s/code/%s/bundle.zip", userA, spent)
	m, _ := e.store.Get(context.Background(), fmt.Sprintf("u/%s/code/%s/manifest.json", userA, first))
	var mf map[string]any
	_ = json.NewDecoder(m).Decode(&mf)
	m.Close()
	mf["inputs"] = []any{} // this shot had no logo
	body, _ := json.Marshal(mf)
	_ = e.store.Put(context.Background(), fmt.Sprintf("u/%s/code/%s/manifest.json", userA, spent), bytes.NewReader(body), int64(len(body)), "application/json")
	e.codeEvent(userA, spent, "failed", map[string]any{"seq": 5, "detail": "Token budget spent", "bundle_key": page})
	if r := e.call(userA, "GET", "/v1/studio/runs/"+spent, nil, 200); r["code"].(map[string]any)["kept"] != true {
		t.Fatal(r)
	}
	fix := map[string]any{"action": "fix", "note": "shorter roll"}
	fixed := e.call(userA, "POST", "/v1/studio/runs/"+spent+"/code", fix, 202)
	if fixed["id"] == spent || fixed["code"].(map[string]any)["step"] != "write" {
		t.Fatal(fixed)
	}
	if twice := e.call(userA, "POST", "/v1/studio/runs/"+spent+"/code", fix, 202); twice["id"] != fixed["id"] {
		t.Fatal("a second Fix made another shot:", twice["id"])
	}
	e.call(userB, "POST", "/v1/studio/runs/"+spent+"/code", fix, 404)
	bare := e.shot(userA, map[string]any{"style": "cutline", "prompt": "x"}, 202)["id"].(string)
	e.codeEvent(userA, bare, "failed", map[string]any{"seq": 5, "detail": "Writer can't use tools: pick another model"})
	if r := e.call(userA, "GET", "/v1/studio/runs/"+bare, nil, 200); r["code"].(map[string]any)["kept"] != nil {
		t.Fatal(r)
	}
	if d := detailOf(e.call(userA, "POST", "/v1/studio/runs/"+bare+"/code", fix, 409)); d != "Not waiting" {
		t.Fatal(d)
	}
	// the Assistant's edit_code_shot: plan, then a short re-render at once
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	n := 0
	ask := func(args string) message.ToolsReply {
		n++
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: fmt.Sprintf("%s:1:%d", thread, n), Tool: "edit_code_shot", Args: json.RawMessage(args)})
	}
	if r := ask(`{"take_id": "` + take + `", "plan": true}`); r.Result == nil {
		t.Fatal(r)
	}
	if r := ask(`{"take_id": "` + take + `", "prompt": "x"}`); r.Code != "invalid" {
		t.Fatal(r)
	}
	if r := ask(`{"take_id": "` + take + `"}`); r.Result == nil || r.Preview != nil {
		t.Fatal(r)
	}
}

// Alpha.11 row 20 (Free): Free is the last style; a shot whose style has a video input given and no length_s is as
// long as the video (2 to 1200 s), a given length_s wins, another user's video or a video without a length leaves the
// default, and the Under clip is copied in as a video input.
func TestCodeShotLengthFromItsVideoInput(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	clip := func(owner string, seconds any) string {
		id := e.image(owner, "video")
		if seconds != nil {
			e.exec(`UPDATE takes SET video = jsonb_build_object('duration_s', $2::float8) WHERE id = $1`, id, seconds)
		}
		return id
	}
	frames := func(body map[string]any) float64 {
		t.Helper()
		run := e.shot(userA, gomaps.Clone(body), 202)
		for k, v := range run["inputs"].(map[string]any) {
			if strings.HasSuffix(k, ".frames") {
				return v.(float64)
			}
		}
		t.Fatal("no frames:", run["inputs"])
		return 0
	}
	under := clip(userA, 3.04)
	shot := map[string]any{"style": "free", "prompt": "a lower third", "width": 1280, "height": 720, "fps": 24,
		"inputs": map[string]any{"under": under}, "texts": map[string]any{"title": "Pier 4"}}
	if got := frames(shot); got != 73 { // 3.04 s at 24 fps
		t.Fatal("from the clip:", got)
	}
	sent, _ := e.codeSent()
	var w message.CodeWrite
	for k, env := range sent {
		if strings.HasPrefix(k, "cmd.code.write ") {
			_ = json.Unmarshal(env.Data, &w)
		}
	}
	if w.Style.Name != "free" || len(w.Inputs) != 1 || w.Inputs[0].Kind != "video" || !strings.HasSuffix(w.Inputs[0].Key, "/in/under.png") ||
		w.DurationS < 3.04 || w.DurationS > 3.05 || w.StillsFirst {
		t.Fatalf("%+v", w)
	}
	cases := map[string]struct {
		body map[string]any
		want float64
	}{
		"a given length wins":       {map[string]any{"length_s": 5}, 120},
		"a short clip: 2 s":         {map[string]any{"inputs": map[string]any{"under": clip(userA, 0.5)}}, 48},
		"a long clip: 20 min":       {map[string]any{"inputs": map[string]any{"under": clip(userA, 3600)}}, 28800},
		"no length known: 10 s":     {map[string]any{"inputs": map[string]any{"under": clip(userA, nil)}}, 240},
		"no under: 10 s":            {map[string]any{"inputs": map[string]any{}}, 240},
		"an image input only: 10 s": {map[string]any{"inputs": map[string]any{"image1": e.image(userA)}}, 240},
	}
	for name, c := range cases {
		body := gomaps.Clone(shot)
		gomaps.Copy(body, c.body)
		if got := frames(body); got != c.want {
			t.Fatal(name, got)
		}
	}
	// another user's clip: refused when copied, never read for its length
	body := gomaps.Clone(shot)
	body["inputs"] = map[string]any{"under": clip(userB, 7)}
	if d := detailOf(e.shot(userA, body, 422)); d != "inputs: under: no such take" {
		t.Fatal(d)
	}
	// a filler: Free with only a prompt, no texts and no inputs: 10 s, an empty texts map to the writer
	filler := e.shot(userA, map[string]any{"style": "free", "prompt": "a filler", "width": 1280, "height": 720, "fps": 24}, 202)
	for k, v := range filler["inputs"].(map[string]any) {
		if strings.HasSuffix(k, ".frames") && v != 240.0 {
			t.Fatal("a filler:", k, v)
		}
	}
	sent, _ = e.codeSent()
	var fw map[string]any
	_ = json.Unmarshal(sent["cmd.code.write "+filler["id"].(string)].Data, &fw)
	if texts, ok := fw["texts"].(map[string]any); !ok || len(texts) != 0 || len(fw["inputs"].([]any)) != 0 {
		t.Fatalf("a filler's write: %v", fw)
	}
}
