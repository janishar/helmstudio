// Integration test of the Look book (API 1.127, plan 51 phase 2; contracts/README.md "Magic: sheets and the Look
// book"): the look_book op takes your image takes only; a frame's run ends with the Look's words and colours and takes
// its key last, with its line; the switch off leaves it out; a Look change turns the frame out of date; History and
// the agent view name it; another user's board is 404.
package tests

import (
	"fmt"
	"testing"
)

func TestMagicLookBook(t *testing.T) {
	e := setup(t)
	face, mood, clip := e.image(userA), e.image(userA), e.image(userA, "video")
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes":  []any{map[string]any{"id": "story", "name": "Storyboard", "role": "storyboard"}},
		"blocks": []any{map[string]any{"id": "f1", "lane": "story", "at": 0, "length": 48, "kind": "frame",
			"name": "Frame 1", "request": map[string]any{"kind": "frame", "prompt": "@mara waits",
				"refs": []any{map[string]any{"asset": "a1"}}, "panels": []any{map[string]any{"id": "p1", "length": 48}}}, "takes": []string{}, "effects": []any{}}},
		"links": []any{}, "transitions": []any{}, "notes": []string{},
		"assets": []any{map[string]any{"id": "a1", "kind": "character", "handle": "mara", "name": "Mara",
			"sheet": []string{face}}},
	}
	b := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Look", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + b["id"].(string)
	look := func(pictures ...string) map[string]any {
		return map[string]any{"op": "look_book", "set": map[string]any{"words": "35 mm film, soft grain",
			"palette": []any{map[string]any{"hex": "#c8642e", "name": "rust"}}, "pictures": pictures}}
	}
	// only your image takes; another user's board is 404
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": []any{look(clip)}}, 422)
	e.call(userB, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": []any{look(mood)}}, 404)
	ed := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": []any{look(mood)}}, 200)
	board := ed["board"].(map[string]any)
	if board["doc"].(map[string]any)["look_book"] == nil || board["takes"].(map[string]any)[mood] == nil {
		t.Fatal(board["doc"])
	}
	if av := e.call(userA, "GET", base+"?view=agent", nil, 200); av["look_book"] == nil {
		t.Fatal(av)
	}

	// a frame's run: the Look's words and colours at the end, its key last with its line
	r := e.call(userA, "POST", base+"/run", map[string]any{"revision": board["revision"], "blocks": []string{"f1"}}, 202)
	run := e.call(userA, "GET", "/v1/studio/runs/"+r["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	in := run["inputs"].(map[string]any)
	if in["prompt.text"] != "Mara <image1> waits. <image1> shows Mara. A new picture: <image1> is reference material only (their look and layout), not the canvas. Exactly one Mara from <image1> appears, drawn "+
		"once, in the single view that suits the camera. The result is one single full-frame picture of this moment, a new shot, laid out as one image. Look: 35 mm film, soft grain. Palette: rust. <image2> is a look "+
		"reference for colour, light and texture only, not for people or places." ||
		fmt.Sprint(in["echo.refs"]) != "[map[image:map[take_id:"+face+"]] map[image:map[take_id:"+mood+"]]]" {
		t.Fatal(in)
	}
	// done, then the Look changes: the frame is out of date
	runID, session := run["id"].(string), r["board"].(map[string]any)["session_id"].(string)
	e.relay()
	e.takeOf(userA, session, runID)
	e.emit(userA, session, runID, "status", 3, map[string]any{"status": "succeeded"})
	now := e.call(userA, "GET", base, nil, 200)
	if s := statusOf(now, "f1"); s != "done" {
		t.Fatal(s)
	}
	words := look(mood)
	words["set"].(map[string]any)["words"] = "hand-painted 2D animation"
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": now["revision"], "ops": []any{words}}, 200)
	if s := statusOf(ed["board"].(map[string]any), "f1"); s != "out_of_date" {
		t.Fatal(s)
	}
	// null clears the Look (the frame's take, made with one, stays out of date)
	board = ed["board"].(map[string]any)
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": board["revision"], "ops": []any{
		map[string]any{"op": "look_book", "set": nil}}}, 200)
	board = ed["board"].(map[string]any)
	if board["doc"].(map[string]any)["look_book"] != nil || statusOf(board, "f1") != "out_of_date" {
		t.Fatal(board["doc"], board["status"])
	}
}
