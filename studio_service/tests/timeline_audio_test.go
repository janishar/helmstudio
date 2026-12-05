// Integration tests of Timeline audio (API 1.32, contracts/README.md "Timeline: New line", "Make shot"): a New line's
// placeholder on an audio track, its refusals, the projector's fill, a redo and its 409, a cancelled line removed, then
// Make shot from the filled line (the offer's slot and the place edit splitting an empty slot).
package tests

import (
	"testing"
)

// track is a timeline answer's track n.
func track(timeline map[string]any, n int) []any {
	return timeline["tracks"].([]any)[n].(map[string]any)["clips"].([]any)
}

func TestNewLineAndMakeShot(t *testing.T) {
	e := setup(t)
	e.voices()
	v := e.clipTake(userA, 4, true, nil)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{v}}, 201)
	base, sessionID := "/v1/studio/timelines/"+tl["id"].(string), tl["session_id"].(string)
	vid := v1(tl)[0].(map[string]any)["id"].(string)
	// V1: the video, then an empty slot 4-8 s; an empty A2
	tracks := tl["tracks"].([]any)
	video := tracks[0].(map[string]any)
	video["clips"] = append(video["clips"].([]any), map[string]any{"id": "g", "take_id": nil, "hold": 4})
	tl = e.call(userA, "PUT", base, map[string]any{"revision": 1, "target": tl["target"],
		"tracks": append(tracks, map[string]any{"kind": "audio", "clips": []any{}})}, 200)

	line := map[string]any{"workflow_id": "echo-voice-over", "inputs": map[string]any{"prompt.text": "Back by noon.",
		"speak.voice": map[string]any{"voice_id": "echo/ada"}}}
	slot := map[string]any{"track": "A2", "at": 4.51, "length": 1, "id": "line1"}
	for want, body := range map[string]map[string]any{
		"New line needs a workflow whose media is audio": {"slot": slot, "run": map[string]any{"workflow_id": "echo-video",
			"inputs": map[string]any{"prompt.text": "a fox"}}},
		"unknown track A4":                          {"slot": with(slot, map[string]any{"track": "A4"}), "run": line},
		"unknown clip nope":                         {"slot": map[string]any{"clip": "nope"}, "run": line},
		"clip " + vid + " is not on an audio track": {"slot": map[string]any{"clip": vid}, "run": line},
		"New line needs an audio track":             {"slot": with(slot, map[string]any{"track": "V1"}), "run": line},
	} {
		if got := e.call(userA, "POST", base+"/lines", body, 422); got["detail"] != want {
			t.Errorf("%v, want %s", got["detail"], want)
		}
	}
	e.call(userB, "POST", base+"/lines", map[string]any{"slot": slot, "run": line}, 404)

	// the placeholder at the playhead, on a frame
	ans := e.call(userA, "POST", base+"/lines", map[string]any{"slot": slot, "run": line}, 202)
	runID := ans["run"].(map[string]any)["id"].(string)
	ph := track(ans["timeline"].(map[string]any), 1)[0].(map[string]any)
	if ph["id"] != "line1" || ph["take_id"] != nil || ph["at"] != 4.5 || ph["hold"] != float64(1) ||
		ph["shot"].(map[string]any)["run_id"] != runID || ans["timeline"].(map[string]any)["revision"] != float64(3) {
		t.Fatal(ph)
	}
	// overlapping it is a rule, nothing stored
	if got := e.call(userA, "POST", base+"/lines", map[string]any{"slot": with(slot, map[string]any{"id": "ov"}), "run": line}, 422); got["problems"] == nil {
		t.Fatal(got)
	}

	// the run's take fills it whole at its at
	e.relay()
	take := e.voiceTake(userA, sessionID, runID, 1.4)
	tl = e.call(userA, "GET", base, nil, 200)
	c := track(tl, 1)[0].(map[string]any)
	if c["take_id"] != take || c["in"] != float64(0) || c["out"] != 1.4 || c["at"] != 4.5 || c["shot"] != nil ||
		len(c["alternatives"].([]any)) != 1 || tl["takes"].(map[string]any)[take].(map[string]any)["audio"] == nil {
		t.Fatal(c)
	}
	if got := e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{take}}, 422); got["detail"] != "take_ids[0]: take “Back by noon.” has no picture; put it on an audio track" {
		t.Fatal(got)
	}

	// Make shot: Audio to video at the line's at and length, exact
	var a2v map[string]any
	for _, a := range e.call(userA, "GET", base+"/clips/line1/actions", nil, 200)["actions"].([]any) {
		if a.(map[string]any)["workflow_id"] == "echo-a2v" {
			a2v = a.(map[string]any)
		}
	}
	if a2v == nil || a2v["slot"].(map[string]any)["at"] != 4.5 || a2v["slot"].(map[string]any)["length"] != 1.4 ||
		a2v["slot"].(map[string]any)["exact"] != true {
		t.Fatal(a2v)
	}
	if got := e.call(userA, "GET", base+"/clips/g/actions", nil, 200)["actions"].([]any); len(got) != 0 {
		t.Fatal("an empty slot has none", got)
	}
	inputs := with(a2v["inputs"].(map[string]any), map[string]any{"prompt.text": "a line to see"})
	shot := e.call(userA, "POST", base+"/shots", map[string]any{"slot": with(a2v["slot"].(map[string]any), map[string]any{"id": "ms"}),
		"run": map[string]any{"workflow_id": "echo-a2v", "inputs": inputs}}, 202)
	clips := v1(shot["timeline"].(map[string]any))
	g, ms := clips[1].(map[string]any), clips[2].(map[string]any)
	if len(clips) != 4 || g["id"] != "g" || g["hold"] != 0.5 || ms["id"] != "ms" || ms["at"] != 4.5 || ms["shot"] == nil {
		t.Fatal("the gap splits around the slot", clips)
	}

	// Generate from this clip: the shot on the clip, its take kept; a second is 409; cancelled, the clip stays
	redo := e.call(userA, "POST", base+"/lines", map[string]any{"slot": map[string]any{"clip": "line1"}, "run": line}, 202)
	if c := track(redo["timeline"].(map[string]any), 1)[0].(map[string]any); c["take_id"] != take || c["shot"] == nil {
		t.Fatal(c)
	}
	if got := e.call(userA, "POST", base+"/lines", map[string]any{"slot": map[string]any{"clip": "line1"}, "run": line}, 409); got["detail"] != "clip line1 already has a line running" {
		t.Fatal(got)
	}
	e.call(userA, "POST", "/v1/studio/runs/"+redo["run"].(map[string]any)["id"].(string)+"/cancel", nil, 202)
	if c := track(e.call(userA, "GET", base, nil, 200), 1)[0].(map[string]any); c["take_id"] != take || c["shot"] != nil {
		t.Fatal("a redone clip loses only the shot", c)
	}

	// a cancelled line removes its placeholder
	gone := e.call(userA, "POST", base+"/lines", map[string]any{"slot": map[string]any{"track": "A2", "at": 0, "length": 1, "id": "gone"}, "run": line}, 202)
	e.call(userA, "POST", "/v1/studio/runs/"+gone["run"].(map[string]any)["id"].(string)+"/cancel", nil, 202)
	if a2 := track(e.call(userA, "GET", base, nil, 200), 1); len(a2) != 1 || a2[0].(map[string]any)["id"] != "line1" {
		t.Fatal("placeholder kept", a2)
	}
}

