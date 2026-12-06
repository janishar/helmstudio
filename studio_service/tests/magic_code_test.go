package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Code shots in Magic (API 1.138, plan 60; contracts/README.md "Magic: code shots"): Code is a video model; Run holds
// a code shot in the board's session indexed to the block (its brief from the scene, the frame's beats, the cast and
// the Look); its take joins the block; an options change re-renders for 0 tokens, a prompt change writes again;
// Change… edits the take onto the block; Fix on a failed write and a take's code-edit land on the block; a block
// gone, off or its board deleted stops its held run; the plan counts tokens and writers.

func codeBoard() map[string]any {
	blk := func(id, lane string, at, length int, kind, name string, request map[string]any) map[string]any {
		request["kind"] = kind
		return map[string]any{"id": id, "lane": lane, "at": at, "length": length, "kind": kind, "name": name,
			"request": request, "takes": []string{}, "effects": []any{}}
	}
	return map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes": []any{map[string]any{"id": "script", "name": "Script", "role": "script"},
			map[string]any{"id": "story", "name": "Storyboard", "role": "storyboard"},
			map[string]any{"id": "shots", "name": "Shots", "role": "shots"}},
		"blocks": []any{
			blk("sc1", "script", 0, 192, "scene", "Scene 1", map[string]any{"heading": "EXT. PIER – DAWN",
				"text": "Ana walks to the lamp.", "refs": []any{map[string]any{"asset": "a1"}}}),
			blk("f1", "story", 0, 96, "frame", "Frame 1", map[string]any{"prompt": "the pier", "panels": []any{
				map[string]any{"id": "p1", "length": 35, "action": "The title fades in", "camera": "Static"},
				map[string]any{"id": "p2", "length": 61, "action": "It holds", "line": "Welcome"}}}),
			blk("c1", "shots", 0, 96, "video", "Title", map[string]any{"model": "echo-code", "prompt": "A title card",
				"code": map[string]any{"style": "code-styles/cutline", "options": map[string]any{"palette": "Lagoon"},
					"texts": map[string]any{"title": "The Keeper"}}}),
			blk("c2", "shots", 96, 96, "video", "Map", map[string]any{"model": "echo-code", "prompt": "A map",
				"code": map[string]any{"style": "code-styles/cutline"}})},
		"links": []any{}, "transitions": []any{}, "notes": []string{},
		"assets":    []any{map[string]any{"id": "a1", "kind": "character", "handle": "ana", "name": "Ana", "sheet": []string{}, "note": "the keeper"}},
		"look_book": map[string]any{"words": "35 mm film, soft grain", "palette": []any{map[string]any{"hex": "#b7410e", "name": "rust"}}, "pictures": []string{}},
	}
}

