// Integration tests of Magic's assets and storyboard (API 1.83, contracts/README.md "Magic: assets and the
// storyboard"; from 1.127 "Magic: storyboard panels"): a board frame draws one image run per panel with its words,
// camera and who and where in the prompt (the board's @handles as names with their picture's row), each take its
// panel's; a shot made from a frame is built from the panels and goes out of date when a panel changes; Make views runs one image per
// view whose takes join the asset's sheet, named, as studio revisions; a picture of your own joins a block, pinned;
// another user's board is 404.
package tests

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"testing"
)

func TestMagicAssetsAndFrames(t *testing.T) {
	e := setup(t)
	face := e.image(userA)
	block := func(id, lane string, kind, name string, request map[string]any) map[string]any {
		request["kind"] = kind
		return map[string]any{"id": id, "lane": lane, "at": 0, "length": 48, "kind": kind, "name": name,
			"request": request, "takes": []string{}, "effects": []any{}}
	}
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes": []any{map[string]any{"id": "story", "name": "Storyboard", "role": "storyboard"},
			map[string]any{"id": "shots", "name": "Shots", "role": "shots"}},
		"blocks": []any{
			block("f1", "story", "frame", "Frame 1", map[string]any{"prompt": "Night, rain", "refs": []any{map[string]any{"asset": "a1"}},
				"panels": []any{map[string]any{"id": "p1", "length": 24, "action": "@mara waits", "camera": "Wide, low"},
					map[string]any{"id": "p2", "length": 24, "action": "Rain on the glass"}}}),
		},
		"links": []any{}, "transitions": []any{}, "notes": []string{},
		"assets": []any{map[string]any{"id": "a1", "kind": "character", "handle": "mara", "name": "Mara",
			"sheet": []string{face}, "note": "yellow raincoat"}},
	}
	b := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Story", "doc": doc}, 201)
	id := b["id"].(string)
	base := "/v1/studio/magic/boards/" + id

	// API 1.127: Draw runs one image run per panel: the frame's words, the panel's camera and action, @mara as her
	// name and picture's row, the picture's role line and once; each run keeps its panel and look
	r := e.call(userA, "POST", base+"/run", map[string]any{"revision": 1, "blocks": []string{"f1"}}, 202)
	if len(r["started"].([]any)) != 2 {
		t.Fatal(r["started"])
	}
	runID := r["started"].([]any)[0].(map[string]any)["run_id"].(string)
	run2 := r["started"].([]any)[1].(map[string]any)["run_id"].(string)
	run := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
	inputs := run["inputs"].(map[string]any)
	if run["workflow_id"] != "echo" || inputs["prompt.text"] != "Night, rain. Wide, low. Mara <image1> waits. <image1> shows Mara. A new picture: <image1> is reference material only (their look and layout), not the canvas. Exactly one Mara from "+
		"<image1> appears, drawn once, in the single view that suits the camera. The result is one single full-frame picture of this moment, a new shot, laid out as one image." ||
		fmt.Sprint(inputs["echo.refs"]) != "[map[image:map[take_id:"+face+"]]]" {
		t.Fatal(run)
	}
	if runs := r["board"].(map[string]any)["runs"].([]any); runs[0].(map[string]any)["style"] != "film" ||
		runs[0].(map[string]any)["panel"] != "p1" || runs[1].(map[string]any)["panel"] != "p2" {
		t.Fatal(runs)
	}
	// a panel being drawn is not drawn twice
	e.call(userA, "POST", base+"/run", map[string]any{"revision": 1, "panels": []any{map[string]any{"block": "f1", "panel": "p1"}}}, 409)
	session := r["board"].(map[string]any)["session_id"].(string)
	var panelTakes []string
	for _, id := range []string{runID, run2} {
		e.relay()
		take := e.takeOf(userA, session, id)
		panelTakes = append(panelTakes, take)
		// its file, so a run can take it as a picture
		key := "u/" + userA + "/runs/" + id + "/1/0.png"
		if err := e.store.Put(context.Background(), key, bytes.NewReader([]byte("0123456789")), 10, "image/png"); err != nil {
			t.Fatal(err)
		}
		e.emit(userA, session, id, "status", 3, map[string]any{"status": "succeeded"})
	}
	now := e.call(userA, "GET", base, nil, 200)
	panels := now["doc"].(map[string]any)["blocks"].([]any)[0].(map[string]any)["request"].(map[string]any)["panels"].([]any)
	if fmt.Sprint(panels[0].(map[string]any)["takes"]) != "map[film:"+panelTakes[0]+"]" ||
		fmt.Sprint(panels[1].(map[string]any)["takes"]) != "map[film:"+panelTakes[1]+"]" || statusOf(now, "f1") != "done" {
		t.Fatal(panels, now["status"])
	}
	if ps := now["status"].(map[string]any)["f1"].(map[string]any)["panels"].([]any); len(ps) != 2 ||
		ps[1].(map[string]any)["take"] != panelTakes[1] {
		t.Fatal(ps)
	}

	// Generate from board: a shot under the frame with no prompt is built from the panels: on a keyframes model each
	// Film panel at its start, the panels' words timed
	ed := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": now["revision"], "ops": []any{
		map[string]any{"op": "add", "mode": "overwrite", "block": map[string]any{"lane": "shots", "at": 0, "length": 48,
			"kind": "video", "name": "Shot 1", "from_frame": "f1", "request": map[string]any{"kind": "video", "model": "echo-image-to-video"},
			"takes": []string{}, "effects": []any{}}}}}, 200)
	board := ed["board"].(map[string]any)
	r = e.call(userA, "POST", base+"/run", map[string]any{"revision": board["revision"], "blocks": []string{"b1"}}, 202)
	shotRun := e.call(userA, "GET", "/v1/studio/runs/"+r["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	shotIn := shotRun["inputs"].(map[string]any)
	if shotIn["prompt.text"] != "Night, rain. Wide, low. Mara waits.\nAt 1 s, rain on the glass." ||
		!strings.Contains(fmt.Sprint(shotIn), panelTakes[0]) || !strings.Contains(fmt.Sprint(shotIn), panelTakes[1]) {
		t.Fatal(shotIn)
	}
	// the agent view: the frame's panels and what the shot reads
	agent := e.call(userA, "GET", base+"?view=agent", nil, 200)
	for _, x := range agent["blocks"].([]any) {
		blk := x.(map[string]any)
		switch blk["id"] {
		case "f1":
			if ps := blk["panels"].([]any); len(ps) != 2 || ps[1].(map[string]any)["at_s"] != 1.0 || ps[1].(map[string]any)["status"] != "done" {
				t.Fatal(ps)
			}
		case "b1":
			if reads := blk["reads"].(map[string]any); !strings.Contains(reads["prompt"].(string), "At 1 s") || len(reads["refs"].([]any)) != 2 {
				t.Fatal(reads)
			}
		}
	}
	e.relay()
	shotTake := e.takeOf(userA, session, shotRun["id"].(string))
	// API 1.126: a board run's take is named "<board> · <block>" and placed on its board
	if tk := e.call(userA, "GET", "/v1/studio/takes/"+shotTake, nil, 200); tk["title"] != "Story · Shot 1" ||
		fmt.Sprint(tk["place"]) != "map[id:"+id+" kind:magic title:Story]" {
		t.Fatal(tk["title"], tk["place"])
	}
	e.emit(userA, session, shotRun["id"].(string), "status", 3, map[string]any{"status": "succeeded"})
	now = e.call(userA, "GET", base, nil, 200)
	if statusOf(now, "b1") != "done" || statusOf(now, "f1") != "done" {
		t.Fatal(now["status"])
	}
	// a panel's words change: that panel, the frame and the shot made from it are out of date; a retime is not
	p0, p1 := panels[0].(map[string]any), panels[1].(map[string]any)
	p0["action"] = "@mara runs"
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": now["revision"], "ops": []any{
		map[string]any{"op": "block", "id": "f1", "set": map[string]any{"request": map[string]any{"kind": "frame",
			"prompt": "Night, rain", "refs": []any{map[string]any{"asset": "a1"}}, "panels": []any{p0, p1}}}}}}, 200)
	if b := ed["board"].(map[string]any); statusOf(b, "f1") != "out_of_date" || statusOf(b, "b1") != "out_of_date" {
		t.Fatal(b["status"])
	}
	// a run's new take stays on its panel when an editor opened before it sends its old panels (owner 2026-12-01: "the
	// circle rerun button did put on gallery but not in the panel new image")
	rd := e.call(userA, "POST", base+"/run", map[string]any{"revision": ed["board"].(map[string]any)["revision"],
		"panels": []any{map[string]any{"block": "f1", "panel": "p1"}}}, 202)
	rdID := rd["started"].([]any)[0].(map[string]any)["run_id"].(string)
	e.relay()
	newTake := e.takeOf(userA, session, rdID)
	e.emit(userA, session, rdID, "status", 3, map[string]any{"status": "succeeded"})
	p0["camera"] = "Close"
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": ed["board"].(map[string]any)["revision"], "ops": []any{
		map[string]any{"op": "block", "id": "f1", "set": map[string]any{"request": map[string]any{"kind": "frame",
			"prompt": "Night, rain", "refs": []any{map[string]any{"asset": "a1"}}, "panels": []any{p0, p1}}}}}}, 200)
	if ps := blockOf(ed["board"].(map[string]any), "f1")["request"].(map[string]any)["panels"].([]any); fmt.Sprint(ps[0].(map[string]any)["takes"]) != "map[film:"+newTake+"]" ||
		ps[0].(map[string]any)["camera"] != "Close" || fmt.Sprint(ps[1].(map[string]any)["takes"]) != "map[film:"+panelTakes[1]+"]" {
		t.Fatal(ps)
	}
	// Redraw one panel: only that panel runs, in the look asked
	re := e.call(userA, "POST", base+"/run", map[string]any{"revision": ed["board"].(map[string]any)["revision"],
		"panels": []any{map[string]any{"block": "f1", "panel": "p2"}}, "look": "sketch"}, 202)
	if st := re["started"].([]any); len(st) != 1 {
		t.Fatal(st)
	}
	reRun := e.call(userA, "GET", "/v1/studio/runs/"+re["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	// a panel that names no one sends no one (owner 2026-12-01: it drew two of everyone)
	if in := reRun["inputs"].(map[string]any); in["prompt.text"] != "A storyboard sketch: loose pencil lines, black and white. Night, rain. Rain on the glass." ||
		in["echo.refs"] != nil && len(in["echo.refs"].([]any)) != 0 {
		p := in
		t.Fatal(p)
	}
	e.relay()
	e.emit(userA, session, reRun["id"].(string), "status", 3, map[string]any{"status": "failed", "error": "stopped"})

	// Make views: one image run per view, each take on the sheet, named
	rev := ed["board"].(map[string]any)["revision"]
	views := base + "/assets/a1/views"
	e.call(userA, "POST", views, map[string]any{"revision": 1, "views": []string{"Front"}}, 409)
	e.call(userA, "POST", base+"/assets/nobody/views", map[string]any{"revision": rev, "views": []string{"Front"}}, 422)
	e.call(userA, "POST", views, map[string]any{"revision": rev, "views": []string{"a", "b", "c", "d", "e", "f", "g"}}, 422)
	e.call(userB, "POST", views, map[string]any{"revision": rev, "views": []string{"Front"}}, 404)
	v := e.call(userA, "POST", views, map[string]any{"revision": rev, "views": []string{"Side", "Back"}}, 202)
	started := v["started"].([]any)
	if len(started) != 2 || started[0].(map[string]any)["view"] != "Side" || len(v["board"].(map[string]any)["asset_runs"].([]any)) != 2 {
		t.Fatal(v)
	}
	// a view still being made is not made twice
	e.call(userA, "POST", views, map[string]any{"revision": rev, "views": []string{"Front", "Back"}}, 409)
	sideRun := e.call(userA, "GET", "/v1/studio/runs/"+started[0].(map[string]any)["run_id"].(string), nil, 200)
	if p := sideRun["inputs"].(map[string]any)["prompt.text"]; p != "Mara (yellow raincoat). Side view, in profile. "+
		"A single full-body figure, one pose only, centred, full colour, plain white background, no scenery. Not a character sheet, no other figures" {
		t.Fatal(p)
	}
	e.relay()
	side := e.takeOf(userA, session, sideRun["id"].(string))
	if tk := e.call(userA, "GET", "/v1/studio/takes/"+side, nil, 200); tk["title"] != "Mara · Side" { // API 1.126
		t.Fatal(tk["title"])
	}
	now = e.call(userA, "GET", base, nil, 200)
	asset := now["doc"].(map[string]any)["assets"].([]any)[0].(map[string]any)
	if fmt.Sprint(asset["sheet"]) != "["+face+" "+side+"]" || asset["views"].(map[string]any)[side] != "Side" ||
		now["takes"].(map[string]any)[side] == nil {
		t.Fatal(asset)
	}
	// the first sheet picture is the reference; API 1.125 reference false runs from the prompt only, the sheet kept
	if refs := fmt.Sprint(sideRun["inputs"].(map[string]any)["echo.refs"]); refs != "[map[image:map[take_id:"+face+"]]]" {
		t.Fatal(refs)
	}
	fresh := e.call(userA, "POST", views, map[string]any{"revision": now["revision"], "views": []string{"Top"}, "reference": false}, 202)
	freshRun := e.call(userA, "GET", "/v1/studio/runs/"+fresh["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	if refs, ok := freshRun["inputs"].(map[string]any)["echo.refs"]; ok && len(refs.([]any)) > 0 {
		t.Fatal(refs)
	}
	if sheet := fresh["board"].(map[string]any)["doc"].(map[string]any)["assets"].([]any)[0].(map[string]any)["sheet"]; fmt.Sprint(sheet) != "["+face+" "+side+"]" {
		t.Fatal(sheet)
	}
	now = fresh["board"].(map[string]any)

	// API 1.127: no views makes the kind's sheet, first on the sheet, named; a remade sheet keeps it as its reference
	// (the fake host runs one at a time: Side, Back and Top end first)
	e.emit(userA, session, sideRun["id"].(string), "status", 3, map[string]any{"status": "succeeded"})
	var more []string
	for _, id := range []string{started[1].(map[string]any)["run_id"].(string), freshRun["id"].(string)} {
		e.relay()
		more = append(more, e.takeOf(userA, session, id))
		e.emit(userA, session, id, "status", 3, map[string]any{"status": "succeeded"})
	}
	now = e.call(userA, "GET", base, nil, 200)
	sh := e.call(userA, "POST", views, map[string]any{"revision": now["revision"], "detail": "ignored on a character", "width": 512, "height": 512}, 202)
	if st := sh["started"].([]any); len(st) != 1 || st[0].(map[string]any)["view"] != "Turnaround" {
		t.Fatal(st)
	}
	sheetRun := e.call(userA, "GET", "/v1/studio/runs/"+sh["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	if p := sheetRun["inputs"].(map[string]any)["prompt.text"].(string); !strings.HasPrefix(p,
		"Mara (yellow raincoat). A character sheet in one square image, the same character in every panel. The sheet is "+
			"seven panels in two rows, split by thin white lines.") || strings.Contains(p, "ignored") {
		t.Fatal(p)
	}
	e.relay()
	turn := e.takeOf(userA, session, sheetRun["id"].(string))
	// its file, so a run can take it as a picture
	if err := e.store.Put(context.Background(), "u/"+userA+"/runs/"+sheetRun["id"].(string)+"/1/0.png",
		bytes.NewReader([]byte("0123456789")), 10, "image/png"); err != nil {
		t.Fatal(err)
	}
	e.emit(userA, session, sheetRun["id"].(string), "status", 3, map[string]any{"status": "succeeded"})
	now = e.call(userA, "GET", base, nil, 200)
	asset = now["doc"].(map[string]any)["assets"].([]any)[0].(map[string]any)
	if fmt.Sprint(asset["sheet"]) != "["+turn+" "+face+" "+side+" "+strings.Join(more, " ")+"]" || asset["views"].(map[string]any)[turn] != "Turnaround" {
		t.Fatal(asset)
	}
	// API 1.128: the sheet keeps the spec it was drawn in (its picture unreadable here: the spec's own boxes, no found)
	if spec := asset["specs"].(map[string]any)[turn].(map[string]any); spec["layout"] != "tall" || len(spec["boxes"].([]any)) != 7 ||
		spec["found"] != nil || spec["layout_off"] != nil || spec["detail"] != nil {
		t.Fatal(spec)
	}
	// API 1.163: a first sheet's boxes become the asset's next sheet's
	if spec := asset["spec"].(map[string]any); spec["layout"] != "tall" || len(spec["boxes"].([]any)) != 7 || spec["found"] != nil {
		t.Fatal(spec)
	}
	// a layout, a spec, not both; the draft from the note and scenes (none here: the default)
	e.call(userA, "POST", views, map[string]any{"revision": now["revision"], "layout": "wide", "spec": map[string]any{"layout": "tall",
		"boxes": []any{map[string]any{"name": "A", "tags": []any{}, "pose": "", "x": 0, "y": 0, "w": 1, "h": 1}}}}, 422)
	if r := e.call(userA, "POST", views, map[string]any{"revision": now["revision"], "layout": "prop"}, 422); r["detail"] != "layout must be one of tall, wide, flying, serpent, tiny for a character" {
		t.Fatal(r)
	}
	if d := e.call(userA, "GET", base+"/assets/a1/sheet-draft", nil, 200); d["layout"] != "tall" || len(d["boxes"].([]any)) != 7 {
		t.Fatal(d)
	}
	e.call(userA, "GET", base+"/assets/a9/sheet-draft", nil, 404)
	again := e.call(userA, "POST", views, map[string]any{"revision": now["revision"], "views": []string{"sheet"}, "first": false, "width": 512, "height": 512}, 202)
	againRun := e.call(userA, "GET", "/v1/studio/runs/"+again["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	if refs := fmt.Sprint(againRun["inputs"].(map[string]any)["echo.refs"]); refs != "[map[image:map[take_id:"+turn+"]]]" {
		t.Fatal(refs)
	}
	// a sheet is never a first frame: an asset with only a sheet is refused, with a view its first view goes
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": again["board"].(map[string]any)["revision"], "ops": []any{
		map[string]any{"op": "asset_add", "asset": map[string]any{"id": "a2", "kind": "character", "handle": "lily", "name": "Lily",
			"sheet": []string{turn}, "views": map[string]any{turn: "Turnaround"}}},
		map[string]any{"op": "add", "mode": "overwrite", "block": map[string]any{"lane": "shots", "at": 96, "length": 48,
			"kind": "video", "name": "Shot 2", "request": map[string]any{"kind": "video", "model": "echo-image-to-video",
				"prompt": "Lily waves", "first": map[string]any{"asset": "a2"}}, "takes": []string{}, "effects": []any{}}}}}, 200)
	board = ed["board"].(map[string]any)
	shot2 := ""
	for _, x := range board["doc"].(map[string]any)["blocks"].([]any) {
		if x.(map[string]any)["name"] == "Shot 2" {
			shot2 = x.(map[string]any)["id"].(string)
		}
	}
	if r := e.call(userA, "POST", base+"/run", map[string]any{"revision": board["revision"], "blocks": []string{shot2}}, 422); r["detail"] != "Shot 2: Lily has only a sheet: add a Front view for a first frame" {
		t.Fatal(r)
	}
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": board["revision"], "ops": []any{
		map[string]any{"op": "asset", "id": "a2", "set": map[string]any{"sheet": []string{turn, face}, "views": map[string]any{turn: "Turnaround", face: "Front"}}}}}, 200)
	r = e.call(userA, "POST", base+"/run", map[string]any{"revision": ed["board"].(map[string]any)["revision"], "blocks": []string{shot2}}, 202)
	shot2Run := e.call(userA, "GET", "/v1/studio/runs/"+r["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	if in := fmt.Sprint(shot2Run["inputs"]); !strings.Contains(in, face) || strings.Contains(in, turn) {
		t.Fatal(in)
	}
	now = r["board"].(map[string]any)
	// block runs leave asset runs out
	for _, x := range now["runs"].([]any) {
		if x.(map[string]any)["block"] == "" {
			t.Fatal(now["runs"])
		}
	}

	// a picture of your own joins a block, pinned; deleting the asset takes its picks and mentions
	own := e.image(userA)
	ed = e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": now["revision"], "ops": []any{
		map[string]any{"op": "take_add", "id": "f1", "take": own},
		map[string]any{"op": "asset_delete", "id": "a1"}}}, 200)
	f1 := blockOf(ed["board"].(map[string]any), "f1")
	if f1["pinned"] != own || fmt.Sprint(f1["request"].(map[string]any)["panels"].([]any)[0].(map[string]any)["action"]) != "Mara runs" {
		t.Fatal(f1)
	}
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": ed["board"].(map[string]any)["revision"], "ops": []any{
		map[string]any{"op": "take_add", "id": "f1", "take": e.image(userB)}}}, 422)
}

