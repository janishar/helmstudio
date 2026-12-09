package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The Mixer over helm mcp (API 1.148, plan 64 phase 2; 1.150 split_stems): each tool's calls, the ops inlined in both edit tools, a
// write applied at once (no card) and its summary answered.
func TestMCPMixer(t *testing.T) {
	cat := mcpCatalog()
	try, edit := string(cat["try_mix_edit"].Input), string(cat["edit_mix"].Input)
	if strings.Contains(try, "$ref") || !strings.Contains(try, `"clip_split"`) || try != edit {
		t.Fatalf("mix ops not inlined the same in both tools:\n%.300s\n%.300s", try, edit)
	}
	f, cs, _ := mcpSession(t, "")
	const id = "cccccccc-0000-4000-8000-000000000001"
	base := "/v1/studio/mixer/mixes/" + id
	var got []string
	record := func(status int, answer string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			got = append(got, fmt.Sprintf("%s %s?%s %v", r.Method, r.URL.Path, r.URL.RawQuery, b))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	f.extra["GET /v1/studio/mixer/mixes"] = record(200, `{"mixes":[],"next_cursor":null}`)
	f.extra["POST /v1/studio/mixer/mixes"] = record(201, `{"id":"`+id+`","name":"Hill","revision":1}`)
	f.extra["GET "+base] = record(200, `{"id":"`+id+`","revision":3,"doc":{"tracks":[]}}`)
	f.extra["POST "+base+"/edits"] = record(200, `{"revision":4,"dry_run":false,"mix":{},"diff":{"tracks":{"changed":["t1"]}},"summary":"Drums volume","warnings":[]}`)
	f.extra["GET "+base+"/revisions"] = record(200, `{"revisions":[]}`)
	f.extra["POST "+base+"/restore"] = record(200, `{"revision":5}`)
	f.extra["DELETE "+base] = record(204, ``)
	f.extra["PATCH "+base] = record(200, `{"id":"`+id+`","name":"Hill 2","revision":3}`)
	const song = "dddddddd-0000-4000-8000-000000000002"
	f.extra["POST /v1/studio/takes/"+song+"/stems"] = record(202, `{"id":"eeeeeeee-0000-4000-8000-000000000001","workflow_id":"split-6"}`)
	f.extra["GET /v1/studio/takes/"+song+"/score"] = record(200, `{"abc":"X:1","plan":"full","sections":[],"tempo":null}`)
	f.extra["POST /v1/studio/takes/"+song+"/score"] = record(202, `{"id":"eeeeeeee-0000-4000-8000-000000000002","workflow_id":"yue2-score"}`)
	ops := []any{map[string]any{"op": "track", "id": "t1", "set": map[string]any{"gain_db": -4.5}}}
	outs := map[string]map[string]any{}
	for _, c := range []struct {
		tool string
		in   map[string]any
	}{
		{"list_mixes", map[string]any{"q": "hill"}},
		{"create_mix", map[string]any{"name": "Hill", "takes": []any{"dddddddd-0000-4000-8000-000000000001"}}},
		{"show_mix", map[string]any{"mix_id": id}},
		{"try_mix_edit", map[string]any{"mix_id": id, "base_revision": 3, "ops": ops}},
		{"edit_mix", map[string]any{"mix_id": id, "base_revision": 3, "ops": ops}},
		{"mix_revisions", map[string]any{"mix_id": id, "before": 4}},
		{"restore_mix", map[string]any{"mix_id": id, "revision": 4, "to": 2}},
		{"rename_mix", map[string]any{"mix_id": id, "name": "Hill 2"}},
		{"delete_mix", map[string]any{"mix_id": id}},
		{"split_stems", map[string]any{"take_id": song, "model": "bs-roformer-sw"}},
		{"get_score", map[string]any{"take_id": song}},
		{"render_score", map[string]any{"take_id": song, "abc": "X:1", "plan": "melody"}},
	} {
		res, out := call(t, cs, c.tool, c.in)
		if res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
		outs[c.tool] = out
	}
	want := []string{
		"GET /v1/studio/mixer/mixes?q=hill map[]",
		"POST /v1/studio/mixer/mixes? map[name:Hill takes:[dddddddd-0000-4000-8000-000000000001]]",
		"GET " + base + "? map[]",
		"POST " + base + "/edits? map[base_revision:3 dry_run:true ops:[map[id:t1 op:track set:map[gain_db:-4.5]]]]",
		"POST " + base + "/edits? map[base_revision:3 dry_run:false ops:[map[id:t1 op:track set:map[gain_db:-4.5]]]]",
		"GET " + base + "/revisions?before=4&limit=10 map[]",
		"POST " + base + "/restore? map[revision:4 to:2]",
		"PATCH " + base + "? map[name:Hill 2]",
		"DELETE " + base + "? map[]",
		"POST /v1/studio/takes/" + song + "/stems? map[model:bs-roformer-sw]",
		"GET /v1/studio/takes/" + song + "/score? map[]",
		"POST /v1/studio/takes/" + song + "/score? map[abc:X:1 plan:melody]",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if o := outs["create_mix"]; o["mix_id"] != id || o["revision"] != float64(1) {
		t.Errorf("create: %v", o)
	}
	if o := outs["edit_mix"]; o["revision"] != float64(4) || o["summary"] != "Drums volume" {
		t.Errorf("edit: %v", o)
	}
	if o := outs["show_mix"]; o["mix"].(map[string]any)["revision"] != float64(3) {
		t.Errorf("show: %v", o)
	}
	if o := outs["rename_mix"]; o["mix_id"] != id || o["name"] != "Hill 2" {
		t.Errorf("rename: %v", o)
	}
	if o := outs["delete_mix"]; o["deleted"] != id {
		t.Errorf("delete: %v", o)
	}
	if o := outs["split_stems"]; o["workflow_id"] != "split-6" { // API 1.150: the run
		t.Errorf("split: %v", o)
	}
	if o := outs["get_score"]; o["plan"] != "full" { // API 1.159
		t.Errorf("get_score: %v", o)
	}
	if o := outs["render_score"]; o["workflow_id"] != "yue2-score" {
		t.Errorf("render_score: %v", o)
	}
}

// API 1.149: render_mix at the current revision, waiting for the job and saving the stems' ZIP to out;
// send_mix_to_timeline at a given revision; mix_frame's read.
func TestMCPMixRender(t *testing.T) {
	defer func(p time.Duration) { pollEvery = p }(pollEvery)
	pollEvery = time.Millisecond
	f, cs, _ := mcpSession(t, "")
	const id = "cccccccc-0000-4000-8000-000000000002"
	base := "/v1/studio/mixer/mixes/" + id
	var bodies []string
	polls := 0
	f.extra["GET "+base] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"id":"`+id+`","revision":7}`) }
	f.extra["POST "+base+"/render"] = func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		bodies = append(bodies, fmt.Sprint(b))
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"j1","kind":"mix","status":"queued"}`)
	}
	f.extra["GET /v1/studio/media-jobs/j1"] = func(w http.ResponseWriter, _ *http.Request) {
		if polls++; polls < 2 {
			fmt.Fprint(w, `{"id":"j1","status":"running"}`)
			return
		}
		fmt.Fprint(w, `{"id":"j1","status":"succeeded","take_id":null,"url":"/files/u/o1/media/j1/export.mov"}`)
	}
	f.extra["GET "+base+"/frame"] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"at_s":%s,"section":"Verse","tracks":[],"master":{"gain_db":0,"lufs":null,"target":-14}}`, r.URL.Query().Get("at"))
	}
	out := filepath.Join(t.TempDir(), "stems.zip")
	res, got := call(t, cs, "render_mix", map[string]any{"mix_id": id, "mode": "stems", "out": out})
	if res.IsError || got["saved"] != out {
		t.Fatalf("%s %v", text(res), got)
	}
	if b, _ := os.ReadFile(out); string(b) != "mov" {
		t.Fatalf("saved %q", b)
	}
	// API 1.154: takes waits without out (Send to Magic)
	polls = 0
	if res, got = call(t, cs, "render_mix", map[string]any{"mix_id": id, "mode": "takes"}); res.IsError ||
		got["job"].(map[string]any)["status"] != "succeeded" {
		t.Fatalf("%s %v", text(res), got)
	}
	if res, got = call(t, cs, "send_mix_to_timeline", map[string]any{"mix_id": id, "revision": 6, "name": "Cut"}); res.IsError ||
		got["job"].(map[string]any)["id"] != "j1" {
		t.Fatalf("%s %v", text(res), got)
	}
	if res, got = call(t, cs, "mix_frame", map[string]any{"mix_id": id, "at": 12.5}); res.IsError || got["at_s"] != 12.5 {
		t.Fatalf("%s %v", text(res), got)
	}
	want := "map[mode:stems revision:7]\nmap[mode:takes revision:7]\nmap[mode:send name:Cut revision:6]"
	if strings.Join(bodies, "\n") != want {
		t.Fatalf("bodies:\n%s", strings.Join(bodies, "\n"))
	}
}

// API 1.155 (plan 66): regenerate_part at the current revision, count as the body's takes, wait polling the mix until
// it leaves its regens (placed: the revision then).
func TestMCPRegenerate(t *testing.T) {
	defer func(p time.Duration) { pollEvery = p }(pollEvery)
	pollEvery = time.Millisecond
	f, cs, _ := mcpSession(t, "")
	const id = "cccccccc-0000-4000-8000-000000000003"
	base := "/v1/studio/mixer/mixes/" + id
	var body map[string]any
	gets := 0
	f.extra["GET "+base] = func(w http.ResponseWriter, _ *http.Request) {
		if gets++; gets < 3 {
			fmt.Fprint(w, `{"id":"`+id+`","revision":7,"regens":[{"id":"g1","state":"running"}]}`)
			return
		}
		fmt.Fprint(w, `{"id":"`+id+`","revision":8,"regens":[]}`)
	}
	f.extra["POST "+base+"/regenerate"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"g1","state":"running"}`)
	}
	res, got := call(t, cs, "regenerate_part", map[string]any{"mix_id": id, "clips": []any{"c2"}, "mode": "repaint",
		"from": 10, "to": 14, "count": 2, "wait": true})
	if res.IsError || got["revision"] != float64(8) || fmt.Sprint(body) != "map[base_revision:7 clips:[c2] from:10 mode:repaint takes:2 to:14]" {
		t.Fatalf("%s %v %v", text(res), got, body)
	}
	// API 1.156: a new part by Lego, its track passed on
	body = nil
	res, _ = call(t, cs, "regenerate_part", map[string]any{"mix_id": id, "clips": []any{"c2"}, "mode": "new_part",
		"track": "strings", "from": 10, "to": 14})
	if res.IsError || fmt.Sprint(body) != "map[base_revision:8 clips:[c2] from:10 mode:new_part to:14 track:strings]" {
		t.Fatalf("%s %v", text(res), body)
	}
}
