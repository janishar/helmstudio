package tests

import (
	"testing"
)

// TestFillLoading (alpha.18 row 8): a fill run of a clip's or a shot's own key shows on it (first, current, waiting)
// whatever started it: the sequence's edit, the board's edit (try again), the fill route forcing a new version over a
// ready one (redo; with a sequence, or no id), waiting and running. It clears when it lands (the new version current) or fails (the ready one current again; failed only where
// no ready version of the key exists).
func TestFillLoading(t *testing.T) {
	e := setup(t)
	orig := e.clipTake(userA, 2, true, nil)
	e.exec(`UPDATE takes SET bytes = 5 WHERE id = $1`, orig) // its stored object's size: a run's input
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{orig}}, 201)
	tid, clip := tl["id"].(string), v1(tl)[0].(map[string]any)["id"].(string)
	var bid string // the board, made below

	own := func() (map[string]any, []any, []any) { // the clip's and the shot's fills
		c := e.call(userA, "GET", "/v1/studio/timelines/"+tid, nil, 200)["fills"].(map[string]any)[clip].([]any)
		b := e.call(userA, "GET", "/v1/studio/magic/boards/"+bid, nil, 200)["fills"].(map[string]any)["s1"].([]any)
		return c[0].(map[string]any), c, b
	}
	shows := func(why, state string, n int) map[string]any {
		t.Helper()
		f, c, b := own()
		g := b[0].(map[string]any)
		if f["state"] != state || f["current"] != true || g["state"] != state || g["current"] != true || len(c) != n ||
			len(b) != n {
			t.Fatal(why, c, b)
		}
		return f
	}
	end := func(f map[string]any, status string) { // as the projector ends it; a success records its version
		if status == "succeeded" {
			e.clipTake(userA, 4, true, map[string]any{"workflow_id": "echo-fill", "inputs": map[string]any{
				"fill.source": map[string]any{"take_id": orig, "in": 0, "out": 2}, "fill.frames": 96, "fill.fps": 24,
				"fill.model": "rife"}})
		}
		e.exec(`UPDATE runs SET status = $2, finished_at = clock_timestamp() WHERE id = $1`, f["run_id"], status)
	}

	// the board first plays the shot at 1×; the sequence's edit slows the clip to 0.5× (4 s, 96 frames) and starts it
	board := magicRunBoard(orig)
	board["blocks"] = board["blocks"].([]any)[:1]
	bid = e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Rain", "doc": board}, 201)["id"].(string)
	e.call(userA, "POST", "/v1/studio/timelines/"+tid+"/edits", map[string]any{"base_revision": 1, "ops": []any{
		map[string]any{"op": "set", "clip": clip, "speed": "fill", "hold": 4, "frames": "rife"}}}, 200)
	// the board's edit slows the shot to the same key: the run already going shows there too, none started
	e.call(userA, "POST", "/v1/studio/magic/boards/"+bid+"/edits", map[string]any{"base_revision": 1, "ops": []any{
		map[string]any{"op": "trim", "id": "s1", "length": 96},
		map[string]any{"op": "block", "id": "s1", "set": map[string]any{"speed": "fill", "frames": "rife"}}}}, 200)
	queued := `SELECT count(*) FROM runs WHERE workflow_id = 'echo-fill' AND status = 'queued'`
	if n := e.count(queued); n != 1 {
		t.Fatal("one run for the one key", n)
	}
	f := shows("edit", "waiting", 1)
	e.exec(`UPDATE runs SET status = 'running', progress = '{"node": "fill", "step": 1, "of": 4}' WHERE id = $1`, f["run_id"])
	if f := shows("running", "running", 1); f["progress"] != 0.25 {
		t.Fatal(f)
	}
	end(f, "failed")
	shows("edit failed", "failed", 1)

	// the board's edit naming the frames again tries again (board edit route), then it lands
	e.call(userA, "POST", "/v1/studio/magic/boards/"+bid+"/edits", map[string]any{"base_revision": 2, "ops": []any{
		map[string]any{"op": "block", "id": "s1", "set": map[string]any{"frames": "rife"}}}}, 200)
	end(shows("try again", "waiting", 1), "succeeded")
	v1 := shows("landed", "ready", 1)["take_id"]

	// a new version forced over the ready one (redo): loading shows; the ready one stays current (it plays) until then
	redo := func(at map[string]any) map[string]any {
		body := map[string]any{"model": "rife", "in": 0, "out": 2, "frames": 96, "fps": 24}
		for k, v := range at {
			body[k] = v
		}
		e.call(userA, "POST", "/v1/studio/takes/"+orig+"/fill", body, 202)
		f := shows("redo", "waiting", 2)
		if _, c, _ := own(); c[1].(map[string]any)["take_id"] != v1 || c[1].(map[string]any)["current"] != true {
			t.Fatal("the ready one plays while the new one renders", c)
		}
		return f
	}
	end(redo(map[string]any{"timeline_id": tid}), "failed")
	if f := shows("redo failed", "ready", 1); f["take_id"] != v1 {
		t.Fatal("back on the ready one", f)
	}
	end(redo(nil), "succeeded") // the fill route with no id: the take's or the latest session
	if f, c, _ := own(); f["take_id"] == v1 || len(c) != 2 || c[1].(map[string]any)["current"] != false {
		t.Fatal("the newest ready one is current", c)
	}
}
