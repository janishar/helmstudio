package tests

import (
	"encoding/json"
	"fmt"
	"testing"
)

// Revoice in Magic and the Timeline (API 1.123, contracts/README.md "Revoice: Magic and the Timeline"): the speakers
// guessed from the dialogue tied to a shot, Sound › Revoice… as a board run of the shot (revoice_of, its refusals),
// and the Timeline's Use on clip: replace takes a revoice of the clip's own take.
func TestMagicRevoice(t *testing.T) {
	e := setup(t)
	e.host(0)
	video, audio := e.clipTake(userA, 5, true, nil), e.audioTake(userA, 8)
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`) // clipTake's objects are 5 bytes
	library := "/v1/studio/library"
	voice := e.call(userA, "POST", library, map[string]any{"kind": "voice", "group": "designed", "name": "Tom's voice",
		"voice": map[string]any{"design": "old shepherd", "clip": map[string]any{"take_id": audio, "in": 0.5, "out": 4},
			"consent": true}}, 201)["id"].(string)
	asset := func(id, name string, v any) map[string]any {
		return map[string]any{"id": id, "kind": "character", "name": name, "handle": id, "sheet": []string{e.image(userA)},
			"voice_id": v}
	}
	block := func(id, lane, kind, name string, request map[string]any, takes []string) map[string]any {
		request["kind"] = kind
		return map[string]any{"id": id, "lane": lane, "at": 0, "length": 120, "kind": kind, "name": name,
			"request": request, "takes": takes, "effects": []any{}}
	}
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes": []any{map[string]any{"id": "shots", "name": "Shots", "role": "shots"},
			map[string]any{"id": "voice", "name": "Voice", "role": "voice"}},
		"assets": []any{asset("tom", "Tom", voice), asset("pip", "Pip", nil)},
		"blocks": []any{
			block("s1", "shots", "video", "1 Meadow", map[string]any{"prompt": "Tom calls", "model": "echo-video"}, []string{video}),
			block("v1", "voice", "voice", "Morning · dialogue", map[string]any{"turns": []any{
				map[string]any{"speaker": "tom", "text": "Good morning!"}, map[string]any{"speaker": "pip", "text": "Baa!"},
				map[string]any{"speaker": "tom", "text": "Hello, Pip."}}}, []string{}),
		},
		"links": []any{map[string]any{"block": "v1", "to": []string{"s1"}}}, "transitions": []any{}, "notes": []string{},
	}
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Lamb", "doc": doc}, 201)
	boardID := board["id"].(string)
	base := "/v1/studio/magic/boards/" + boardID
	revision := func() float64 { return e.call(userA, "GET", base, nil, 200)["revision"].(float64) }
	on := "?board_id=" + boardID + "&block=s1"
	speakers := "/v1/studio/takes/" + video + "/speakers"

	// the scan, guessed: Tom first speaks first, then Pip
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	runID := e.call(userA, "POST", speakers+on, nil, 202)["run_id"].(string)
	run := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	e.relay()
	text, _ := json.Marshal(map[string]any{"duration_s": 5, "speakers": []any{
		map[string]any{"id": "S1", "spans": []any{map[string]any{"start": 0.0, "end": 2.0}}, "seconds": 2.0},
		map[string]any{"id": "S2", "spans": []any{map[string]any{"start": 2.5, "end": 5.0}}, "seconds": 2.5}},
		"others": []any{}, "overlaps": []any{}, "background_db": -60.0, "dialogue_db": -20.0, "separator": "htdemucs",
		"stems": map[string]any{}})
	answer := map[string]any{"tries": []any{map[string]any{"text": string(text), "error": nil}}, "seen": []any{},
		"tokens_in": 0, "tokens_out": 0, "seconds": 0}
	e.emit(userA, run["session_id"].(string), runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, run["session_id"].(string), runID, "status", 2, map[string]any{"status": "succeeded", "answer": answer})
	scan := e.call(userA, "GET", speakers+on, nil, 200)
	got := []string{}
	for _, s := range scan["speakers"].([]any) {
		sp := s.(map[string]any)
		got = append(got, fmt.Sprint(sp["label"], " ", sp["guess"]))
	}
	if fmt.Sprint(got) != fmt.Sprintf("[Tom map[asset:tom name:Tom voice_id:%s] Pip map[asset:pip name:Pip voice_id:<nil>]]", voice) {
		t.Fatal(got)
	}
	if plain := e.call(userA, "GET", speakers, nil, 200)["speakers"].([]any)[0].(map[string]any); plain["label"] != "Speaker 1" || plain["guess"] != nil {
		t.Fatal(plain)
	}
	e.call(userA, "GET", speakers+"?board_id="+boardID+"&block=nope", nil, 404)

	// Sound › Revoice…: a board run of the shot
	body := map[string]any{"revision": revision(), "speakers": []any{
		map[string]any{"id": "S1", "target": map[string]any{"voice_id": voice}},
		map[string]any{"id": "S2", "target": map[string]any{"keep": true}}}}
	if got := e.call(userA, "POST", base+"/blocks/v1/revoice", body, 422)["detail"]; got != "Morning is not a shot" {
		t.Fatal(got)
	}
	e.call(userA, "POST", base+"/blocks/zz/revoice", body, 404)
	started := e.call(userA, "POST", base+"/blocks/s1/revoice", body, 202)
	list := started["started"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["block"] != "s1" {
		t.Fatal(started)
	}
	rv := list[0].(map[string]any)["run_id"].(string)
	if e.count(`SELECT count(*) FROM magic_runs WHERE run_id = $1 AND block = 's1' AND revoice_of = $2`, rv, video) != 1 {
		t.Fatal("not indexed to the shot")
	}
	r := e.call(userA, "GET", "/v1/studio/runs/"+rv, nil, 200)
	if r["workflow_id"] != "echo-revoice" || r["session_id"] != board["session_id"] && board["session_id"] != nil {
		t.Fatal(r)
	}
	rows := r["inputs"].(map[string]any)["revoice.spans"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["target"].(map[string]any)["take_id"] != audio {
		t.Fatal(rows)
	}
	if got := e.call(userA, "POST", base+"/blocks/s1/revoice", body, 409)["detail"]; got != "1 Meadow is already running" {
		t.Fatal(got)
	}
	e.exec(`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE id = $1`, rv)
	e.exec(`UPDATE magic_boards SET doc = jsonb_set(doc, '{blocks,0,mute}', 'true') WHERE id = $1`, boardID)
	if got := e.call(userA, "POST", base+"/blocks/s1/revoice", body, 422)["detail"]; got != "Put sound back first" {
		t.Fatal(got)
	}

	// the Timeline's Use on clip: replace takes a revoice of the clip's own take, never another take's
	revoiced := e.clipTake(userA, 5, true, map[string]any{"workflow_id": "echo-revoice", "workflow_title": "Revoice (fake)",
		"inputs": map[string]any{"revoice.source": map[string]any{"take_id": video}}, "prompt": nil, "seed": nil, "model": nil})
	other := e.clipTake(userA, 5, true, nil)
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{video, other}}, 201)
	ids := clipIDs(tl)
	edit := func(clip string, want int) map[string]any {
		return e.call(userA, "POST", "/v1/studio/timelines/"+tl["id"].(string)+"/edits", map[string]any{"base_revision": 1,
			"dry_run": true, "ops": []any{map[string]any{"op": "replace", "clip": clip, "take_id": revoiced}}}, want)
	}
	if got := edit(ids[1], 422); got["code"] != "not_alternative" {
		t.Fatal(got)
	}
	edit(ids[0], 200)
}
