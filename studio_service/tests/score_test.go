package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// scoreABC is a short score as YuE2 plans one (sections as % comments, Q: its tempo).
const scoreABC = "X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=86\nV: Vocal\nV: Ins\nK:G\n% intro\nV: Vocal\nz32|\nV: Ins\nZ|\n" +
	"% verse\nV: Vocal\nB32|\nV: Ins\nZ|\n%% [chorus]\nV: Vocal\nd32|\nV: Ins\nZ|\n"

// yue2Host publishes the yue2 pack (its canonical fixtures) on a live host mac, env torch.
func (e *env) yue2Host(age time.Duration) {
	e.t.Helper()
	for _, kind := range []string{"nodes", "workflows", "models"} {
		data, err := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "registry", "yue2."+kind+".valid.json"))
		if err == nil {
			err = e.registry.SetRegistry("mac.torch."+kind, data)
		}
		if err != nil {
			e.t.Fatal(err)
		}
	}
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "mac", "env": "torch", "state": "idle", "run_id": nil,
		"updated_at": time.Now().Add(-age).UTC(), "published_by": "test"})
	if err := e.registry.SetHost("mac.torch", value); err != nil {
		e.t.Fatal(err)
	}
}

// YuE2 score editing (API 1.162, plan 69 phase 5): a song's score kept on its take from evt.run.output (a bad one
// dropped, the song kept), GET …/score parsed, POST …/score's refusals and its yue2-score run (the take's own
// settings, the new ABC and plan) filed as a version of the take, the same 422s on POST …/runs, never a "Use in"
// offer, and the Assistant's get_score and render_score (the generate card first).
func TestScore(t *testing.T) {
	e := setup(t)
	e.yue2Host(0)
	ctx := context.Background()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	song := e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", map[string]any{"workflow_id": "yue2", "inputs": map[string]any{
		"prompt.text": "Folk, warm female voice", "seed.seed": 31, "compose.lyrics": "[Verse]\nla la", "compose.plan": "full"}}, 202)
	runID := song["id"].(string)
	e.relay()
	prefix := "u/" + userA + "/runs/" + runID + "/1/"
	_ = e.store.Put(ctx, prefix+"0.abc", strings.NewReader(scoreABC), int64(len(scoreABC)), "text/plain; charset=utf-8")
	_ = e.store.Put(ctx, prefix+"0.wav", strings.NewReader(strings.Repeat("R", 100)), 100, "audio/wav")
	e.emit(userA, sid, runID, "status", 1, map[string]any{"status": "running", "host": "mac"})
	audio := map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2}
	e.emit(userA, sid, runID, "output", 2, map[string]any{"index": 0, "key": prefix + "0.wav", "kind": "audio", "bytes": 100,
		"seed": 31, "audio": audio, "score": map[string]any{"key": prefix + "0.abc", "bytes": len(scoreABC), "plan": "full"}})
	e.emit(userA, sid, runID, "output", 3, map[string]any{"index": 1, "key": prefix + "1.wav", "kind": "audio", "bytes": 100,
		"seed": 32, "audio": audio, "score": map[string]any{"key": prefix + "0.abc", "bytes": 5, "plan": "full"}}) // not its own .abc
	e.emit(userA, sid, runID, "status", 4, map[string]any{"status": "succeeded", "host": "mac"})
	outs := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)["outputs"].([]any)
	take, plain := outs[0].(map[string]any)["take_id"].(string), outs[1].(map[string]any)["take_id"].(string)
	e.exec(`UPDATE takes SET sound = 'music' WHERE id = $1`, take) // the test projector has no registry to class it
	got := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)
	if sc, _ := got["score"].(map[string]any); sc == nil || sc["plan"] != "full" || sc["bytes"] != float64(len(scoreABC)) ||
		!strings.Contains(sc["url"].(string), "0.abc") {
		t.Fatal(got["score"])
	}
	if sc := e.call(userA, "GET", "/v1/studio/takes/"+plain, nil, 200)["score"]; sc != nil {
		t.Fatal("a score outside its output kept:", sc)
	}

	// read it
	path := "/v1/studio/takes/" + take + "/score"
	score := e.call(userA, "GET", path, nil, 200)
	sections, _ := json.Marshal(score["sections"])
	if score["abc"] != scoreABC || score["plan"] != "full" || score["tempo"] != 86.0 ||
		string(sections) != `[{"line":9,"name":"Intro"},{"line":14,"name":"Verse"},{"line":19,"name":"Chorus"}]` {
		t.Fatal(score)
	}
	detail := func(owner, method, path string, body any, want int) string {
		t.Helper()
		return fmt.Sprint(e.call(owner, method, path, body, want)["detail"])
	}
	if d := detail(userA, "GET", "/v1/studio/takes/"+plain+"/score", nil, 404); d != "No score" {
		t.Fatal(d)
	}
	e.call(userB, "GET", path, nil, 404)

	// render: the refusals
	for body, want := range map[string]string{`{"abc":" \n"}`: "Score empty", `{"abc":"` + strings.Repeat("a", 65537) + `"}`: "Score over 64 KB",
		`{"abc":"X:1","plan":"off"}`: "plan: full or melody"} {
		var b map[string]any
		_ = json.Unmarshal([]byte(body), &b)
		if d := detail(userA, "POST", path, b, 422); d != want {
			t.Errorf("%.40s: %q, want %q", body, d, want)
		}
	}
	if d := detail(userA, "POST", "/v1/studio/takes/"+plain+"/score", map[string]any{"abc": scoreABC}, 422); d != "No score" {
		t.Fatal(d)
	}
	e.call(userB, "POST", path, map[string]any{"abc": scoreABC}, 404)
	e.yue2Host(time.Hour)
	if d := detail(userA, "POST", path, map[string]any{"abc": scoreABC}, 409); d != "Can't render: no runner that can render is on; start the Mac's runner and ask again." {
		t.Fatal(d)
	}
	e.yue2Host(0)

	// render: the take's own settings, the new ABC and plan, the take in Source; filed as a version of it
	edited := strings.Replace(scoreABC, "Q:1/4=86", "Q:1/4=96", 1)
	run := e.call(userA, "POST", path, map[string]any{"abc": edited, "plan": "melody"}, 202)
	in := run["inputs"].(map[string]any)
	if run["workflow_id"] != "yue2-score" || run["session_id"] != sid || in["score.abc"] != edited || in["compose.plan"] != "melody" ||
		in["prompt.text"] != "Folk, warm female voice" || in["seed.seed"] != 31.0 || in["compose.lyrics"] != "[Verse]\nla la" ||
		fmt.Sprint(in["score.source"]) != "map[take_id:"+take+"]" {
		t.Fatal(run["workflow_id"], flatInputs(run))
	}
	if again := e.call(userA, "POST", path, map[string]any{"abc": edited}, 202); again["inputs"].(map[string]any)["compose.plan"] != "full" {
		t.Fatal("the score's own plan:", flatInputs(again))
	}
	rid := run["id"].(string)
	e.relay()
	rp := "u/" + userA + "/runs/" + rid + "/1/"
	e.emit(userA, sid, rid, "status", 1, map[string]any{"status": "running", "host": "mac"})
	e.emit(userA, sid, rid, "output", 2, map[string]any{"index": 0, "key": rp + "0.wav", "kind": "audio", "bytes": 100, "seed": 31,
		"audio": audio, "score": map[string]any{"key": rp + "0.abc", "bytes": len(edited), "plan": "melody"}})
	newTake := e.call(userA, "GET", "/v1/studio/runs/"+rid, nil, 200)["outputs"].([]any)[0].(map[string]any)["take_id"].(string)
	nt := e.call(userA, "GET", "/v1/studio/takes/"+newTake, nil, 200)
	if nt["stack_id"] != got["stack_id"] || nt["score"].(map[string]any)["plan"] != "melody" {
		t.Fatal(nt["stack_id"], got["stack_id"], nt["score"])
	}

	// POST …/runs: the same 422s; never a "Use in" offer
	if d := detail(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", map[string]any{"workflow_id": "yue2-score"}, 422); d != "Score empty" {
		t.Fatal(d)
	}
	uses, _ := json.Marshal(e.call(userA, "GET", "/v1/studio/takes/"+take+"/uses", nil, 200))
	if bytes.Contains(uses, []byte("yue2-score")) {
		t.Fatal(string(uses))
	}

	// the Assistant: get_score reads; render_score's card first, then the run
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	ask := func(call, tool string, args map[string]any, yes bool) (message.ToolsReply, map[string]any) {
		raw, _ := json.Marshal(args)
		r := e.service.Tool(ctx, &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:" + call, Tool: tool,
			Args: raw, Confirmed: yes})
		var res map[string]any
		raw, _ = json.Marshal(r.Result)
		_ = json.Unmarshal(raw, &res)
		return r, res
	}
	if r, res := ask("1", "get_score", map[string]any{"take_id": take}, false); r.Code != "" || res["tempo"] != 86.0 {
		t.Fatal(r)
	}
	if r, _ := ask("2", "get_score", map[string]any{"take_id": plain}, false); r.Code == "" || !strings.Contains(r.Error, "No score") {
		t.Fatal(r)
	}
	r, _ := ask("3", "render_score", map[string]any{"take_id": take, "abc": edited}, false)
	preview, _ := json.Marshal(r.Preview)
	if r.Code != "" || r.Result != nil || !strings.Contains(string(preview), "YuE2") || !strings.Contains(string(preview), "about 1 min") {
		t.Fatal(r, string(preview))
	}
	if r, res := ask("3", "render_score", map[string]any{"take_id": take, "abc": edited}, true); r.Code != "" || res["workflow_id"] != "yue2-score" {
		t.Fatal(r)
	}
	if r, _ := ask("4", "render_score", map[string]any{"take_id": take, "abc": " "}, false); r.Code == "" || !strings.Contains(r.Error, "Score empty") {
		t.Fatal(r)
	}
}
