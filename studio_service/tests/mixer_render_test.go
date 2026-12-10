// The Mixer's render (API 1.149, plan 64 phase 5, contracts/README.md "Mixer: render"): the job each mode sends,
// the refusals, a mix's take, the stems ZIP's link, a send's stem takes and sequence, mix_frame, and the Assistant's
// render_mix, send_mix_to_timeline and mix_frame.
package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/helmstudio/helmgo/micro"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/api/studio/message"
)

func TestMixRender(t *testing.T) {
	e := setup(t)
	group := &micro.NatsJetStreamGroup{}
	p := studio.NewProjector(e.pool)
	p.Store = e.store
	p.MountMedia(group)
	song, rain, ref := e.audioTake(userA, 12), e.audioTake(userA, 6), e.audioTake(userA, 20)
	e.exec(`UPDATE takes SET facts = '{"facts": {"lufs": -18}}' WHERE id = $1`, song)
	const root = "/v1/studio/mixer/mixes"
	mix := e.call(userA, "POST", root, map[string]any{"name": "Hill", "takes": []string{song, rain}}, 201)
	base := root + "/" + mix["id"].(string)
	ops := []any{
		map[string]any{"op": "track", "id": "t1", "set": map[string]any{"name": "Vocals", "gain_db": -3}},
		map[string]any{"op": "send", "from": "t2", "bus": "b1", "set": map[string]any{}},
		map[string]any{"op": "bus", "id": "b1", "set": map[string]any{"effect": map[string]any{"room": "hall"}}},
		map[string]any{"op": "section_add", "section": map[string]any{"name": "Intro", "at": 0}},
		map[string]any{"op": "section_add", "section": map[string]any{"name": "Verse", "at": 4}},
		map[string]any{"op": "master", "set": map[string]any{"reference": map[string]any{"take_id": ref, "strength": 70, "match": true}}},
	}
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": ops}, 200)
	render := func(body map[string]any, want int) map[string]any {
		return e.call(userA, "POST", base+"/render", body, want)
	}

	render(map[string]any{"revision": 2, "mode": "master"}, 409) // no media env
	e.mediaHost(0)
	render(map[string]any{"revision": 1, "mode": "mix"}, 409)
	render(map[string]any{"revision": 2, "mode": "mix", "lufs": -14}, 422)
	render(map[string]any{"revision": 2, "mode": "stems", "name": "x"}, 422)
	render(map[string]any{"revision": 2, "mode": "bounce"}, 422)
	e.call(userB, "POST", base+"/render", map[string]any{"revision": 2, "mode": "mix"}, 404)

	// a master: the takes it reads once each (the reference last), the graph with its placeholders
	job := render(map[string]any{"revision": 2, "mode": "master", "lufs": -16, "name": "Hill final"}, 202)
	if job["kind"] != "mix" || job["mode"] != "master" || job["revision"].(float64) != 2 || job["mix_id"] != mix["id"] {
		t.Fatal(job)
	}
	_, sent := e.relay()
	var command struct {
		Inputs       []map[string]string `json:"inputs"`
		OutputPrefix string              `json:"output_prefix"`
		Mix          struct {
			Mode    string  `json:"mode"`
			Seconds float64 `json:"seconds"`
			Outputs []struct {
				Name string   `json:"name"`
				Args []string `json:"args"`
			} `json:"outputs"`
			Loudness map[string]any `json:"loudness"`
			Match    map[string]any `json:"match"`
		} `json:"mix"`
	}
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	m := command.Mix
	if len(command.Inputs) != 3 || m.Mode != "master" || m.Seconds != 14.52 || len(m.Outputs) != 1 ||
		m.Loudness["lufs"].(float64) != -16 || m.Match["reference"].(float64) != 2 || m.Match["strength"].(float64) != 0.7 ||
		!strings.Contains(strings.Join(m.Outputs[0].Args, " "), "{match},{loudness},alimiter") {
		t.Fatalf("%+v", command)
	}
	// alpha.15 row 8: the same request while it renders answers that job (a second click starts no render); a request
	// that differs (lufs, name, a Send to Timeline's mix) renders on its own
	if again := render(map[string]any{"revision": 2, "mode": "master", "lufs": -16, "name": "Hill final"}, 202); again["id"] != job["id"] {
		t.Fatal(again)
	}
	others := map[string]bool{job["id"].(string): true}
	for _, body := range []map[string]any{{"revision": 2, "mode": "master", "lufs": -14, "name": "Hill final"},
		{"revision": 2, "mode": "master", "lufs": -16, "name": "Hill loud"}, {"revision": 2, "mode": "mix"}} {
		others[render(body, 202)["id"].(string)] = true
	}
	if len(others) != 4 || e.count(`SELECT count(*) FROM media_jobs WHERE kind = 'mix' AND status = 'queued'`) != 4 {
		t.Fatal(others)
	}
	e.exec(`UPDATE media_jobs SET status = 'failed' WHERE kind = 'mix' AND id <> $1`, job["id"])
	jobID := job["id"].(string)
	prefix := "u/" + userA + "/mixes/" + jobID + "/"
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "running"})
	// API 1.163: a mix's progress is kept (seconds rendered of its passes' seconds)
	e.media(group, userA, jobID, "progress", 2, map[string]any{"frames": 12, "total": 42})
	if p := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)["progress"]; fmt.Sprint(p) != "map[frames:12 total:42]" {
		t.Fatal(p)
	}
	e.media(group, userA, jobID, "status", 3, map[string]any{"status": "succeeded", "result": map[string]any{
		"key": prefix + "mix.wav", "bytes": 4800, "etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e", "seconds": 14.52}})
	done := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	if done["status"] != "succeeded" || done["take_id"] == nil {
		t.Fatal(done)
	}
	take := e.call(userA, "GET", "/v1/studio/takes/"+done["take_id"].(string), nil, 200)
	audio := take["audio"].(map[string]any)
	if take["source"] != "mix" || take["title"] != "Hill final" || take["sound"] != "music" || audio["duration_s"].(float64) != 14.52 ||
		len(audio["sections"].([]any)) != 2 || len(take["parents"].([]any)) != 3 {
		t.Fatal(take)
	}

	// stems: no take, the ZIP's link once made
	job = render(map[string]any{"revision": 2, "mode": "stems"}, 202)
	_, sent = e.relay()
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	if len(command.Mix.Outputs) != 2 || command.Mix.Outputs[0].Name != "1 Vocals" || len(command.Inputs) != 2 {
		t.Fatalf("%+v", command.Mix)
	}
	jobID, prefix = job["id"].(string), "u/"+userA+"/mixes/"+job["id"].(string)+"/"
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "succeeded", "result": map[string]any{
		"key": prefix + "stems.zip", "bytes": 9600, "etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e"}})
	if done = e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200); done["take_id"] != nil ||
		!strings.Contains(fmt.Sprint(done["url"]), prefix+"stems.zip") {
		t.Fatal(done)
	}

	// a send: a stem take per track and a sequence of them, one audio track each
	job = render(map[string]any{"revision": 2, "mode": "send", "name": "Hill cut"}, 202)
	jobID, prefix = job["id"].(string), "u/"+userA+"/mixes/"+job["id"].(string)+"/"
	stems := []any{}
	for i := range 2 {
		stems = append(stems, map[string]any{"index": i, "key": fmt.Sprintf("%s%d.wav", prefix, i), "bytes": 4800,
			"etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e", "seconds": 14.52})
	}
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "succeeded", "result": map[string]any{"stems": stems}})
	done = e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	if done["status"] != "succeeded" || done["timeline_id"] == nil {
		t.Fatal(done)
	}
	tl := e.call(userA, "GET", "/v1/studio/timelines/"+done["timeline_id"].(string), nil, 200)
	tracks := tl["tracks"].([]any)
	first := tracks[1].(map[string]any)["clips"].([]any)[0].(map[string]any)["take_id"].(string)
	if tl["name"] != "Hill cut" || len(tracks) != 3 || tl["takes"].(map[string]any)[first].(map[string]any)["title"] != "Hill cut · Vocals" {
		t.Fatal(tl)
	}
	if ids := done["take_ids"].([]any); len(ids) != 2 || ids[0] != first {
		t.Fatal(done)
	}

	// API 1.154 takes (Send to Magic): rendered as a send, the stem takes only, no sequence
	job = render(map[string]any{"revision": 2, "mode": "takes"}, 202)
	_, sent = e.relay()
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	if job["mode"] != "takes" || command.Mix.Mode != "send" || len(command.Mix.Outputs) != 2 {
		t.Fatalf("%v %+v", job, command.Mix)
	}
	jobID, prefix = job["id"].(string), "u/"+userA+"/mixes/"+job["id"].(string)+"/"
	stems = []any{}
	for i := range 2 {
		stems = append(stems, map[string]any{"index": i, "key": fmt.Sprintf("%s%d.wav", prefix, i), "bytes": 4800,
			"etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e", "seconds": 14.52})
	}
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "succeeded", "result": map[string]any{"stems": stems}})
	done = e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	ids, _ := done["take_ids"].([]any)
	if done["status"] != "succeeded" || done["timeline_id"] != nil || len(ids) != 2 {
		t.Fatal(done)
	}
	if tk := e.call(userA, "GET", "/v1/studio/takes/"+ids[1].(string), nil, 200); !strings.HasPrefix(fmt.Sprint(tk["title"]), "Hill · ") {
		t.Fatal(tk)
	}

	// nothing audible is refused; the frame reads the loudness from the facts
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 2, "ops": []any{
		map[string]any{"op": "track", "id": "t1", "set": map[string]any{"mute": true}},
		map[string]any{"op": "track", "id": "t2", "set": map[string]any{"mute": true}}}}, 200)
	if r := render(map[string]any{"revision": 3, "mode": "mix"}, 422); r["detail"] != "Nothing plays: add a clip, or unmute a track." {
		t.Fatal(r)
	}
	f := e.call(userA, "GET", base+"/frame?at=5", nil, 200)
	v := f["tracks"].([]any)[0].(map[string]any)
	if f["section"] != "Verse" || v["lufs"].(float64) != -21 || v["audible"] != false || f["master"].(map[string]any)["lufs"] != nil {
		t.Fatal(f)
	}
	e.call(userA, "GET", base+"/frame?at=-1", nil, 422)

	// the Assistant: render_mix at the current revision, send_mix_to_timeline, mix_frame
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	n := 0
	ask := func(tool string, args map[string]any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		n++
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: fmt.Sprintf("%s:1:%d", thread, n), Tool: tool, Args: raw})
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 3}, 200)
	if r := ask("render_mix", map[string]any{"mix_id": mix["id"], "mode": "mix"}); r.Code != "" {
		t.Fatal(r)
	}
	// alpha.13 row 7: lufs null renders a master as mixed; null is for a master only
	if r := ask("render_mix", map[string]any{"mix_id": mix["id"], "mode": "master", "lufs": nil}); r.Code != "" {
		t.Fatal(r)
	}
	e.call(userA, "POST", base+"/render", map[string]any{"revision": 3, "mode": "mix", "lufs": nil}, 422)
	if r := ask("send_mix_to_timeline", map[string]any{"mix_id": mix["id"], "revision": 1}); r.Code != "conflict" {
		t.Fatal(r)
	}
	if r := ask("mix_frame", map[string]any{"mix_id": mix["id"], "at": 1}); r.Code != "" {
		t.Fatal(r)
	}
}
