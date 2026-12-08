package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Split stems (API 1.150, contracts/README.md "Stems"; plan 64 phase 6): the route's refusals, the fake workflow per
// model, each output filed as a stem of the take (title, class, stem, stem_of; a stem's own stem dropped elsewhere),
// a stem not split again, create_mix naming a track per stem, and the Assistant's split_stems.
func TestSplitStems(t *testing.T) {
	e := setup(t)
	song, image := e.audioTake(userA, 8), e.image(userA)
	e.exec(`UPDATE takes SET title = 'Hill theme' WHERE id = $1`, song)
	path := "/v1/studio/takes/" + song + "/stems"
	detail := func(path string, body any, want int) string {
		t.Helper()
		return fmt.Sprint(e.call(userA, "POST", path, body, want)["detail"])
	}
	e.host(time.Hour) // the fake runner is off
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	if got := detail(path, map[string]any{}, 409); got != "Can't split: no runner that can split is on; start the Mac's runner and ask again." {
		t.Fatal(got)
	}
	e.host(0)
	if got := detail("/v1/studio/takes/"+image+"/stems", map[string]any{}, 422); got != "Not audio" {
		t.Fatal(got)
	}
	if got := detail(path, map[string]any{"model": "spleeter"}, 422); got != "model: htdemucs or bs-roformer-sw" {
		t.Fatal(got)
	}
	long := e.audioTake(userA, 601)
	if got := detail("/v1/studio/takes/"+long+"/stems", map[string]any{}, 422); got != "Over 600 s" {
		t.Fatal(got)
	}
	e.call(userB, "POST", path, map[string]any{}, 404)

	run := e.call(userA, "POST", path, map[string]any{}, 202)
	runID, session := run["id"].(string), run["session_id"].(string)
	if run["workflow_id"] != "echo-split" || flatInputs(run) != "split.source=map[take_id:"+song+"]" {
		t.Fatal(run["workflow_id"], flatInputs(run))
	}
	e.relay()
	prefix := "u/" + userA + "/runs/" + runID + "/1/"
	e.emit(userA, session, runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	for i, s := range []string{"vocals", "drums", "bass", "other"} {
		e.emit(userA, session, runID, "output", 2+i, map[string]any{"index": i, "key": fmt.Sprintf("%s%d.wav", prefix, i),
			"kind": "audio", "bytes": 100, "audio": map[string]any{"duration_s": 8.0, "sample_rate": 44100, "channels": 2,
				"stem": s}})
	}
	e.emit(userA, session, runID, "status", 6, map[string]any{"status": "succeeded", "host": "fake"})
	done := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	outs := done["outputs"].([]any)
	if len(outs) != 4 {
		t.Fatal(done)
	}
	ids := []any{}
	for i, o := range outs {
		id := o.(map[string]any)["take_id"].(string)
		ids = append(ids, id)
		take := e.call(userA, "GET", "/v1/studio/takes/"+id, nil, 200)
		audio := take["audio"].(map[string]any)
		want := []string{"Vocals", "Drums", "Bass", "Other"}[i]
		if take["title"] != "Hill theme · "+want || take["sound"] != "music" || audio["stem_of"] != song ||
			audio["stem"] != []string{"vocals", "drums", "bass", "other"}[i] {
			t.Fatal(take["title"], take["sound"], audio)
		}
	}
	if got := detail("/v1/studio/takes/"+ids[0].(string)+"/stems", map[string]any{}, 422); got != "Already a stem" {
		t.Fatal(got)
	}

	// a stem on another workflow's output is dropped
	other := e.call(userA, "POST", "/v1/studio/sessions/"+session+"/runs", map[string]any{"workflow_id": "echo-sound"}, 202)
	oid := other["id"].(string)
	e.relay()
	e.emit(userA, session, oid, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, oid, "output", 2, map[string]any{"index": 0, "key": "u/" + userA + "/runs/" + oid + "/1/0.wav",
		"kind": "audio", "bytes": 100, "audio": map[string]any{"duration_s": 2.0, "sample_rate": 44100, "stem": "vocals"}})
	got := e.call(userA, "GET", "/v1/studio/runs/"+oid, nil, 200)["outputs"].([]any)[0].(map[string]any)["take_id"].(string)
	if a := e.call(userA, "GET", "/v1/studio/takes/"+got, nil, 200)["audio"].(map[string]any); a["stem"] != nil || a["stem_of"] != nil {
		t.Fatal(a)
	}

	if six := e.call(userA, "POST", path, map[string]any{"model": "bs-roformer-sw"}, 202); six["workflow_id"] != "echo-split-6" {
		t.Fatal(six["workflow_id"])
	}

	// the Mixer: a track per stem, named by its part; the mix's takes carry stem and stem_of
	mix := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": ids}, 201)
	tracks := mix["doc"].(map[string]any)["tracks"].([]any)
	if tr := tracks[1].(map[string]any); tr["name"] != "Drums" || tr["stem"] != "drums" {
		t.Fatal(tr)
	}
	if mt := mix["takes"].(map[string]any)[ids[1].(string)].(map[string]any); mt["stem"] != "drums" || mt["stem_of"] != song {
		t.Fatal(mt)
	}

	// the Assistant's split_stems answers the run, no card
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	ask := func(call string, args map[string]any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: "split_stems", Args: raw})
	}
	r := ask("1", map[string]any{"take_id": song, "model": "htdemucs"})
	raw, _ := json.Marshal(r.Result)
	var res map[string]any
	_ = json.Unmarshal(raw, &res)
	if r.Code != "" || r.Preview != nil || res["workflow_id"] != "echo-split" {
		t.Fatal(r)
	}
	if r := ask("2", map[string]any{"take_id": image}); r.Code != "invalid" || r.Result != nil {
		t.Fatal(r)
	}
}
