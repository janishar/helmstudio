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

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/gen"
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
		`{"width": 1920, "height": 1920}`:                "Not a code shot size: 1920×1080, 1080×1920, 1080×1080, 1280×720, 3840×2160 or 2160×3840",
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
	if st := styles[0].(map[string]any); len(styles) != 1 || st["name"] != "cutline" || !strings.Contains(st["thumb_url"].(string), "/files/plugins/code-styles/code-styles/cutline-") {
		t.Fatal(styles)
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