// codeRendered finishes the held code shot runID of session sid: its bundle and manifest stored, done, released and
// its take made. It returns the take.
func (e *env) codeRendered(sid, runID string, w *message.CodeWrite) string {
	e.t.Helper()
	prefix, w := e.codeBundle(runID, w)
	e.codeEvent(userA, runID, "done", map[string]any{"seq": 9, "bundle_key": prefix + "bundle.zip", "manifest": map[string]any{
		"width": w.Width, "height": w.Height, "fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "files": 3, "bytes": 900},
		"tokens_in": 500, "tokens_out": 100})
	e.relay()
	take := e.takeOf(userA, sid, runID)
	e.emit(userA, sid, runID, "status", 3, map[string]any{"status": "succeeded"})
	return take
}

// codeBundle stores held code shot runID's bundle and manifest (from w, else its write message); it returns their
// folder and the write.
func (e *env) codeBundle(runID string, w *message.CodeWrite) (string, *message.CodeWrite) {
	e.t.Helper()
	prefix := fmt.Sprintf("u/%s/code/%s/", userA, runID)
	var pack struct {
		Styles []struct {
			Options []map[string]any `json:"options"`
		} `json:"styles"`
	}
	raw, _ := os.ReadFile("../../plugins/code-styles/plugin.json")
	_ = json.Unmarshal(raw, &pack)
	if w == nil { // its write message, from the outbox
		w = new(message.CodeWrite)
		sent, _ := e.codeSent()
		_ = json.Unmarshal(sent["cmd.code.write "+runID].Data, w)
	}
	manifest, _ := json.Marshal(map[string]any{"format": 1, "entry": "index.html", "width": w.Width, "height": w.Height,
		"fps": w.FPS, "duration_s": w.DurationS, "dim": "2d", "seed": w.Seed, "style": w.Style, "writer": w.Writer,
		"libs": []any{}, "files": []any{}, "inputs": []any{}, "options": w.Options, "options_schema": pack.Styles[0].Options,
		"texts": w.Texts})
	_ = e.store.Put(context.Background(), prefix+"manifest.json", bytes.NewReader(manifest), int64(len(manifest)), "application/json")
	_ = e.store.Put(context.Background(), prefix+"bundle.zip", strings.NewReader("PK"), 2, "application/zip")
	return prefix, w
}

func TestMagicCodeShots(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	e.host(0)
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Pier", "doc": codeBoard()}, 201)
	base := "/v1/studio/magic/boards/" + board["id"].(string)
	get := func() map[string]any { return e.call(userA, "GET", base, nil, 200) }
	revision := func() float64 { return get()["revision"].(float64) }
	edit := func(ops ...any) {
		e.t.Helper()
		e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": revision(), "ops": ops}, 200)
	}
	status := func(id string) map[string]any { return get()["status"].(map[string]any)[id].(map[string]any) }
	run := func(blocks ...string) map[string]any {
		return e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": blocks}, 202)
	}

	// Code is listed under video
	kinds := e.call(userA, "GET", "/v1/studio/magic/kinds", nil, 200)["kinds"].([]any)
	video := kinds[0].(map[string]any)["models"].([]any)
	code := video[len(video)-1].(map[string]any)
	if code["code"] != true || code["workflow_id"] != "echo-code" || code["name"] != "Code" {
		t.Fatal(code)
	}

	// the plan: its cost, tokens per lane and in all; no writer is busy
	plan := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c1"}}, 200)
	pb := plan["blocks"].([]any)[0].(map[string]any)
	if pb["source"] != "style" || pb["code"] == nil || pb["seconds"] == nil || plan["tokens"] == nil || plan["writers_busy"] != nil {
		t.Fatal(plan)
	}

	// Run: held in the board's session, indexed, its brief from the board
	started := run("c1")["started"].([]any)
	id := started[0].(map[string]any)["run_id"].(string)
	r := e.call(userA, "GET", "/v1/studio/runs/"+id, nil, 200)
	if r["session_id"] != get()["session_id"] || r["code"].(map[string]any)["step"] != "write" {
		t.Fatal(r)
	}
	sent, _ := e.codeSent()
	var w message.CodeWrite
	_ = json.Unmarshal(sent["cmd.code.write "+id].Data, &w)
	for _, want := range []string{"A title card", "Scene: EXT. PIER – DAWN", "0.0–1.5 s: The title fades in. Camera: Static.",
		"Line: Welcome.", "- Ana (character): the keeper", "Look: 35 mm film, soft grain.", "Palette: rust #b7410e."} {
		if !strings.Contains(w.Prompt, want) {
			t.Fatalf("brief has no %q: %s", want, w.Prompt)
		}
	}
	if w.Width != 1280 || w.Height != 720 || w.FPS != 24 || w.DurationS != 4 || w.StillsFirst || w.Texts["title"] != "The Keeper" {
		t.Fatalf("%+v", w)
	}
	b := get()
	if st := statusOf(b, "c1"); st != "running" {
		t.Fatal(st)
	}
	runs := b["runs"].([]any)
	if c := runs[len(runs)-1].(map[string]any)["code"].(map[string]any); c["step"] != "write" {
		t.Fatal(c)
	}
	// a shot made in Create meanwhile goes to the newest listed session, never the board's hidden one
	if other := e.shot(userA, map[string]any{"style": "cutline", "prompt": "x"}, 202); other["session_id"] == r["session_id"] {
		t.Fatal("a Create shot went into the board's session")
	}
	// a waiting block is running: Run lane skips it
	lane := e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "lane": "shots"}, 202)
	if len(lane["started"].([]any)) != 1 || lane["skipped"].([]any)[0].(map[string]any)["block"] != "c1" {
		t.Fatal(lane)
	}
	c2 := lane["started"].([]any)[0].(map[string]any)["run_id"].(string)
	sent, _ = e.codeSent()
	var w2 message.CodeWrite
	_ = json.Unmarshal(sent["cmd.code.write "+c2].Data, &w2)

	// rendered: its take joins the block; the agent view shows its code and brief
	sid := r["session_id"].(string)
	take := e.codeRendered(sid, id, &w)
	if st := status("c1"); st["status"] != "done" {
		t.Fatal(st)
	}
	agent := e.call(userA, "GET", base+"?view=agent", nil, 200)
	for _, x := range agent["blocks"].([]any) {
		if x := x.(map[string]any); x["id"] == "c1" {
			if x["take_id"] != take || x["code"].(map[string]any)["run_id"] != id || !strings.Contains(x["reads"].(map[string]any)["prompt"].(string), "Beats:") {
				t.Fatal(x)
			}
		}
	}

	// an options change: out of date, rerender; Run re-renders from its code (no writer)
	edit(map[string]any{"op": "block", "id": "c1", "set": map[string]any{"request": map[string]any{"kind": "video",
		"model": "echo-code", "prompt": "A title card", "code": map[string]any{"style": "code-styles/cutline",
			"options": map[string]any{"palette": "Plum"}, "texts": map[string]any{"title": "The Keeper"}}}}})
	if st := status("c1"); st["status"] != "out_of_date" || st["rerender"] != true {
		t.Fatal(st)
	}
	if p := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c1"}}, 200)["blocks"].([]any)[0].(map[string]any); p["code"].(map[string]any)["tokens"] != 0.0 {
		t.Fatal(p)
	}
	re := run("c1")["started"].([]any)[0].(map[string]any)["run_id"].(string)
	sent, _ = e.codeSent()
	w = message.CodeWrite{}
	_ = json.Unmarshal(sent["cmd.code.write "+re].Data, &w)
	if w.Writer != nil || w.Edit == nil || w.Edit.Change != nil || w.Options["palette"] != "Plum" {
		t.Fatalf("not a re-render: %+v", w)
	}
	again := e.codeRendered(sid, re, &w)
	if st := status("c1"); st["status"] != "done" || st["rerender"] != nil {
		t.Fatal(st)
	}

	// Change…: the take edited onto the block, a version of it; another user's board 404, not a code shot 422
	e.call(userB, "POST", base+"/blocks/c1/code-edit", map[string]any{"change": "bigger"}, 404)
	if d := e.call(userA, "POST", base+"/blocks/f1/code-edit", map[string]any{"change": "bigger"}, 422)["detail"]; d != "Not a code shot" {
		t.Fatal(d)
	}
	if p := e.call(userA, "POST", base+"/blocks/c1/code-edit", map[string]any{"change": "bigger", "plan": true}, 200); p["code"] == nil {
		t.Fatal(p)
	}
	ch := e.call(userA, "POST", base+"/blocks/c1/code-edit", map[string]any{"change": "bigger", "take": again}, 202)
	chID := ch["started"].([]any)[0].(map[string]any)["run_id"].(string)
	if c := e.call(userA, "GET", "/v1/studio/runs/"+chID, nil, 200)["code"].(map[string]any); c["writer"] == nil {
		t.Fatal(c)
	}
	if e.count(`SELECT count(*) FROM magic_runs WHERE run_id = $1 AND block = 'c1'`, chID) != 1 {
		t.Fatal("Change… not indexed")
	}
	e.call(userA, "POST", base+"/blocks/zz/code-edit", map[string]any{"change": "x"}, 404)
	if d := e.call(userA, "POST", base+"/blocks/c1/code-edit", map[string]any{"change": "x"}, 409)["detail"]; d != "Title is already running" {
		t.Fatal(d)
	}
	// the take route on a board's take: the board's checks; the block's settings, never the take's
	if d := detailOf(e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{}, 409)); d != "Title is already running" {
		t.Fatal(d)
	}
	e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{"fps": 30}, 422)
	e.codeRendered(sid, chID, nil)
	if st := status("c1"); st["status"] != "done" {
		t.Fatal(st)
	}

	// another fps refits the uneven panels: made_at, rerender; Run re-renders for 0 tokens
	edit(map[string]any{"op": "canvas", "fps": 30})
	if st := status("c1"); st["made_at"] == nil || st["rerender"] != true {
		t.Fatal(st)
	}
	if p := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c1"}}, 200)["blocks"].([]any)[0].(map[string]any); p["code"].(map[string]any)["tokens"] != 0.0 {
		t.Fatal(p)
	}
	fr := run("c1")["started"].([]any)[0].(map[string]any)["run_id"].(string)
	if c := e.call(userA, "GET", "/v1/studio/runs/"+fr, nil, 200)["code"].(map[string]any); c["writer"] != nil {
		t.Fatal(c)
	}
	e.codeRendered(sid, fr, nil)
	if st := status("c1"); st["status"] != "done" || st["made_at"] != nil || st["rerender"] != nil {
		t.Fatal(st)
	}

	// the scene's words change: written again; Change… on the old take keeps that take's write, so still out of date
	edit(map[string]any{"op": "block", "id": "sc1", "set": map[string]any{"request": map[string]any{"kind": "scene",
		"heading": "EXT. PIER – DAWN", "text": "Ana runs to the lamp.", "refs": []any{map[string]any{"asset": "a1"}}}}})
	ch2 := e.call(userA, "POST", base+"/blocks/c1/code-edit", map[string]any{"change": "slower", "take": again}, 202)
	e.codeRendered(sid, ch2["started"].([]any)[0].(map[string]any)["run_id"].(string), nil)
	if st := status("c1"); st["status"] != "out_of_date" || st["rerender"] != nil {
		t.Fatal(st)
	}

	// a board take's own code-edit (Create's, the Assistant's take route) lands on its block too
	tk := e.call(userA, "POST", "/v1/studio/takes/"+take+"/code-edit", map[string]any{}, 202)["id"].(string)
	if e.count(`SELECT count(*) FROM magic_runs WHERE run_id = $1 AND block = 'c1'`, tk) != 1 {
		t.Fatal("take route's edit not indexed")
	}

	// Fix on a failed write that kept its page: refused while its block is off, then on the block with its hash
	prefix, _ := e.codeBundle(c2, &w2)
	e.codeEvent(userA, c2, "failed", map[string]any{"seq": 5, "detail": "Token budget spent", "bundle_key": prefix + "bundle.zip"})
	fix := map[string]any{"action": "fix", "note": "shorter"}
	edit(map[string]any{"op": "block", "id": "c2", "set": map[string]any{"off": true}})
	if d := detailOf(e.call(userA, "POST", "/v1/studio/runs/"+c2+"/code", fix, 422)); d != "Map is turned off" {
		t.Fatal(d)
	}
	edit(map[string]any{"op": "block", "id": "c2", "set": map[string]any{"off": nil}})
	fixed := e.call(userA, "POST", "/v1/studio/runs/"+c2+"/code", fix, 202)["id"].(string)
	if e.count(`SELECT count(*) FROM magic_runs m JOIN magic_runs f ON f.inputs_hash = m.inputs_hash
		WHERE m.run_id = $1 AND m.block = 'c2' AND f.run_id = $2`, fixed, c2) != 1 {
		t.Fatal("Fix not on c2")
	}

	// a prompt change writes again
	edit(map[string]any{"op": "block", "id": "c2", "set": map[string]any{"request": map[string]any{"kind": "video",
		"model": "echo-code", "prompt": "A map of the coast", "code": map[string]any{"style": "code-styles/cutline"}}}})

	// gone: the held edit stops when c1 is deleted, c2's Fix when its board goes
	edit(map[string]any{"op": "delete", "ids": []string{"c1"}, "mode": "overwrite"})
	if s := e.call(userA, "GET", "/v1/studio/runs/"+tk, nil, 200)["status"]; s != "cancelled" {
		t.Fatal(s)
	}
	if sent, _ := e.codeSent(); sent["cmd.code.stop "+tk].Type == "" {
		t.Fatal("no stop for", tk)
	}
	e.call(userA, "DELETE", base, nil, 204)
	if s := e.call(userA, "GET", "/v1/studio/runs/"+fixed, nil, 200)["status"]; s != "cancelled" {
		t.Fatal(s)
	}
}

