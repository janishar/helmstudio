package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// alpha.13 rows 11-22: helm mcp's Create tools send the API what Generate, the library dialogs and the menus send.
func TestMCPCreateTools(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	defer func(p time.Duration) { pollEvery = p }(pollEvery)
	pollEvery = time.Millisecond
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	var got []string
	record := func(answer string, status int) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			delete(b, "version")
			got = append(got, fmt.Sprintf("%s %s %v", r.Method, r.URL.Path, b))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	lib := "/v1/studio/library"
	f.extra["POST "+lib] = record(`{"id":"`+id+`"}`, 201)
	f.extra["GET "+lib+"/"+id] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"`+id+`","kind":"element","group":"character","name":"Mara","handle":"mara","text":"red","version":2,
			"images":[{"take_id":"t1"}],"voice_id":null}`)
	}
	f.extra["PUT "+lib+"/"+id] = record(`{"id":"`+id+`"}`, 200)
	f.extra["DELETE "+lib+"/"+id] = record("", 204)
	jobs := 0
	f.extra["POST /v1/studio/takes/"+id+"/frame"] = record(`{"take":{"id":"f1"}}`, 200)
	f.extra["POST /v1/studio/takes/"+id+"/mux"] = record(`{"job":{"id":"j1","status":"queued"}}`, 202)
	f.extra["GET /v1/studio/media-jobs/j1"] = func(w http.ResponseWriter, _ *http.Request) {
		jobs++
		fmt.Fprintf(w, `{"id":"j1","status":%q,"take_id":"m1"}`, map[bool]string{true: "succeeded", false: "running"}[jobs > 1])
	}
	f.extra["POST /v1/studio/takes/"+id+"/reuse"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"workflow_id":"wq","inputs":{"gen.seed":7,"prompt.text":"a fox"},"looks":["l1"]}`)
	}
	f.extra["POST /v1/studio/takes/"+id+"/use"] = record(`{"workflow_id":"wq","inputs":{"edit.image":{"take_id":"`+id+`"}}}`, 200)
	f.extra["GET /v1/studio/workflows/wq"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"wq","nodes":{"gen":{"kind":"k","params":{"seed":-1}}},"node_schemas":{"k":{"params":[{"name":"seed","type":"seed"}]}},
			"studio":{"presets":{"Fast":{"gen.steps":4}}}}`)
	}
	f.extra["POST /v1/studio/sessions/s1/runs"] = record(`{"id":"r1","status":"succeeded"}`, 202)
	f.extra["POST /v1/studio/voices/design"] = record(`{"voice_id":"v1","session_id":"s9","started":[{"run_id":"r9"}],"seconds":null}`, 202)
	f.extra["POST /v1/studio/voices/save"] = record(`{"voice_id":"v1","name":"Nia"}`, 200)
	f.extra["PATCH /v1/studio/sessions/"+id] = record(`{"id":"`+id+`","title":"Moodboard"}`, 200)
	f.extra["DELETE /v1/studio/loras/"+id] = record("", 204)
	f.extra["GET /v1/studio/hosts"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"hosts":[{"name":"mac","admin":{"pins":[]}}]}`)
	}
	f.extra["GET /v1/studio/queue"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"runs":[]}`) }

	calls := []struct {
		tool string
		in   map[string]any
	}{
		{"add_to_library", map[string]any{"kind": "element", "group": "character", "name": "Mara", "handle": "mara",
			"notes": "red coat", "take_ids": []string{id}}},
		{"add_to_library", map[string]any{"kind": "voice", "name": "Nia", "clip": map[string]any{"take_id": id, "out": 8},
			"consent": true}},
		{"edit_library_item", map[string]any{"item_id": id, "name": "Mara B", "voice_id": "echo/ada"}},
		{"edit_library_item", map[string]any{"item_id": id, "delete": true}},
		{"mux_take", map[string]any{"take_id": id, "video_take_id": id}},
		{"run_workflow", map[string]any{"again": id, "use": map[string]any{"take_id": id}, "preset": "Fast", "count": 2,
			"inputs": map[string]any{"prompt.text": "a red fox"}}},
		{"design_voice", map[string]any{"name": "Nia", "design": "warm", "line": "Hello there."}},
		{"save_voice", map[string]any{"take_id": id, "consent": true}},
		{"rename_session", map[string]any{"session_id": id, "title": "Moodboard"}},
		{"edit_lora", map[string]any{"lora_id": id, "delete": true}},
	}
	for _, c := range calls {
		if res, _ := call(t, cs, c.tool, c.in); res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
	}
	runs := "POST /v1/studio/sessions/s1/runs map[inputs:map[edit.image:map[take_id:" + id + "] gen.seed:%d gen.steps:4 prompt.text:a red fox] looks:[l1] workflow_id:wq]"
	want := []string{
		"POST " + lib + " map[group:character handle:mara images:[map[take_id:" + id + "]] kind:element name:Mara text:red coat]",
		"POST " + lib + " map[group:cloned kind:voice name:Nia voice:map[clip:map[out:8 take_id:" + id + "] consent:true]]",
		"PUT " + lib + "/" + id + " map[group:character handle:mara images:[map[take_id:t1]] name:Mara B text:red voice_id:echo/ada]",
		"DELETE " + lib + "/" + id + " map[]",
		"POST /v1/studio/takes/" + id + "/mux map[video_take_id:" + id + "]",
		"POST /v1/studio/takes/" + id + "/use map[workflow_id:wq]",
		fmt.Sprintf(runs, 7), fmt.Sprintf(runs, 8),
		"POST /v1/studio/voices/design map[design:warm line:Hello there. name:Nia]",
		"POST /v1/studio/voices/save map[consent:true take_id:" + id + "]",
		"PATCH /v1/studio/sessions/" + id + " map[title:Moodboard]",
		"DELETE /v1/studio/loras/" + id + " map[]",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	// frame_take made at once; mux_take waited for its job's take
	if res, out := call(t, cs, "frame_take", map[string]any{"take_id": id, "at": "last"}); res.IsError || out["take_id"] != "f1" {
		t.Fatalf("frame_take %v %s", out, text(res))
	}
	jobs = 0
	if res, out := call(t, cs, "mux_take", map[string]any{"take_id": id, "video_take_id": id}); res.IsError || out["take_id"] != "m1" {
		t.Fatalf("mux_take %v %s", out, text(res))
	}
	// the hosts without their admin settings
	if res, out := call(t, cs, "hosts", map[string]any{}); res.IsError || strings.Contains(fmt.Sprint(out), "pins") || out["queue"] == nil {
		t.Fatalf("hosts %v %s", out, text(res))
	}
	// refused before any call: a voice without consent, a board's args without a board, an unknown preset
	for _, c := range []struct {
		tool, want string
		in         map[string]any
	}{
		{"add_to_library", "consent: true", map[string]any{"kind": "voice", "name": "N", "clip": map[string]any{"take_id": id}}},
		{"design_voice", "need board_id", map[string]any{"name": "N", "design": "x", "line": "y", "revision": 2}},
		{"run_workflow", "has no preset", map[string]any{"workflow_id": "wq", "preset": "Slow"}},
		{"save_workflow", "from (a copy) or workflow_id", map[string]any{"title": "x"}},
		{"edit_lora", "name or delete", map[string]any{"lora_id": id}},
	} {
		if res, _ := call(t, cs, c.tool, c.in); !res.IsError || !strings.Contains(text(res), c.want) {
			t.Errorf("%s: %q", c.tool, text(res))
		}
	}
}

// plan 70: edit_model turns a whole model off (PUT) or on (DELETE) and answers the model, re-read.
func TestMCPEditModel(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var got []string
	off := false
	rec := func(v bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			got = append(got, r.Method+" "+r.URL.Path)
			off = v
			w.WriteHeader(204)
		}
	}
	f.extra["PUT /v1/studio/models/flux-2/off"] = rec(true)
	f.extra["DELETE /v1/studio/models/flux-2/off"] = rec(false)
	f.extra["GET /v1/studio/models"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, `{"hosts":[],"licences":[],"models":[{"id":"x","off":false},{"id":"flux-2","off":%v}]}`, off)
	}
	for _, c := range []struct {
		set  map[string]any
		want bool
	}{{map[string]any{"off": true}, true}, {map[string]any{"off": nil}, false}} {
		res, out := call(t, cs, "edit_model", map[string]any{"model": "flux-2", "set": c.set})
		if res.IsError || out["id"] != "flux-2" || out["off"] != c.want {
			t.Fatalf("edit_model %v: %v %s", c.set, out, text(res))
		}
	}
	if strings.Join(got, ",") != "PUT /v1/studio/models/flux-2/off,DELETE /v1/studio/models/flux-2/off" {
		t.Fatalf("calls %v", got)
	}
	if res, _ := call(t, cs, "edit_model", map[string]any{"model": "flux-2", "set": map[string]any{"off": false}}); !res.IsError {
		t.Error("off: false accepted")
	}
}

// A copy with a graph is checked before it is made (a refused graph leaves no copy); a later run refused answers
// the runs already made with the error.
func TestMCPSaveWorkflowChecksFirstAndPartialRuns(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	posts, runs := 0, 0
	f.extra["GET /v1/studio/workflows/echo"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"echo","title":"Echo","family":"f","nodes":{}}`)
	}
	f.extra["POST /v1/studio/workflows/validate"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"can_save":false,"problems":[{"code":"cycle"}]}`)
	}
	f.extra["POST /v1/studio/workflows"] = func(w http.ResponseWriter, _ *http.Request) { posts++; w.WriteHeader(201) }
	res, _ := call(t, cs, "save_workflow", map[string]any{"from": "echo", "graph": map[string]any{"nodes": map[string]any{}}})
	if !res.IsError || !strings.Contains(text(res), "cycle") || posts != 0 {
		t.Fatalf("save_workflow: %q, %d copies", text(res), posts)
	}
	f.extra["GET /v1/studio/workflows/wq"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"wq","nodes":{},"node_schemas":{}}`)
	}
	f.extra["POST /v1/studio/sessions/s1/runs"] = func(w http.ResponseWriter, _ *http.Request) {
		if runs++; runs > 1 {
			w.WriteHeader(http.StatusConflict)
			fmt.Fprint(w, `{"detail":"no live host"}`)
			return
		}
		w.WriteHeader(202)
		fmt.Fprint(w, `{"id":"r1","status":"queued"}`)
	}
	res, out := call(t, cs, "run_workflow", map[string]any{"workflow_id": "wq", "session_id": "s1", "count": 2})
	if res.IsError || len(out["runs"].([]any)) != 1 || !strings.Contains(fmt.Sprint(out["error"]), "no live host") {
		t.Fatalf("run_workflow: %v %s", out, text(res))
	}
}
