package tests

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Revoice (API 1.122, contracts/README.md "Revoice"; plan 47): the scan kept per take and separator, its states and
// refusals; the revoice run's spans rows expanded from the picks (a library voice's clip, a take's part with the
// clone tick, other sounds given to a speaker), its refusals, the title of its take; the Assistant's two tools.
func TestRevoice(t *testing.T) {
	e := setup(t)
	video, audio := e.clipTake(userA, 5, true, nil), e.audioTake(userA, 8)
	image := e.image(userA)
	sized := func() { e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`) } // clipTake's objects are 5 bytes ("0.mp4")
	sized()
	speakers := "/v1/studio/takes/" + video + "/speakers"
	detail := func(path string, body any, want int) string {
		t.Helper()
		return fmt.Sprint(e.call(userA, "POST", path, body, want)["detail"])
	}
	e.host(time.Hour) // the fake runner is off
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	if got := detail(speakers, nil, 409); got != "Can't find speakers: no runner that can revoice is on; start the Mac's runner and ask again." {
		t.Fatal(got)
	}
	e.host(0)
	if got := detail("/v1/studio/takes/"+image+"/speakers", nil, 422); got != "take "+image+" is image; Revoice changes the voices of video and audio takes" {
		t.Fatal(got)
	}
	if got := detail(speakers, map[string]any{"max_speakers": 9}, 422); got != "max_speakers must be 0-8" {
		t.Fatal(got)
	}
	e.call(userB, "POST", speakers, nil, 404)
	if got := e.call(userA, "GET", speakers, nil, 200); got["state"] != "none" || got["run_id"] != nil {
		t.Fatal(got)
	}
	silent := e.clipTake(userA, 2, true, nil)
	e.exec(`UPDATE takes SET video = jsonb_set(video, '{has_audio}', 'false') WHERE id = $1`, silent)
	if got := detail("/v1/studio/takes/"+silent+"/speakers", nil, 422); got != "No sound in this take" {
		t.Fatal(got)
	}

	// the scan: one run, answered as it is while it runs; another hint scans again
	scan := e.call(userA, "POST", speakers, map[string]any{}, 202)
	runID := scan["run_id"].(string)
	if scan["state"] != "scanning" || scan["separator"] != "htdemucs" {
		t.Fatal(scan)
	}
	if again := e.call(userA, "POST", speakers, nil, 202); again["run_id"] != runID {
		t.Fatal(again)
	}
	run := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	if run["workflow_id"] != "echo-revoice-scan" || fmt.Sprint(run["inputs"]) != fmt.Sprintf("map[scan.max_speakers:0 scan.source:map[take_id:%s]]", video) {
		t.Fatal(run)
	}
	sessionID := run["session_id"].(string)
	e.relay()
	// a revoice before the scan is ready
	keepAll := map[string]any{"speakers": []any{map[string]any{"id": "S1", "target": map[string]any{"keep": true}}}}
	if got := detail("/v1/studio/takes/"+video+"/revoice", keepAll, 409); got != "find the speakers first" {
		t.Fatal(got)
	}
	text, _ := json.Marshal(map[string]any{"duration_s": 5, "speakers": []any{
		map[string]any{"id": "S1", "spans": []any{map[string]any{"start": 0.0, "end": 2.0}}, "seconds": 2.0},
		map[string]any{"id": "S2", "spans": []any{map[string]any{"start": 2.5, "end": 5.0}}, "seconds": 2.5}},
		"others": []any{map[string]any{"start": 2.0, "end": 2.4}}, "overlaps": []any{}, "background_db": -60.0,
		"dialogue_db": -20.0, "separator": "htdemucs", "stems": map[string]any{
			"dialogue": "u/" + userA + "/revoice/x/htdemucs/dialogue.wav", "background": "u/" + userA + "/revoice/x/htdemucs/background.wav"}})
	answer := map[string]any{"tries": []any{map[string]any{"text": string(text), "error": nil}}, "seen": []any{},
		"tokens_in": 0, "tokens_out": 0, "seconds": 0}
	e.emit(userA, sessionID, runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sessionID, runID, "status", 2, map[string]any{"status": "succeeded", "answer": answer})
	ready := e.call(userA, "GET", speakers, nil, 200)
	stems, _ := ready["stems"].(map[string]any)
	if ready["state"] != "ready" || len(ready["speakers"].([]any)) != 2 || len(ready["others"].([]any)) != 1 ||
		stems == nil || !strings.Contains(fmt.Sprint(stems["dialogue_url"]), "dialogue.wav") {
		t.Fatal(ready)
	}
	if label := ready["speakers"].([]any)[1].(map[string]any)["label"]; label != "Speaker 2" {
		t.Fatal(label)
	}
	e.exec(`DELETE FROM runs WHERE id = $1`, runID) // kept on the take once read
	if got := e.call(userA, "GET", speakers, nil, 200); got["state"] != "ready" {
		t.Fatal(got)
	}

	// revoice refusals
	rv := "/v1/studio/takes/" + video + "/revoice"
	for want, body := range map[string]map[string]any{
		"Nothing to change":  keepAll,
		"unknown speaker S9": {"speakers": []any{map[string]any{"id": "S9", "target": map[string]any{"keep": true}}}},
		"S1 is given twice":  {"speakers": []any{map[string]any{"id": "S1", "target": map[string]any{"keep": true}}, map[string]any{"id": "S1", "target": map[string]any{"keep": true}}}},
		"a voice from a take needs your OK that you have the right to use it": {"speakers": []any{map[string]any{"id": "S1", "target": map[string]any{"take_id": audio}}}},
		"take " + image + " not found":                                        {"consent": true, "speakers": []any{map[string]any{"id": "S1", "target": map[string]any{"take_id": image}}}},
		"the spans of S1 and S2 overlap": {"consent": true, "speakers": []any{
			map[string]any{"id": "S1", "target": map[string]any{"take_id": audio}, "spans": []any{map[string]any{"start": 0, "end": 3}}},
			map[string]any{"id": "S2", "target": map[string]any{"take_id": audio}}}},
		"a span must be inside the take": {"consent": true, "speakers": []any{
			map[string]any{"id": "S1", "target": map[string]any{"take_id": audio}, "spans": []any{map[string]any{"start": 99, "end": 100}}}}},
		"speaker S1: target must be one of voice_id, take_id or keep": {"speakers": []any{map[string]any{"id": "S1", "target": map[string]any{}}}},
	} {
		if got := detail(rv, body, 422); got != want {
			t.Fatalf("%s: got %s", want, got)
		}
	}
	// a take's part with the tick; the other sound given to S2 (who keeps) adds nothing, given to S1 a row
	body := map[string]any{"consent": true, "background_db": -6, "speakers": []any{
		map[string]any{"id": "S1", "target": map[string]any{"take_id": audio, "in": 1, "out": 4}},
		map[string]any{"id": "S2", "target": map[string]any{"keep": true}}},
		"others": []any{map[string]any{"start": 2.0, "end": 2.4, "to": "S1"}}}
	made := e.call(userA, "POST", rv, body, 202)
	if made["workflow_id"] != "echo-revoice" {
		t.Fatal(made)
	}
	inputs := made["inputs"].(map[string]any)
	target := map[string]any{"take_id": audio, "in": 1.0, "out": 4.0}
	want := []any{map[string]any{"speaker": "S1", "start": 0.0, "end": 2.0, "target": target},
		map[string]any{"speaker": "S1", "start": 2.0, "end": 2.4, "target": target}}
	if fmt.Sprint(inputs["revoice.spans"]) != fmt.Sprint(want) || inputs["revoice.background_db"] != -6.0 {
		t.Fatal(inputs)
	}
	// the background alone is a change; an audio take runs the audio workflow (its own scan first)
	if got := e.call(userA, "POST", rv, map[string]any{"background_db": 3, "speakers": []any{
		map[string]any{"id": "S1", "target": map[string]any{"keep": true}}}}, 202); fmt.Sprint(got["inputs"].(map[string]any)["revoice.spans"]) != "[]" {
		t.Fatal(got)
	}
	// a span past the picture's end (the diarizer's last span) is held to the take, not refused
	e.exec(`UPDATE takes SET video = jsonb_set(video, '{duration_s}', '5') WHERE id = $1`, video)
	late := e.call(userA, "POST", rv, map[string]any{"consent": true, "speakers": []any{
		map[string]any{"id": "S2", "target": map[string]any{"take_id": audio}, "spans": []any{map[string]any{"start": 2.5, "end": 5.232}}}}}, 202)
	if spans := late["inputs"].(map[string]any)["revoice.spans"].([]any); len(spans) != 1 || spans[0].(map[string]any)["end"] != 5.0 {
		t.Fatal(spans)
	}
	// the fake host runs one run at a time: the three revoice runs above end first
	e.exec(`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE workflow_id = 'echo-revoice'`)
	audioScan := e.call(userA, "POST", "/v1/studio/takes/"+audio+"/speakers", nil, 202)
	e.relay()
	e.emit(userA, sessionID, audioScan["run_id"].(string), "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sessionID, audioScan["run_id"].(string), "status", 2, map[string]any{"status": "succeeded", "answer": answer})
	if got := e.call(userA, "POST", "/v1/studio/takes/"+audio+"/revoice", map[string]any{"background_db": 3,
		"speakers": []any{map[string]any{"id": "S1", "target": map[string]any{"keep": true}}}}, 202); got["workflow_id"] != "echo-revoice-audio" {
		t.Fatal(got)
	}

	// a failed scan says why without the node id
	e.exec(`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE workflow_id = 'echo-revoice-audio'`)
	other := e.clipTake(userA, 3, true, nil)
	sized()
	failed := e.call(userA, "POST", "/v1/studio/takes/"+other+"/speakers", nil, 202)["run_id"].(string)
	e.relay()
	e.emit(userA, sessionID, failed, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, sessionID, failed, "status", 2, map[string]any{"status": "failed", "error": "scan: No speech found in this take"})
	if got := e.call(userA, "GET", "/v1/studio/takes/"+other+"/speakers", nil, 200); got["state"] != "failed" || got["error"] != "No speech found in this take" {
		t.Fatal(got)
	}
	// failed: POST scans again
	if got := e.call(userA, "POST", "/v1/studio/takes/"+other+"/speakers", nil, 202); got["run_id"] == failed || got["state"] != "scanning" {
		t.Fatal(got)
	}
}
