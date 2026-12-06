package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Code shots: sound from our models (plan 59 phase 6; contracts/README.md "Code shots: the writer", Sound): once the
// page is packed a shot with sound is held at step sound while its chained runs (the music, an effect per cue type)
// work in its session; when the last ends their takes fill the render's music and effects (a failed part left out,
// said in the note) and it renders; an Edit at the same length reuses the takes; Stop stops the chained runs; a
// style's music input is the music without any run.

// codePacked writes a shot's manifest and bundle as the workspace packs them and applies its done; it returns the
// shot's cmd.code.write.
func (e *env) codePacked(id string) message.CodeWrite {
	e.t.Helper()
	prefix := fmt.Sprintf("u/%s/code/%s/", userA, id)
	var w message.CodeWrite
	sent, _ := e.codeSent()
	_ = json.Unmarshal(sent["cmd.code.write "+id].Data, &w)
	var pack struct {
		Styles []struct {
			Options []map[string]any `json:"options"`
		} `json:"styles"`
	}
	raw, _ := os.ReadFile("../../plugins/code-styles/plugin.json")
	_ = json.Unmarshal(raw, &pack)
	inputs := []map[string]any{}
	for _, in := range w.Inputs {
		inputs = append(inputs, map[string]any{"take_id": in.TakeID, "path": "inputs/" + in.Name + ".wav", "kind": in.Kind})
	}
	manifest, _ := json.Marshal(map[string]any{"format": 1, "entry": "index.html", "width": w.Width, "height": w.Height,
		"fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "seed": w.Seed, "style": w.Style, "writer": w.Writer,
		"libs": []any{}, "files": []any{}, "inputs": inputs, "options": w.Options, "options_schema": pack.Styles[0].Options,
		"texts": w.Texts})
	_ = e.store.Put(context.Background(), prefix+"manifest.json", bytes.NewReader(manifest), int64(len(manifest)), "application/json")
	_ = e.store.Put(context.Background(), prefix+"bundle.zip", strings.NewReader("PK"), 2, "application/zip")
	e.codeEvent(userA, id, "done", map[string]any{"seq": 9, "bundle_key": prefix + "bundle.zip", "manifest": map[string]any{
		"width": w.Width, "height": w.Height, "fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "files": 3, "bytes": 900}})
	return w
}

// soundTake ends a released run with one WAV output of seconds (with its content hash, as a runner's) and returns its take.
func (e *env) soundTake(sid, runID string, seconds float64) string {
	e.t.Helper()
	e.relay()
	key, data := "u/"+userA+"/runs/"+runID+"/1/0.wav", []byte("RIFF wav of "+runID)
	_ = e.store.Put(context.Background(), key, bytes.NewReader(data), int64(len(data)), "audio/wav")
	e.emit(userA, sid, runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sid, runID, "output", 2, map[string]any{"index": 0, "key": key, "kind": "audio", "bytes": len(data),
		"etag": "0123456789abcdef0123456789abcdef", "audio": map[string]any{"duration_s": seconds, "sample_rate": 48000}})
	e.emit(userA, sid, runID, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	return e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)["outputs"].([]any)[0].(map[string]any)["take_id"].(string)
}

// soundRuns are a shot's chained runs, the music's first.
func (e *env) soundRuns(id string) (map[string]any, []map[string]any) {
	e.t.Helper()
	r := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)
	var out []map[string]any
	for _, s := range r["code"].(map[string]any)["sound_runs"].([]any) {
		out = append(out, e.call(userA, "GET", "/v1/studio/runs/"+s.(string), nil, 200))
	}
	return r, out
}

func TestCodeShotSound(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	// the plan counts the sound; a value it does not know is 422
	plan := e.shot(userA, map[string]any{"style": "cutline", "prompt": "t", "length_s": 4, "sound": "music_effects", "plan": true}, 200)
	if s, _ := plan["code"].(map[string]any)["sound_s"].(float64); s <= 0 {
		t.Fatal(plan)
	}
	if p := e.shot(userA, map[string]any{"style": "cutline", "prompt": "t", "plan": true}, 200); p["code"].(map[string]any)["sound_s"] != nil {
		t.Fatal(p)
	}
	e.shot(userA, map[string]any{"style": "cutline", "prompt": "t", "sound": "loud"}, 422)
	if st := e.call(userA, "GET", "/v1/studio/code/styles", nil, 200)["styles"].([]any)[0].(map[string]any); fmt.Sprint(st["sound"]) != "[music effects]" {
		t.Fatal(st)
	}

	// packed: held at sound while the music (instrumental, the style's line, its tempo as BPM, the shot's length and
	// seed) and the effect of its one cue type run in its session
	id := e.shot(userA, map[string]any{"style": "cutline", "prompt": "titles", "session_id": sid, "length_s": 4,
		"sound": "music_effects", "options": map[string]any{"tempo": 132}, "seed": 7}, 202)["id"].(string)
	e.codePacked(id)
	r, runs := e.soundRuns(id)
	code, progress := r["code"].(map[string]any), r["progress"].(map[string]any)
	if r["status"] != "queued" || code["step"] != "sound" || code["sound"] != "music_effects" || len(runs) != 2 ||
		progress["phase"] != "Sound 0/2" || progress["phase_id"] != "sound" {
		t.Fatal(r)
	}
	music, hit := runs[0], runs[1]
	if music["workflow_id"] != "echo-music" || music["session_id"] != sid || flatInputs(music) != "music.bpm=132 music.instrumental=true "+
		"music.seconds=4 music.seed=7 prompt.text=1960s crime caper soundtrack, baritone sax riff, hammond organ, tight snare, "+
		"finger snaps, electric bass, instrumental" {
		t.Fatal(flatInputs(music))
	}
	if hit["workflow_id"] != "echo-sound" || flatInputs(hit) != "prompt.text=rubber stamp thud on paper sound.seconds=2 sound.seed=8" {
		t.Fatal(flatInputs(hit))
	}
	if subjects, _ := e.relay(); strings.Count(strings.Join(subjects, " "), "cmd.run.fake.fake") < 1 {
		t.Fatal("sound not sent:", subjects)
	}
	// the music made, the effect failed: it renders with the music, and says what it left out
	musicTake := e.soundTake(sid, music["id"].(string), 4)
	if p := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)["progress"].(map[string]any); p["phase"] != "Sound 1/2" {
		t.Fatal(p)
	}
	e.relay()
	e.emit(userA, sid, hit["id"].(string), "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sid, hit["id"].(string), "status", 2, map[string]any{"status": "failed", "error": "sound: made to fail"})
	r = e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)
	if c := r["code"].(map[string]any); c["step"] != "render" || c["note"] != "No hit effect: sound: made to fail" {
		t.Fatal(r)
	}
	params := e.stored(id)["render"].Params
	if fmt.Sprint(params["music"]) != "[map[audio:map[take_id:"+musicTake+"]]]" || fmt.Sprint(params["effects"]) != "[]" ||
		params["bundle"] == "" {
		t.Fatal(params)
	}
	if subjects, _ := e.relay(); !strings.Contains(strings.Join(subjects, " "), "cmd.run.fake.fake") {
		t.Fatal("not released:", subjects, e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200))
	}
	take := e.takeOf(userA, sid, id)
	e.emit(userA, sid, id, "status", 3, map[string]any{"status": "succeeded"})
	if c := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)["code"].(map[string]any); c["sound"] != "music_effects" {
		t.Fatal(c)
	}

	// an Edit at its length: the music used again, only the effect made
	rid := e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{}, 202)["id"].(string)
	e.codePacked(rid)
	_, runs = e.soundRuns(rid)
	if len(runs) != 1 || runs[0]["workflow_id"] != "echo-sound" {
		t.Fatal(runs)
	}
	fx := e.soundTake(sid, runs[0]["id"].(string), 2)
	params = e.stored(rid)["render"].Params
	if fmt.Sprint(params["music"]) != "[map[audio:map[take_id:"+musicTake+"]]]" ||
		fmt.Sprint(params["effects"]) != "[map[audio:map[take_id:"+fx+"] type:hit]]" {
		t.Fatal(params)
	}
	// at another length the music is made again; Off makes none
	longer := e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{"length_s": 6}, 202)["id"].(string)
	e.codePacked(longer)
	if _, runs = e.soundRuns(longer); len(runs) != 2 {
		t.Fatal(runs)
	}
	quiet := e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{"sound": "off"}, 202)["id"].(string)
	e.codePacked(quiet)
	if c := e.call(userA, "GET", "/v1/studio/runs/"+quiet, nil, 200)["code"].(map[string]any); c["step"] != "render" || c["sound"] != nil {
		t.Fatal(c)
	}

	// Stop at sound stops its chained runs (no writer to stop)
	stop := e.shot(userA, map[string]any{"style": "cutline", "prompt": "x", "session_id": sid, "sound": "music"}, 202)["id"].(string)
	e.codePacked(stop)
	e.codeSent()
	_, runs = e.soundRuns(stop)
	e.call(userA, "POST", "/v1/studio/runs/"+stop+"/cancel", nil, 202)
	if r := e.call(userA, "GET", "/v1/studio/runs/"+runs[0]["id"].(string), nil, 200); r["status"] != "cancelled" {
		t.Fatal(r["status"])
	}
	if sent, _ := e.codeSent(); len(sent) != 0 {
		t.Fatal("a stop for a writer that ended:", sent)
	}

	// your music input is the music, with Sound off: no run made
	key := "u/" + userA + "/uploads/song.wav"
	_ = e.store.Put(context.Background(), key, strings.NewReader("RIFF"), 4, "audio/wav")
	song := utility.NewID()
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, etag)
		VALUES ($1, $2, 'audio', 'upload', 'song', $3, 'audio/wav', 4, true, 'e')`, song, userA, key)
	mine := e.shot(userA, map[string]any{"style": "cutline", "prompt": "y", "session_id": sid,
		"inputs": map[string]any{"music": song}}, 202)["id"].(string)
	e.codePacked(mine)
	if c := e.call(userA, "GET", "/v1/studio/runs/"+mine, nil, 200)["code"].(map[string]any); c["step"] != "render" || c["sound_runs"] != nil {
		t.Fatal(c)
	}
	if p := e.stored(mine)["render"].Params; fmt.Sprint(p["music"]) != "[map[audio:map[take_id:"+song+"]]]" {
		t.Fatal(p)
	}
}

// A failed music run and an effect model on no host: the shot still renders, the note says what was left out; music
// only packs no cues, effects do.
func TestCodeShotSoundMisses(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	var runs []map[string]any
	// a failed music run: the shot renders without music and says so
	// (a 4.21 s shot asks for 5 s of music: never shorter than the shot, so it never loops in the fade)
	lone := e.shot(userA, map[string]any{"style": "cutline", "prompt": "z", "session_id": sid, "sound": "music",
		"length_s": 4.2}, 202)["id"].(string)
	if e.codePacked(lone).Cues { // music only: the pack reads no cues
		t.Fatal("cues without effects")
	}
	if _, runs = e.soundRuns(lone); !strings.Contains(flatInputs(runs[0]), "music.seconds=5 ") {
		t.Fatal(flatInputs(runs[0]))
	}
	e.relay()
	e.emit(userA, sid, runs[0]["id"].(string), "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sid, runs[0]["id"].(string), "status", 2, map[string]any{"status": "failed", "error": "music: made to fail"})
	if c := e.call(userA, "GET", "/v1/studio/runs/"+lone, nil, 200)["code"].(map[string]any); c["step"] != "render" ||
		c["note"] != "No music: music: made to fail" {
		t.Fatal(c)
	}
	if p := e.stored(lone)["render"].Params; fmt.Sprint(p["music"]) != "[]" || fmt.Sprint(p["effects"]) != "[]" {
		t.Fatal(p)
	}
	e.relay()
	e.emit(userA, sid, lone, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sid, lone, "status", 2, map[string]any{"status": "failed", "error": "x"}) // the host is free again

	// an effect model on no host: the music is made, the effect is a note
	raw, _ := os.ReadFile("../../contracts/fixtures/registry/workflows.valid.json")
	var wfs map[string]any
	_ = json.Unmarshal(raw, &wfs)
	all := wfs["workflows"].([]any)
	wfs["workflows"] = slices.DeleteFunc(slices.Clone(all), func(w any) bool { return w.(map[string]any)["id"] == "echo-sound" })
	raw, _ = json.Marshal(wfs)
	if err := e.registry.SetRegistry("fake.fake.workflows", raw); err != nil {
		t.Fatal(err)
	}
	away := e.shot(userA, map[string]any{"style": "cutline", "prompt": "w", "session_id": sid, "sound": "music_effects"}, 202)["id"].(string)
	if !e.codePacked(away).Cues {
		t.Fatal("effects without cues")
	}
	_, runs = e.soundRuns(away)
	if len(runs) != 1 || runs[0]["workflow_id"] != "echo-music" {
		t.Fatal(runs)
	}
	full, _ := os.ReadFile("../../contracts/fixtures/registry/workflows.valid.json")
	if err := e.registry.SetRegistry("fake.fake.workflows", full); err != nil { // the host as it was: the music placed
		t.Fatal(err)
	}
	e.soundTake(sid, runs[0]["id"].(string), 4)
	if c := e.call(userA, "GET", "/v1/studio/runs/"+away, nil, 200)["code"].(map[string]any); c["step"] != "render" ||
		c["note"] != "No hit effect: Stable Audio 3 is on no host" {
		t.Fatal(c)
	}

}
