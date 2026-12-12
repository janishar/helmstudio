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

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Regenerate part (API 1.155, contracts/README.md "Mixer: regenerate"; plan 66 phases 2-4) in fake mode: a drum
// stem's range Via song (echo-repaint of its song, echo-split again, the drums filed as a version of the clip's take,
// the other stems deleted), placed as its own clip with crossfades in one studio revision (undo takes it back); the
// version swap's rule; the refusals; Stop; a failed run; a clip changed meanwhile; the Assistant's card.
func TestRegenerate(t *testing.T) {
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
			key := fmt.Sprintf("%s%d.wav", prefix, i) // its object, so a run may read it
			if err := e.store.Put(context.Background(), key, bytes.NewReader(make([]byte, 100)), 100, "audio/wav"); err != nil {
				t.Fatal(err)
			}
			e.emit(userA, session, runID, "output", next(), map[string]any{"index": i, "key": key,
				"kind": "audio", "bytes": 100, "audio": a})
		}
		e.emit(userA, session, runID, "status", next(), map[string]any{"status": "succeeded", "host": "fake"})
	}
	stems := func(n float64) []map[string]any {
		var out []map[string]any
		for _, s := range []string{"vocals", "drums", "bass", "other"} {
			out = append(out, map[string]any{"duration_s": n, "sample_rate": 44100, "channels": 2, "stem": s})
		}
		return out
	}
	split := e.call(userA, "POST", "/v1/studio/takes/"+song+"/stems", map[string]any{}, 202)["id"].(string)
	finish(split, stems(30)...)
	var ids []string
	for _, o := range e.call(userA, "GET", "/v1/studio/runs/"+split, nil, 200)["outputs"].([]any) {
		ids = append(ids, o.(map[string]any)["take_id"].(string))
	}
	drums := ids[1]
	mix := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": ids}, 201)
	mixID := mix["id"].(string)
	base := "/v1/studio/mixer/mixes/" + mixID
	regen := base + "/regenerate"
	detail := func(body map[string]any, want int) string {
		t.Helper()
		return fmt.Sprint(e.call(userA, "POST", regen, body, want)["detail"])
	}
	ask := func(over map[string]any) map[string]any {
		b := map[string]any{"base_revision": 1, "clips": []string{"c2"}, "mode": "repaint", "from": 10, "to": 14}
		for k, v := range over {
			b[k] = v
		}
		return b
	}

	// refusals
	for _, c := range []struct {
		body map[string]any
		want int
		why  string
	}{
		{ask(map[string]any{"base_revision": 2}), 409, "mix changed since you opened it (now revision 1)"}, // a revision ahead
		{ask(map[string]any{"to": 12}), 422, "Range 3-90 s"},
		{ask(map[string]any{"from": nil, "to": nil}), 422, "Range 3-90 s"},
		{ask(map[string]any{"from": 28, "to": 32}), 422, "Outside the clip"},
		{ask(map[string]any{"clips": []string{"c9"}}), 422, "That clip is gone."},
		{ask(map[string]any{"clips": []string{"c2", "c3"}, "via": "stem"}), 422, "Clips of different songs"},
		{ask(map[string]any{"keep": 0.5}), 422, "keep is for a cover"},
	} {
		if got := detail(c.body, c.want); got != c.why {
			t.Fatalf("%v: %q, want %q", c.body, got, c.why)
		}
	}
	e.call(userB, "POST", regen, ask(nil), 404)

	// Via song: the song repainted at the range in take time (the fake has no window), its style the song's title
	g := e.call(userA, "POST", regen, ask(nil), 202)
	runID := g["run_ids"].([]any)[0].(string)
	run := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	if g["state"] != "running" || g["via"] != "song" || g["step"] != "repaint" || run["workflow_id"] != "echo-repaint" ||
		flatInputs(run) != "prompt.text=Hill theme repaint.source=map[take_id:"+song+"] repaint.span=map[end:14 start:10]" {
		t.Fatal(g, run["workflow_id"], flatInputs(run))
	}
	got := e.call(userA, "GET", base, nil, 200)["regens"].([]any)
	if len(got) != 1 || got[0].(map[string]any)["id"] != g["id"] {
		t.Fatal(got)
	}
	finish(runID, map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	r := e.call(userA, "GET", base, nil, 200)["regens"].([]any)[0].(map[string]any)
	runs := r["run_ids"].([]any)
	if r["step"] != "split" || len(runs) != 2 {
		t.Fatal(r)
	}
	split2 := runs[1].(string)
	if w := e.call(userA, "GET", "/v1/studio/runs/"+split2, nil, 200)["workflow_id"]; w != "echo-split" {
		t.Fatal(w)
	}
	finish(split2, stems(30)...)
	var newIDs []string
	for _, o := range e.call(userA, "GET", "/v1/studio/runs/"+split2, nil, 200)["outputs"].([]any) {
		newIDs = append(newIDs, o.(map[string]any)["take_id"].(string))
	}
	m := e.call(userA, "GET", base, nil, 200)
	if m["revision"].(float64) != 2 || len(m["regens"].([]any)) != 0 {
		t.Fatal(m["revision"], m["regens"])
	}
	clips := m["doc"].(map[string]any)["tracks"].([]any)[1].(map[string]any)["clips"].([]any)
	shape := ""
	for _, c := range clips {
		c := c.(map[string]any)
		shape += fmt.Sprintf("%v@%v-%v/%v x%v ", c["id"], c["at"], c["in"], c["take_id"] == newIDs[1], c["crossfade"])
	}
	if shape != "c2@0-0/false x0.03 c5@10-10/true x0.03 c6@14-14/false x<nil> " {
		t.Fatal(shape)
	}
	if v := m["versions"].(map[string]any)[drums].([]any); len(v) != 2 || v[0] != drums || v[1] != newIDs[1] {
		t.Fatal(m["versions"])
	}
	take := e.call(userA, "GET", "/v1/studio/takes/"+newIDs[1], nil, 200)
	if a := take["audio"].(map[string]any); take["title"] != "Hill theme · Drums" || a["stem"] != "drums" || a["stem_of"] != song {
		t.Fatal(take["title"], a)
	}
	for _, i := range []int{0, 2, 3} {
		e.call(userA, "GET", "/v1/studio/takes/"+newIDs[i], nil, 404) // the split's other stems are gone
	}
	// the version keeps its new song as song_now: the next Via song on it repaints that song, not the first
	newSong := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)["outputs"].([]any)[0].(map[string]any)["take_id"].(string)
	e.exec(`UPDATE takes SET sound = 'music' WHERE id = $1`, newSong) // the fake's repaint makes a voice take
	g = e.call(userA, "POST", regen, ask(map[string]any{"base_revision": 2, "clips": []string{"c5"}}), 202)
	if fi := flatInputs(e.call(userA, "GET", "/v1/studio/runs/"+g["run_ids"].([]any)[0].(string), nil, 200)); fi !=
		"prompt.text=Hill theme repaint.source=map[take_id:"+newSong+"] repaint.span=map[end:14 start:10]" {
		t.Fatal(fi)
	}
	e.call(userA, "DELETE", regen+"/"+g["id"].(string), nil, 204)
	revs := e.call(userA, "GET", base+"/revisions", nil, 200)["revisions"].([]any)
	if rv := revs[0].(map[string]any); rv["by"] != "studio" || rv["ops_summary"] != "regenerate" {
		t.Fatal(rv)
	}

	// the version swap: a version only; back to the original and undo
	edit := func(set map[string]any, rev float64, want int) map[string]any {
		return e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": rev, "ops": []any{
			map[string]any{"op": "clip", "id": "c5", "set": set}}}, want)
	}
	if d := edit(map[string]any{"take_id": ids[0]}, 2, 422)["detail"]; d != "Not a version of this clip" {
		t.Fatal(d)
	}
	edit(map[string]any{"take_id": drums}, 2, 200)
	if d := detail(ask(map[string]any{"base_revision": 2, "clips": []string{"c5"}}), 409); d != "That clip changed." {
		t.Fatal(d) // alpha.15 row 7: the version switched since base_revision
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 3}, 200)
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 4}, 200)
	if n := len(e.call(userA, "GET", base, nil, 200)["doc"].(map[string]any)["tracks"].([]any)[1].(map[string]any)["clips"].([]any)); n != 1 {
		t.Fatal(n)
	}

	// Stop cancels its run; a failed run shows; Clear takes it off
	g = e.call(userA, "POST", regen, ask(map[string]any{"base_revision": 5, "mode": "cover", "keep": 0.7, "from": nil, "to": nil}), 202)
	stopped := g["run_ids"].([]any)[0].(string)
	if fi := flatInputs(e.call(userA, "GET", "/v1/studio/runs/"+stopped, nil, 200)); fi !=
		"prompt.text=Hill theme repaint.source=map[take_id:"+song+"] repaint.span=map[end:30 start:0]" {
		t.Fatal(fi)
	}
	e.call(userA, "DELETE", regen+"/"+g["id"].(string), nil, 204)
	if st := e.call(userA, "GET", "/v1/studio/runs/"+stopped, nil, 200)["status"]; st != "cancelled" {
		t.Fatal(st)
	}
	e.call(userA, "DELETE", regen+"/"+g["id"].(string), nil, 404)
	g = e.call(userA, "POST", regen, ask(map[string]any{"base_revision": 5}), 202)
	failing := g["run_ids"].([]any)[0].(string)
	e.relay()
	e.emit(userA, session, failing, "status", 1, map[string]any{"status": "failed", "host": "fake", "error": "out of memory"})
	if r := e.call(userA, "GET", base, nil, 200)["regens"].([]any)[0].(map[string]any); r["state"] != "failed" || r["error"] != "out of memory" {
		t.Fatal(r)
	}
	e.call(userA, "DELETE", regen+"/"+g["id"].(string), nil, 204)

	// the clip changed meanwhile: nothing placed, the takes stay
	g = e.call(userA, "POST", regen, ask(map[string]any{"base_revision": 5}), 202)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 5, "ops": []any{
		map[string]any{"op": "clip_delete", "ids": []string{"c2"}}}}, 200)
	finish(g["run_ids"].([]any)[0].(string), map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	r = e.call(userA, "GET", base, nil, 200)["regens"].([]any)[0].(map[string]any)
	sp := r["run_ids"].([]any)[1].(string)
	finish(sp, stems(30)...)
	m = e.call(userA, "GET", base, nil, 200)
	if r := m["regens"].([]any)[0].(map[string]any); r["state"] != "failed" || r["error"] != "Clip changed · in Gallery" || m["revision"].(float64) != 6 {
		t.Fatal(r, m["revision"])
	}
	// … but filed: the drums a version of the clip's take, the split's others gone
	if n := e.count(`SELECT count(*) FROM takes t JOIN take_parents p ON p.take_id = t.id WHERE t.run_id = $1
		AND t.deleted_at IS NULL AND p.parent_id = $2`, sp, drums); n != 1 ||
		e.count(`SELECT count(*) FROM takes WHERE run_id = $1 AND deleted_at IS NULL`, sp) != 1 {
		t.Fatal(n)
	}
	e.call(userA, "DELETE", regen+"/"+r["id"].(string), nil, 204)

	// alpha.15 row 7: an older revision rebases on the latest; its clip gone or its range off the clip there is a 409
	for _, c := range []struct {
		body map[string]any
		why  string
	}{
		{ask(map[string]any{"base_revision": 5}), "That clip is gone."},
		{ask(map[string]any{"clips": []string{"c3"}, "from": 28, "to": 32}), "Outside the clip"},
	} {
		if got := detail(c.body, 409); got != c.why {
			t.Fatalf("%v: %q, want %q", c.body, got, c.why)
		}
	}

	// … or the clip moved or slipped since (its range now covers other music): 409; a left trim that keeps the music is fine
	ops := func(rev float64, o ...map[string]any) {
		t.Helper()
		l := []any{}
		for _, x := range o {
			l = append(l, x)
		}
		e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": rev, "ops": l}, 200)
	}
	c3 := ask(map[string]any{"base_revision": 6, "clips": []string{"c3"}})
	ops(6, map[string]any{"op": "clip_move", "id": "c3", "at": 1}) // moved: 7
	if d := detail(c3, 409); d != "That clip changed." {
		t.Fatal(d)
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 7}, 200)                                                // 8
	ops(8, map[string]any{"op": "clip_trim", "id": "c3", "in": 2}, map[string]any{"op": "clip_move", "id": "c3", "at": 0}) // slipped: 9
	c3["base_revision"] = 8
	if d := detail(c3, 409); d != "That clip changed." {
		t.Fatal(d)
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 9}, 200) // 10
	ops(10, map[string]any{"op": "clip_trim", "id": "c3", "in": 2})         // a left trim: 11, the range's music kept
	c3["base_revision"] = 10
	g = e.call(userA, "POST", regen, c3, 202)
	e.call(userA, "DELETE", regen+"/"+g["id"].(string), nil, 204)
	c3["from"], c3["to"] = nil, nil // … but not the whole clip
	c3["mode"] = "cover"
	if d := detail(c3, 409); d != "That clip changed." {
		t.Fatal(d)
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 11}, 200) // 12

	// takes 2 (asked at revision 1, rebased on 12): one failing leaves the other running, which places; a chain that
	// fails stops the other take
	g = e.call(userA, "POST", regen, ask(map[string]any{"base_revision": 1, "clips": []string{"c3"}, "takes": 2}), 202)
	two := g["run_ids"].([]any)
	e.relay()
	e.emit(userA, session, two[0].(string), "status", 1, map[string]any{"status": "failed", "host": "fake", "error": "out of memory"})
	if r := e.call(userA, "GET", base, nil, 200)["regens"].([]any)[0].(map[string]any); r["state"] != "running" {
		t.Fatal(r)
	}
	finish(two[1].(string), map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	r = e.call(userA, "GET", base, nil, 200)["regens"].([]any)[0].(map[string]any)
	finish(r["run_ids"].([]any)[2].(string), stems(30)...)
	if m = e.call(userA, "GET", base, nil, 200); m["revision"].(float64) != 13 || len(m["regens"].([]any)) != 0 {
		t.Fatal(m["revision"], m["regens"])
	}

	// a whole song (not a stem): its own take, a voice is refused
	voice := e.audioTake(userA, 8)
	e.exec(`UPDATE takes SET sound = 'voice' WHERE id = $1`, voice)
	m2 := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": []string{song, voice}}, 201)
	b2 := "/v1/studio/mixer/mixes/" + m2["id"].(string) + "/regenerate"
	if d := e.call(userA, "POST", b2, map[string]any{"base_revision": 1, "clips": []string{"c2"}, "mode": "new_take"}, 422)["detail"]; d != "Music only" {
		t.Fatal(d)
	}
	g = e.call(userA, "POST", b2, map[string]any{"base_revision": 1, "clips": []string{"c1"}, "mode": "new_take", "text": "x"}, 202)
	if g["via"] != "stem" {
		t.Fatal(g)
	}
	finish(g["run_ids"].([]any)[0].(string), map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	m2 = e.call(userA, "GET", "/v1/studio/mixer/mixes/"+m2["id"].(string), nil, 200)
	c1 := m2["doc"].(map[string]any)["tracks"].([]any)[0].(map[string]any)["clips"].([]any)[0].(map[string]any)
	if c1["take_id"] == song || !slices.Contains(m2["versions"].(map[string]any)[c1["take_id"].(string)].([]any), any(song)) {
		t.Fatal(c1, m2["versions"])
	}
	// takes 2 whose chain fails (the clip gone): the other take is stopped
	e.exec(`UPDATE takes SET sound = 'music' WHERE id = $1`, c1["take_id"])
	g = e.call(userA, "POST", b2, map[string]any{"base_revision": 2, "clips": []string{"c1"}, "mode": "new_take", "takes": 2}, 202)
	two = g["run_ids"].([]any)
	e.call(userA, "POST", "/v1/studio/mixer/mixes/"+m2["id"].(string)+"/edits", map[string]any{"base_revision": 2, "ops": []any{
		map[string]any{"op": "clip_delete", "ids": []string{"c1"}}}}, 200)
	finish(two[0].(string), map[string]any{"duration_s": 30.0, "sample_rate": 48000, "channels": 2})
	if st := e.call(userA, "GET", "/v1/studio/runs/"+two[1].(string), nil, 200)["status"]; st != "cancelled" {
		t.Fatal(st)
	}

	// the Assistant: the generate card's preview, then the Yes queues it
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	args, _ := json.Marshal(map[string]any{"mix_id": mixID, "clips": []string{"c3"}, "mode": "repaint", "from": 2, "to": 8})
	call := &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:1", Tool: "regenerate_part", Args: args}
	p := e.service.Tool(context.Background(), call)
	raw, _ := json.Marshal(p.Preview)
	if p.Code != "" || string(raw) != `{"rows":[{"label":"Part","value":"Bass · 0:02–0:08"},{"label":"Mode","value":"Repaint"},`+
		`{"label":"Route","value":"Via song"},{"label":"Model","value":"XL turbo"},{"label":"Time","value":"about 5 s"}],"title":"Regenerate?"}` {
		t.Fatal(p.Code, p.Error, string(raw))
	}
	call.Confirmed = true
	p = e.service.Tool(context.Background(), call)
	raw, _ = json.Marshal(p.Result)
	if p.Code != "" || !json.Valid(raw) || len(e.call(userA, "GET", base, nil, 200)["regens"].([]any)) != 1 {
		t.Fatal(p.Code, p.Error, string(raw))
	}
}

// YuE2 (plan 69 phase 6, API 1.162) in fake mode (yue2 and yue2-cover stand in as echo-repaint's copies): New take on
// a YuE2 song reruns its own workflow with its own inputs and a new seed, placed whole and cut to the new length;
// `variant: yue2` covers any song with yue2-cover; a range, Repaint or Lego with it is refused; without it, Repaint
// and a ranged New take on a YuE2 song stay ACE-Step.
func TestRegenerateYuE2(t *testing.T) {
	e := setup(t)
	var flows map[string]any
	raw, err := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "registry", "workflows.valid.json"))
	if err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal(raw, &flows)
	list := flows["workflows"].([]any)
	for _, w := range list {
		if w := w.(map[string]any); w["id"] == "echo-repaint" {
			for _, id := range []string{"yue2", "yue2-cover"} {
				c := map[string]any{}
				for k, v := range w {
					c[k] = v
				}
				c["id"], c["title"], c["family"] = id, id, "yue2"
				c["nodes"] = map[string]any{"prompt": map[string]any{"kind": "prompt", "params": map[string]any{"text": ""}},
					"repaint": map[string]any{"kind": "echo/repaint", "in": map[string]any{"text": "prompt.text"},
						"params": map[string]any{"source": nil, "span": map[string]any{"start": 0, "end": 30}, "seed": -1}},
					"output": map[string]any{"kind": "output", "in": map[string]any{"media": "repaint.audio"}}}
				if id == "yue2-cover" { // the real workflow's transcribe node (its Plan), beside the echo that runs
					c["nodes"].(map[string]any)["transcribe"] = map[string]any{"kind": "yue2/transcribe",
						"params": map[string]any{"plan": "melody"}}
				}
				list = append(list, c)
			}
		}
	}
	flows["workflows"] = list
	raw, _ = json.Marshal(flows)
	if err := e.registry.SetRegistry("fake.fake.workflows", raw); err != nil {
		t.Fatal(err)
	}
	fixture, err := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "registry", "nodes.valid.json"))
	if err != nil {
		t.Fatal(err)
	}
	var nodes map[string]any
	_ = json.Unmarshal(fixture, &nodes)
	nodes["nodes"] = append(nodes["nodes"].([]any), map[string]any{"kind": "yue2/transcribe", "title": "Transcribe", "family": "yue2",
		"params": []any{map[string]any{"name": "plan", "type": "enum", "label": "Plan", "default": "melody", "enum": []string{"melody", "full"}},
			map[string]any{"name": "lyrics", "type": "text", "label": "Lyrics", "default": "", "max": 20}},
		"inputs": []any{}, "outputs": []any{map[string]any{"name": "score", "type": "Text"}}, "help": "Fake: only its Plan and Lyrics params are read (the echo node takes the song)."})
	raw, _ = json.Marshal(nodes)
	if err := e.registry.SetRegistry("fake.fake.nodes", raw); err != nil {
		t.Fatal(err)
	}
	song, other := e.audioTake(userA, 30), e.audioTake(userA, 30)
	e.exec(`UPDATE takes SET title = 'Rain', sound = 'music' WHERE id = ANY($1::uuid[])`, []string{song, other})
	e.exec(`UPDATE takes SET made_with = $2 WHERE id = $1`, song, map[string]any{"workflow_id": "yue2",
		"inputs": map[string]any{"prompt.text": "Folk", "repaint.seed": 31, "repaint.source": map[string]any{"take_id": other}}})
	session := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	mixID := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": []string{song, other}}, 201)["id"].(string)
	base := "/v1/studio/mixer/mixes/" + mixID
	ask := func(over map[string]any, want int) map[string]any {
		t.Helper()
		b := map[string]any{"base_revision": 1, "clips": []string{"c1"}, "mode": "new_take"}
		for k, v := range over {
			b[k] = v
		}
		return e.call(userA, "POST", base+"/regenerate", b, want)
	}
	runOf := func(g map[string]any) map[string]any {
		return e.call(userA, "GET", "/v1/studio/runs/"+g["run_ids"].([]any)[0].(string), nil, 200)
	}
	for _, over := range []map[string]any{
		{"variant": "yue2", "from": 2, "to": 8},
		{"variant": "yue2", "mode": "repaint", "from": 2, "to": 8},
		{"variant": "yue2", "mode": "new_part", "track": "strings", "from": 2, "to": 8},
	} {
		if d := ask(over, 422)["detail"]; d != "YuE2: whole song only" {
			t.Fatal(over, d)
		}
	}
	// without variant: Repaint and a ranged New take stay ACE-Step; another model asked for is that model
	for _, over := range []map[string]any{{"mode": "repaint", "from": 2, "to": 8}, {"from": 2, "to": 8}, {"variant": "xl-turbo"}} {
		g := ask(over, 202)
		if w := runOf(g)["workflow_id"]; w != "echo-repaint" {
			t.Fatal(over, w)
		}
		e.call(userA, "DELETE", base+"/regenerate/"+g["id"].(string), nil, 204)
	}
	// New take: the take's own workflow and inputs, a new seed; ~2x the song
	g := ask(nil, 202)
	run := runOf(g)
	if run["workflow_id"] != "yue2" || g["estimate_s"] != 60.0 ||
		flatInputs(run) != "prompt.text=Folk repaint.seed=-1 repaint.source=map[take_id:"+other+"]" {
		t.Fatal(run["workflow_id"], g["estimate_s"], flatInputs(run))
	}
	runID := run["id"].(string)
	e.relay()
	key := "u/" + userA + "/runs/" + runID + "/1/0.wav"
	if err := e.store.Put(context.Background(), key, bytes.NewReader(make([]byte, 100)), 100, "audio/wav"); err != nil {
		t.Fatal(err)
	}
	e.emit(userA, session, runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, runID, "output", 2, map[string]any{"index": 0, "key": key, "kind": "audio", "bytes": 100,
		"audio": map[string]any{"duration_s": 25.0, "sample_rate": 48000, "channels": 2}})
	e.emit(userA, session, runID, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	m := e.call(userA, "GET", base, nil, 200)
	c1 := m["doc"].(map[string]any)["tracks"].([]any)[0].(map[string]any)["clips"].([]any)[0].(map[string]any)
	if m["revision"] != 2.0 || len(m["regens"].([]any)) != 0 || c1["take_id"] == song || c1["out"] != 25.0 {
		t.Fatal(m["revision"], m["regens"], c1)
	}
	// undo, then the YuE2 version picked back by hand (another length, filed as the song's version)
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 2}, 200)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 3, "ops": []any{
		map[string]any{"op": "clip", "id": "c1", "set": map[string]any{"take_id": c1["take_id"]}},
		map[string]any{"op": "clip_trim", "id": "c1", "out": 25}}}, 200)

	// Cover with YuE2 on any song: yue2-cover, the song in its source, the style the text
	g = ask(map[string]any{"base_revision": 4, "clips": []string{"c2"}, "mode": "cover", "variant": "yue2", "text": "Jazz"}, 202)
	if run = runOf(g); run["workflow_id"] != "yue2-cover" || flatInputs(run) != "prompt.text=Jazz repaint.source=map[take_id:"+other+"]" {
		t.Fatal(run["workflow_id"], flatInputs(run))
	}

	// plan 69 phase 4: the cover's Plan, checked; a Source over 6:00 refused (the Mixer and POST …/runs alike)
	if d := ask(map[string]any{"base_revision": 4, "clips": []string{"c2"}, "mode": "cover", "variant": "yue2", "plan": "chords"}, 422)["detail"]; d != "plan is melody or full" {
		t.Fatal(d)
	}
	if run = runOf(ask(map[string]any{"base_revision": 4, "clips": []string{"c2"}, "mode": "cover", "variant": "yue2", "text": "Jazz", "plan": "full"}, 202)); !strings.Contains(flatInputs(run), "transcribe.plan=full") {
		t.Fatal(flatInputs(run)) // the Mixer's Plan reaches the transcribe node
	}
	long := e.audioTake(userA, 400)
	e.exec(`UPDATE takes SET sound = 'music' WHERE id = $1`, long)
	mix2 := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": []string{long}}, 201)["id"].(string)
	if d := e.call(userA, "POST", "/v1/studio/mixer/mixes/"+mix2+"/regenerate", map[string]any{"base_revision": 1,
		"clips": []string{"c1"}, "mode": "cover", "variant": "yue2", "plan": "full"}, 422)["detail"]; d != "Source over 6:00" {
		t.Fatal(d)
	}
	if d := e.call(userA, "POST", "/v1/studio/sessions/"+session+"/runs", map[string]any{"workflow_id": "yue2-cover",
		"inputs": map[string]any{"repaint.source": map[string]any{"take_id": long}}}, 422)["detail"]; d != "Source over 6:00" {
		t.Fatal(d)
	}
	// Cover… (POST …/use): the source in Source and, from a song run that sang, its lyrics
	e.exec(`UPDATE takes SET made_with = jsonb_set(made_with, '{inputs,compose.lyrics}', '"[verse]\nla la"') WHERE id = $1`, song)
	use := e.call(userA, "POST", "/v1/studio/takes/"+song+"/use", map[string]any{"workflow_id": "yue2-cover"}, 200)
	if in := use["inputs"].(map[string]any); in["compose.lyrics"] != "[verse]\nla la" || in["repaint.source"] == nil {
		t.Fatal(in)
	}
	if in := e.call(userA, "POST", "/v1/studio/takes/"+other+"/use", map[string]any{"workflow_id": "yue2-cover"}, 200)["inputs"].(map[string]any); in["compose.lyrics"] != nil {
		t.Fatal(in)
	}

	// plan 69 review: the cover sings the song's own words (none when it was instrumental), within the pack's cap
	yue := c1["take_id"].(string)
	cover := func(want int) map[string]any {
		return ask(map[string]any{"base_revision": 4, "clips": []string{"c2"}, "mode": "cover", "variant": "yue2", "text": "Jazz"}, want)
	}
	sang := func(inputs map[string]any) {
		e.exec(`UPDATE takes SET made_with = jsonb_build_object('inputs', $2::jsonb) WHERE id = $1`, other, inputs)
	}
	sang(map[string]any{"prompt.lyrics": "[verse]\nla la"})
	if in := flatInputs(runOf(cover(202))); !strings.Contains(in, "transcribe.lyrics=[verse]\nla la") {
		t.Fatal(in)
	}
	sang(map[string]any{"prompt.lyrics": "[verse]\nla la", "prompt.instrumental": true})
	if in := flatInputs(runOf(cover(202))); strings.Contains(in, "lyrics") {
		t.Fatal(in)
	}
	sang(map[string]any{"prompt.lyrics": strings.Repeat("la ", 10)})
	if d := cover(422)["detail"]; d != "Lyrics too long for YuE2" {
		t.Fatal(d)
	}
	sang(map[string]any{})
	// a stem alone (Via stem) is never YuE2's: it makes whole songs
	stem := e.audioTake(userA, 30)
	e.exec(`UPDATE takes SET sound = 'music', audio = audio || jsonb_build_object('stem', 'vocals', 'stem_of', $2::text) WHERE id = $1`, stem, song)
	mix3 := e.call(userA, "POST", "/v1/studio/mixer/mixes", map[string]any{"takes": []string{stem}}, 201)["id"].(string)
	if d := e.call(userA, "POST", "/v1/studio/mixer/mixes/"+mix3+"/regenerate", map[string]any{"base_revision": 1,
		"clips": []string{"c1"}, "mode": "cover", "variant": "yue2", "via": "stem"}, 422)["detail"]; d != "YuE2: whole song only" {
		t.Fatal(d)
	}
	// checkVersions: a take of the stack of another length without the parent link, or of another stem part, is no
	// version of the clip
	loose, part := e.audioTake(userA, 40), e.audioTake(userA, 40)
	e.exec(`UPDATE takes n SET stack_id = o.stack_id FROM takes o WHERE o.id = $1 AND n.id = ANY($2::uuid[])`, yue, []string{loose, part})
	e.exec(`UPDATE takes SET audio = audio || '{"stem": "drums"}' WHERE id = $1`, part)
	e.exec(`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)`, part, yue, userA)
	for _, id := range []string{loose, part} {
		if d := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 4, "ops": []any{
			map[string]any{"op": "clip", "id": "c1", "set": map[string]any{"take_id": id}}}}, 422)["detail"]; d != "Not a version of this clip" {
			t.Fatal(id, d)
		}
	}

	// the Assistant's card names YuE2
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	args, _ := json.Marshal(map[string]any{"mix_id": mixID, "clips": []string{"c2"}, "mode": "cover", "variant": "yue2"})
	p := e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:1",
		Tool: "regenerate_part", Args: args})
	if raw, _ = json.Marshal(p.Preview); p.Code != "" || !strings.Contains(string(raw), `{"label":"Model","value":"YuE2"}`) {
		t.Fatal(p.Code, p.Error, string(raw))
	}
}
