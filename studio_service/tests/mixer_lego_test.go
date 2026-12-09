package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Lego (API 1.156, plan 66 phase 7) in fake mode (echo-repaint stands in, its source the first context take): a new
// part on a new track after the clip's, named by the part, one clip on the range; a stem's part made again via lego
// against its song's other stems, filed as its version and placed as a range; the refusals; the Assistant's card.
func TestRegenerateLego(t *testing.T) {
	e := setup(t)
	song := e.audioTake(userA, 30)
	e.exec(`UPDATE takes SET title = 'Hill theme', sound = 'music' WHERE id = $1`, song)
	session := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	seq := map[string]int{}
	finish := func(runID string, outs ...map[string]any) {
		t.Helper()
		e.relay()
		prefix := "u/" + userA + "/runs/" + runID + "/1/"
		next := func() int { seq[runID]++; return seq[runID] }
		e.emit(userA, session, runID, "status", next(), map[string]any{"status": "running", "host": "fake"})
		for i, a := range outs {
			key := fmt.Sprintf("%s%d.wav", prefix, i)
			if err := e.store.Put(context.Background(), key, bytes.NewReader(make([]byte, 100)), 100, "audio/wav"); err != nil {
				t.Fatal(err)
			}
			e.emit(userA, session, runID, "output", next(), map[string]any{"index": i, "key": key,
				"kind": "audio", "bytes": 100, "audio": a})
		}
		e.emit(userA, session, runID, "status", next(), map[string]any{"status": "succeeded", "host": "fake"})
	}
	var stems []map[string]any
	for _, s := range []string{"vocals", "drums", "bass", "other"} {
		stems = append(stems, map[string]any{"duration_s": 30.0, "sample_rate": 44100, "channels": 2, "stem": s})
	}
	split := e.call(userA, "POST", "/v1/studio/takes/"+song+"/stems", map[string]any{}, 202)["id"].(string)
	finish(split, stems...)
	var ids []string
	for _, o := range e.call(userA, "GET", "/v1/studio/runs/"+split, nil, 200)["outputs"].([]any) {
		ids = append(ids, o.(map[string]any)["take_id"].(string))
	}
	mixID := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": ids}, 201)["id"].(string)
	base := "/v1/studio/mixer/mixes/" + mixID
	regen := base + "/regenerate"
	part := map[string]any{"base_revision": 1, "clips": []string{"c2"}, "mode": "new_part", "track": "strings", "from": 10, "to": 14}
	with := func(over map[string]any) map[string]any {
		b := map[string]any{}
		for k, v := range part {
			b[k] = v
		}
		for k, v := range over {
			b[k] = v
		}
		return b
	}
	for _, c := range []struct {
		body map[string]any
		why  string
	}{
		{with(map[string]any{"track": nil}), "Name the part"},
		{with(map[string]any{"mode": "repaint"}), "track is for new_part"},
		{with(map[string]any{"from": nil, "to": nil}), "Range 3-90 s"},
		{with(map[string]any{"clips": []string{"c1", "c2"}}), "One clip for a new part"},
		{with(map[string]any{"mode": "cover", "track": nil, "via": "lego", "from": nil, "to": nil}), "Lego can't cover"},
		{with(map[string]any{"mode": "repaint", "track": nil, "via": "lego", "clips": []string{"c4"}}), "Lego can't make other"},
		{with(map[string]any{"mode": "repaint", "track": nil, "variant": "xl-base"}), "variant is turbo-2b, xl-turbo or xl-sft"},
		{with(map[string]any{"variant": "nope"}), "variant is turbo-2b, xl-turbo, xl-sft, base-2b, xl-base or yue2"},
	} {
		if got := e.call(userA, "POST", regen, c.body, 422)["detail"]; got != c.why {
			t.Fatalf("%v: %q, want %q", c.body, got, c.why)
		}
	}

	// a new part: every stem of the song under the range is its context; a new track after the drums
	g := e.call(userA, "POST", regen, part, 202)
	runID := g["run_ids"].([]any)[0].(string)
	run := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	if g["via"] != "lego" || g["track"] != "strings" || g["mode"] != "new_part" || run["workflow_id"] != "echo-repaint" ||
		flatInputs(run) != "prompt.text=strings repaint.source=map[take_id:"+ids[0]+"] repaint.span=map[end:14 start:10]" {
		t.Fatal(g, run["workflow_id"], flatInputs(run))
	}
	finish(runID, map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	m := e.call(userA, "GET", base, nil, 200)
	tracks := m["doc"].(map[string]any)["tracks"].([]any)
	nt := tracks[2].(map[string]any)
	c := nt["clips"].([]any)[0].(map[string]any)
	if m["revision"].(float64) != 2 || len(tracks) != 5 || nt["name"] != "Strings" || len(m["regens"].([]any)) != 0 ||
		fmt.Sprint(c["at"], c["in"], c["out"]) != "10 10 14" {
		t.Fatal(m["revision"], len(tracks), nt, m["regens"])
	}
	if take := e.call(userA, "GET", "/v1/studio/takes/"+c["take_id"].(string), nil, 200); take["title"] != "Hill theme · Strings" {
		t.Fatal(take["title"])
	}

	// via lego: the bass made again against the vocals, drums and other (not itself), filed as its version
	g = e.call(userA, "POST", regen, map[string]any{"base_revision": 2, "clips": []string{"c3"}, "mode": "repaint",
		"via": "lego", "from": 10, "to": 14, "text": "walking upright bass"}, 202)
	runID = g["run_ids"].([]any)[0].(string)
	if fi := flatInputs(e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)); g["track"] != "bass" ||
		fi != "prompt.text=walking upright bass repaint.source=map[take_id:"+ids[0]+"] repaint.span=map[end:14 start:10]" {
		t.Fatal(g, fi)
	}
	finish(runID, map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	m = e.call(userA, "GET", base, nil, 200)
	if v, _ := m["versions"].(map[string]any)[ids[2]].([]any); m["revision"].(float64) != 3 || len(v) != 2 {
		t.Fatal(m["revision"], m["versions"], m["regens"])
	}

	// the Assistant's card: Lego and the part, the 2B base
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	args, _ := json.Marshal(map[string]any{"mix_id": mixID, "clips": []string{"c1"}, "mode": "new_part", "track": "brass",
		"from": 4, "to": 12})
	p := e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:1",
		Tool: "regenerate_part", Args: args})
	raw, _ := json.Marshal(p.Preview)
	if p.Code != "" || string(raw) != `{"rows":[{"label":"Part","value":"Vocals · 0:04–0:12"},{"label":"Mode","value":"New part"},`+
		`{"label":"Route","value":"Lego · Brass"},{"label":"Model","value":"2B base"},{"label":"Time","value":"about 23 s"}],"title":"Regenerate?"}` {
		t.Fatal(p.Code, p.Error, string(raw))
	}
	args, _ = json.Marshal(map[string]any{"mix_id": mixID, "clips": []string{"c1"}, "mode": "new_part", "track": "brass",
		"from": 4, "to": 12, "variant": "xl-base"}) // API 1.157
	p = e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:2",
		Tool: "regenerate_part", Args: args})
	if raw, _ = json.Marshal(p.Preview); !bytes.Contains(raw, []byte(`{"label":"Model","value":"XL base"}`)) {
		t.Fatal(p.Code, p.Error, string(raw))
	}
}