// API 1.163 (alpha.15 row 11): a sheet made with a spec and a detail (the Assistant's and helm mcp's make_views, the
// dialog's Make sheet: one route) keeps them: its boxes on the asset, its detail with the spec it was drawn in.
func TestSheetKeepsItsSettings(t *testing.T) {
	e := setup(t)
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes":  []any{map[string]any{"id": "shots", "name": "Shots", "role": "shots"}},
		"blocks": []any{}, "links": []any{}, "transitions": []any{}, "notes": []string{},
		"assets": []any{map[string]any{"id": "p1", "kind": "prop", "handle": "box", "name": "Box", "sheet": []string{}}},
	}
	b := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Props", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + b["id"].(string)
	box := func(name string, x, y, w, h float64) map[string]any {
		return map[string]any{"name": name, "tags": []any{}, "pose": name + " of {detail}", "x": x, "y": y, "w": w, "h": h}
	}
	spec := map[string]any{"layout": "prop", "boxes": []any{box("Front", 0, 0, 0.5, 1), box("Clasp", 0.5, 0, 0.5, 1)}}
	sh := e.call(userA, "POST", base+"/assets/p1/views", map[string]any{"revision": 1, "detail": " the brass clasp ",
		"spec": spec, "width": 1024, "height": 1024}, 202)
	runID := sh["started"].([]any)[0].(map[string]any)["run_id"].(string)
	session := sh["board"].(map[string]any)["session_id"].(string)
	e.relay()
	take := e.takeOf(userA, session, runID)
	e.emit(userA, session, runID, "status", 3, map[string]any{"status": "succeeded"})
	asset := e.call(userA, "GET", base, nil, 200)["doc"].(map[string]any)["assets"].([]any)[0].(map[string]any)
	drawn := asset["specs"].(map[string]any)[take].(map[string]any)
	if drawn["detail"] != "the brass clasp" || len(drawn["boxes"].([]any)) != 2 {
		t.Fatal(drawn)
	}
	next := asset["spec"].(map[string]any)
	if next["layout"] != "prop" || fmt.Sprint(next["boxes"]) != fmt.Sprint(drawn["boxes"]) || next["detail"] != nil {
		t.Fatal(next)
	}
	// a box edit made while a redraw is in flight survives its landing
	rev := e.call(userA, "GET", base, nil, 200)["revision"]
	again := e.call(userA, "POST", base+"/assets/p1/views", map[string]any{"revision": rev, "spec": spec, "reference": false,
		"width": 1024, "height": 1024}, 202)
	runID = again["started"].([]any)[0].(map[string]any)["run_id"].(string)
	edited := map[string]any{"layout": "prop", "boxes": []any{box("Whole", 0, 0, 1, 1)}}
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": again["board"].(map[string]any)["revision"],
		"ops": []any{map[string]any{"op": "asset", "id": "p1", "set": map[string]any{"spec": edited}}}}, 200)
	e.relay()
	take = e.takeOf(userA, session, runID)
	e.emit(userA, session, runID, "status", 3, map[string]any{"status": "succeeded"})
	asset = e.call(userA, "GET", base, nil, 200)["doc"].(map[string]any)["assets"].([]any)[0].(map[string]any)
	if _, ok := asset["specs"].(map[string]any)[take]; !ok {
		t.Fatal(asset)
	}
	if boxes := asset["spec"].(map[string]any)["boxes"].([]any); len(boxes) != 1 || boxes[0].(map[string]any)["name"] != "Whole" {
		t.Fatal(asset["spec"])
	}
}