// TestAudioTailOnA2: alpha.11 row 5 (API 1.132, contracts/README.md "Timeline rules"): an audio-track clip may run
// past the sequence's end — a music or voiceover tail, trimmed at export. The owner's "add clip to A2 not working"
// (a longer audio added a second time, refused past_end) stores both; the picture keeps its length. From 1.135 a
// clip starting at or after the end is past_end. The refusals name the take (API 1.117) and say what to do.
func TestAudioTailOnA2(t *testing.T) {
	e := setup(t)
	v, music := e.clipTake(userA, 2, true, nil), e.audioTake(userA, 3) // "a fox" 2 s with sound; "tone" 3 s
	short := e.audioTake(userA, 1)                                     // "tone" 1 s
	silent := e.clipTake(userA, 2, true, nil)
	e.exec(`UPDATE takes SET video = jsonb_set(video, '{has_audio}', 'false') WHERE id = $1`, silent)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{v}}, 201)
	base := "/v1/studio/timelines/" + tl["id"].(string)
	tl = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": tl["revision"],
		"ops": []any{map[string]any{"op": "add_track"}}}, 200)
	// a 1 s tone at 0-1 on A2, then the 3 s tone at the track's end: its tail runs past the 2 s picture
	tl = e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{short}, "track": "A2"}, 200)
	first := track(tl, 1)[0].(map[string]any)["id"].(string)
	tl = e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{music}, "track": "A2"}, 200)
	a2 := track(tl, 1)
	if len(a2) != 2 {
		t.Fatal(a2)
	}
	c0, c1 := a2[0].(map[string]any), a2[1].(map[string]any)
	if c0["at"] != float64(0) || c0["in"] != float64(0) || c0["out"] != float64(1) ||
		c1["at"] != float64(1) || c1["in"] != float64(0) || c1["out"] != float64(3) ||
		tl["duration_s"] != float64(2) { // the tail does not lengthen the picture
		t.Fatal(a2, tl["duration_s"])
	}
	// the same tone once more would start at 4 s, after the 2 s picture: past_end (1.135), the clip the add makes
	// named by its take, nothing stored
	if got := e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{music}, "track": "A2"}, 422); got["detail"] != "timeline has 1 problem: take “tone”: it starts after the picture ends; put it earlier or on another audio track" {
		t.Fatal(got)
	}
	if got := e.call(userA, "GET", base, nil, 200); got["revision"] != tl["revision"] {
		t.Fatal("the refusal stored something", got["revision"])
	}
	// a move that overlaps is refused by the take's title, with what to do (1.132), and stores nothing
	bad := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": tl["revision"],
		"ops": []any{map[string]any{"op": "move", "clip": first, "at": 1.5}}}, 422)
	if bad["detail"] != "ops[0]: timeline has 1 problem: take “tone”: it overlaps the clip before it; move it after that clip or trim the one before" {
		t.Fatal(bad)
	}
	if got := e.call(userA, "GET", base, nil, 200); got["revision"] != tl["revision"] {
		t.Fatal("the refusal stored something", got["revision"])
	}
	// a take without sound is refused by name, with what to do
	if got := e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{silent}, "track": "A2"}, 422); got["detail"] != "take_ids[0]: take “a fox” has no sound; put it on V1 or use a take with sound" {
		t.Fatal(got)
	}
	// alpha.11 row 11 (the dev walk): two takes of other titles; past_end names the take added, never the tail
	// already on the track
	waves := e.audioTake(userA, 1)
	e.exec(`UPDATE takes SET title = 'The Keeper and the Seal · Cove at dusk' WHERE id = $1`, music)
	e.exec(`UPDATE takes SET title = 'Small waves' WHERE id = $1`, waves)
	if got := e.call(userA, "POST", base+"/clips", map[string]any{"take_ids": []string{waves}, "track": "A2"}, 422); got["detail"] != "timeline has 1 problem: take “Small waves”: it starts after the picture ends; put it earlier or on another audio track" {
		t.Fatal(got)
	}
}
