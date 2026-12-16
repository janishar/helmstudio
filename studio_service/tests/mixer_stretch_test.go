// The Mixer's stretch versions and sidechain (API 1.174, plan 85, contracts/README.md "Mixer: stretch, sidechain and
// record"): a stretch's job started once per key after a write (none without a runner), Mix.stretches as it goes, the
// render's 409s and its version input, POST …/stretch, Delete unused and the source's delete.
package tests

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/helmgo/micro"

	"github.com/helmstudio/studio_service/api/studio"
)

// stretchHost publishes the fake env with a media worker that runs stretch jobs.
func (e *env) stretchHost() {
	e.t.Helper()
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "fake", "env": "fake", "state": "idle", "run_id": nil,
		"updated_at": time.Now().UTC(), "published_by": "test",
		"media": map[string]any{"ffmpeg": "7.1", "encoders": []string{"libx264"}, "stretch": true}})
	if err := e.registry.SetHost("fake.fake", value); err != nil {
		e.t.Fatal(err)
	}
}

func TestMixStretch(t *testing.T) {
	e := setup(t)
	e.gallery.SetDeleted(e.service.FillDeleted) // as startup wires it
	group := &micro.NatsJetStreamGroup{}
	p := studio.NewProjector(e.pool)
	p.Store = e.store
	p.MountMedia(group)
	song, bass := e.audioTake(userA, 12), e.audioTake(userA, 8)
	const root = "/v1/studio/mixer/mixes"
	mix := e.call(userA, "POST", root, map[string]any{"takes": []string{song, bass}}, 201)
	base := root + "/" + mix["id"].(string)
	rev := 1
	edit := func(want int, ops ...map[string]any) map[string]any {
		t.Helper()
		out := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": rev, "ops": ops}, want)
		if want == 200 {
			rev++
		}
		return out
	}
	stretch := func(clip string, set map[string]any) map[string]any {
		return map[string]any{"op": "clip", "id": clip, "set": map[string]any{"stretch": set}}
	}
	jobs := func() int { return e.count(`SELECT count(*) FROM media_jobs WHERE kind = 'stretch'`) }
	stretches := func() []any { return e.call(userA, "GET", base, nil, 200)["stretches"].([]any) }

	// no runner can stretch: the edit is kept, its state failed, no job; render and Retry say why
	out := edit(200, map[string]any{"op": "track", "id": "t1", "set": map[string]any{"name": "Vocals"}},
		map[string]any{"op": "track", "id": "t2", "set": map[string]any{"name": "Bass"}}, stretch("c1", map[string]any{"ratio": 1.2}))
	if out["summary"] != "Renamed tone to Vocals; renamed tone to Bass; Vocals 1 stretch 120 %" {
		t.Fatal(out["summary"])
	}
	st := stretches()
	if s := st[0].(map[string]any); len(st) != 1 || s["state"] != "failed" || s["error"] != "No runner can stretch: start the Mac's runner." ||
		s["take_id"] != song || s["ratio"] != 1.2 || s["formants"] != true || jobs() != 0 {
		t.Fatal(st)
	}
	if r := e.call(userA, "POST", base+"/render", map[string]any{"revision": rev, "mode": "mix"}, 409); r["detail"] != "Stretch failed on Vocals 1: Retry or reset it." {
		t.Fatal(r)
	}
	e.call(userA, "POST", base+"/stretch", map[string]any{"clip": "c1"}, 409)

	// a runner: Retry starts it once; asked again it answers the same job
	e.stretchHost()
	run := e.call(userA, "POST", base+"/stretch", map[string]any{"clip": "c1"}, 202)
	if run["state"] != "running" || run["job_id"] == nil || run["progress"] != float64(0) {
		t.Fatal(run)
	}
	if again := e.call(userA, "POST", base+"/stretch", map[string]any{"clip": "c1"}, 202); again["job_id"] != run["job_id"] || jobs() != 1 {
		t.Fatal(again)
	}
	_, sent := e.relay()
	var command struct {
		Kind         string              `json:"kind"`
		Inputs       []map[string]string `json:"inputs"`
		OutputPrefix string              `json:"output_prefix"`
		Stretch      map[string]any      `json:"stretch"`
	}
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	jobID := run["job_id"].(string)
	prefix := "u/" + userA + "/stretches/" + jobID + "/"
	if command.Kind != "stretch" || len(command.Inputs) != 1 || !strings.HasSuffix(command.Inputs[0]["key"], ".wav") ||
		command.OutputPrefix != prefix || command.Stretch["ratio"] != 1.2 || command.Stretch["formants"] != true {
		t.Fatalf("%+v", command)
	}
	if j := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200); j["kind"] != "stretch" || j["source_take_id"] != song {
		t.Fatal(j)
	}

	// another clip of the same key reuses it; a dry run of a new key warns and starts nothing
	edit(200, map[string]any{"op": "track_add", "track": map[string]any{"name": "Copy"}},
		map[string]any{"op": "clip_add", "track": "t3", "clip": map[string]any{"take_id": song, "at": 0, "out": 5}},
		stretch("c3", map[string]any{"ratio": 1.2}))
	try := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": rev, "dry_run": true,
		"ops": []any{stretch("c3", map[string]any{"ratio": 1.5})}}, 200)
	if w := try["warnings"].([]any); len(w) != 2 || w[0] != "Vocals 1 renders a stretch" || w[1] != "Copy 1 renders a stretch" || jobs() != 1 {
		t.Fatal(w, jobs())
	}
	if st = stretches(); len(st) != 1 {
		t.Fatal(st)
	}

	// while it renders: progress, and the render waits
	if r := e.call(userA, "POST", base+"/render", map[string]any{"revision": rev, "mode": "mix"}, 409); r["detail"] != "Still stretching Vocals 1." {
		t.Fatal(r)
	}
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "running"})
	e.media(group, userA, jobID, "progress", 2, map[string]any{"frames": 1, "total": 3})
	if s := stretches()[0].(map[string]any); s["state"] != "running" || s["progress"] != 0.333 {
		t.Fatal(s)
	}
	e.media(group, userA, jobID, "status", 3, map[string]any{"status": "succeeded", "result": map[string]any{
		"key": prefix + "stretch.flac", "bytes": 100, "etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e", "seconds": 14.4}})
	got := e.call(userA, "GET", base, nil, 200)
	s := got["stretches"].([]any)[0].(map[string]any)
	version, _ := s["version_id"].(string)
	if s["state"] != "ready" || s["progress"] != float64(1) || version == "" || got["takes"].(map[string]any)[version] == nil {
		t.Fatal(s)
	}
	take := e.call(userA, "GET", "/v1/studio/takes/"+version, nil, 200)
	if take["stretch_of"] != song || take["stretch"].(map[string]any)["ratio"] != 1.2 || take["content_type"] != "audio/flac" ||
		take["audio"].(map[string]any)["duration_s"] != 14.4 || take["title"] != "tone · 120 %" {
		t.Fatal(take)
	}
	for _, it := range e.call(userA, "GET", "/v1/studio/takes?kind=audio", nil, 200)["takes"].([]any) {
		if it.(map[string]any)["id"] == version {
			t.Fatal("a stretch version in the gallery")
		}
	}
	// the render reads the version for each stretched clip
	e.call(userA, "POST", base+"/render", map[string]any{"revision": rev, "mode": "mix"}, 202)
	_, sent = e.relay()
	var mixCmd struct {
		Inputs []map[string]string `json:"inputs"`
	}
	_ = json.Unmarshal(sent[len(sent)-1].Data, &mixCmd)
	if len(mixCmd.Inputs) != 2 || mixCmd.Inputs[0]["key"] != prefix+"stretch.flac" {
		t.Fatalf("%+v", mixCmd)
	}

	// refusals: another user's mix, a clip unknown or not stretched; regenerate on a stretched clip
	e.call(userB, "POST", base+"/stretch", map[string]any{"clip": "c1"}, 404)
	e.call(userA, "POST", root+"/nope/stretch", map[string]any{"clip": "c1"}, 404)
	e.call(userA, "POST", base+"/stretch", map[string]any{"clip": "c9"}, 404)
	if r := e.call(userA, "POST", base+"/stretch", map[string]any{"clip": "c2"}, 422); r["detail"] != "Not stretched" {
		t.Fatal(r)
	}
	e.exec(`UPDATE takes SET sound = 'music'`)
	if r := e.call(userA, "POST", base+"/regenerate", map[string]any{"base_revision": rev, "clips": []string{"c1"}, "mode": "cover"}, 422); r["detail"] != "Reset stretch first" {
		t.Fatal(r)
	}

	// a sidechain: its refusals in the mixer's words, its summary
	if r := edit(422, map[string]any{"op": "compressor", "track": "t1", "set": map[string]any{"key": "t1"}}); r["detail"] != "Vocals can't key itself." {
		t.Fatal(r)
	}
	if r := edit(200, map[string]any{"op": "compressor", "track": "t1", "set": map[string]any{"key": "t2"}}); r["summary"] != "Vocals compressor keyed by Bass; Vocals Comp" {
		t.Fatal(r["summary"])
	}
	if r := edit(422, map[string]any{"op": "compressor", "track": "t2", "set": map[string]any{"key": "t1"}}); r["detail"] != "That makes a loop: Bass keys Vocals." {
		t.Fatal(r)
	}

	// a new key starts its job on the write; Delete unused takes the version no clip plays
	edit(200, stretch("c1", map[string]any{"ratio": 1.5}), stretch("c3", map[string]any{"ratio": 1.5}))
	if jobs() != 2 {
		t.Fatal(jobs())
	}
	e.call(userA, "DELETE", "/v1/studio/takes/"+song+"/stretches?unused=false", nil, 422)
	e.call(userB, "DELETE", "/v1/studio/takes/"+song+"/stretches?unused=true", nil, 404)
	if gone := e.call(userA, "DELETE", "/v1/studio/takes/"+song+"/stretches?unused=true", nil, 200); gone["deleted"] != float64(1) ||
		gone["bytes"] != float64(100) {
		t.Fatal(gone)
	}
	e.call(userA, "GET", "/v1/studio/takes/"+version, nil, 404)

	// the source's delete takes its versions
	job2 := e.call(userA, "GET", base, nil, 200)["stretches"].([]any)[0].(map[string]any)["job_id"].(string)
	e.media(group, userA, job2, "status", 1, map[string]any{"status": "succeeded", "result": map[string]any{
		"key": "u/" + userA + "/stretches/" + job2 + "/stretch.flac", "bytes": 100, "seconds": 18}})
	v2 := e.call(userA, "GET", base, nil, 200)["stretches"].([]any)[0].(map[string]any)["version_id"].(string)
	e.call(userA, "DELETE", "/v1/studio/takes/"+song, nil, 204)
	e.call(userA, "GET", "/v1/studio/takes/"+v2, nil, 404)
}