// The rules on request.code, and a Code shot's reasons: a style off, under 2 s.
func TestMagicCodeRules(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	doc := codeBoard()
	c1 := doc["blocks"].([]any)[2].(map[string]any)
	c1["request"].(map[string]any)["count"] = 2
	if d := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "x", "doc": doc}, 422)["detail"]; d != "doc: blocks[2]: Code shots make one take" {
		t.Fatal(d)
	}
	delete(c1["request"].(map[string]any), "count")
	c1["request"].(map[string]any)["model"] = "echo-video"
	if d := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "x", "doc": doc}, 422)["detail"]; d != "doc: blocks[2]: request.code is a Code shot's" {
		t.Fatal(d)
	}
	c1["request"].(map[string]any)["model"] = "echo-code"
	c1["request"].(map[string]any)["code"].(map[string]any)["style"] = "code-styles/neon"
	c1["length"] = 40 // 40 frames at 24 fps: under 2 s
	doc["blocks"].([]any)[3].(map[string]any)["at"] = 40
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "x", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + board["id"].(string)
	plan := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c1", "c2"}}, 200)["blocks"].([]any)
	if r := plan[0].(map[string]any)["reason"]; r != "Under 2 s" {
		t.Fatal(r)
	}
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": board["revision"], "ops": []any{
		map[string]any{"op": "block", "id": "c2", "set": map[string]any{"request": map[string]any{"kind": "video",
			"model": "echo-code", "prompt": "A map", "code": map[string]any{"style": "code-styles/neon"}}}}}}, 200)
	if r := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c2"}}, 200)["blocks"].([]any)[0].(map[string]any)["reason"]; r != "Style is off: Plugins" {
		t.Fatal(r)
	}
	// an @ pick naming another board's block is not on this board
	odoc := codeBoard()
	odoc["blocks"].([]any)[3].(map[string]any)["id"] = "o9"
	e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "z", "doc": odoc}, 201)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": board["revision"].(float64) + 1, "ops": []any{
		map[string]any{"op": "block", "id": "c2", "set": map[string]any{"request": map[string]any{"kind": "video",
			"model": "echo-code", "prompt": "A map", "code": map[string]any{"style": "code-styles/cutline",
				"inputs": map[string]any{"logo": map[string]any{"block": "o9", "part": "take"}}}}}}}}, 200)
	if r := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"c2"}}, 200)["blocks"].([]any)[0].(map[string]any)["reason"]; r != "logo: its pick is not on the board" {
		t.Fatal(r)
	}
	// nine to write: one waits for a writer (8 slots)
	doc = codeBoard()
	blocks := doc["blocks"].([]any)[:3]
	for i := range 8 {
		x := map[string]any{"id": fmt.Sprintf("m%d", i), "lane": "shots", "at": 96 * (i + 1), "length": 96, "kind": "video",
			"name": "Map", "takes": []string{}, "effects": []any{}, "request": map[string]any{"kind": "video", "model": "echo-code",
				"prompt": "A map", "code": map[string]any{"style": "code-styles/cutline"}}}
		blocks = append(blocks, x)
	}
	doc["blocks"] = blocks
	board = e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "y", "doc": doc}, 201)
	lane := "shots"
	base = "/v1/studio/magic/boards/" + board["id"].(string)
	if p := e.call(userA, "POST", base+"/plan", map[string]any{"lane": lane}, 200); p["writers_busy"] != 1.0 {
		t.Fatal(p["writers_busy"], p["blocks"])
	}
	// Run lane past the slots: every one starts (the ninth waits for a writer) and every one lands; once they are
	// writing, the plan counts none twice
	b := e.call(userA, "GET", base, nil, 200)
	started := e.call(userA, "POST", base+"/run", map[string]any{"revision": b["revision"], "lane": lane}, 202)["started"].([]any)
	if len(started) != 9 {
		t.Fatal(started)
	}
	if p := e.call(userA, "POST", base+"/plan", map[string]any{"lane": lane}, 200); p["writers_busy"] != nil {
		t.Fatal(p["writers_busy"])
	}
	sid := e.call(userA, "GET", base, nil, 200)["session_id"].(string)
	for _, x := range started {
		e.codeRendered(sid, x.(map[string]any)["run_id"].(string), nil)
	}
	for id, st := range e.call(userA, "GET", base, nil, 200)["status"].(map[string]any) {
		if strings.HasPrefix(id, "c") || strings.HasPrefix(id, "m") {
			if st.(map[string]any)["status"] != "done" {
				t.Fatal(id, st)
			}
		}
	}
}
