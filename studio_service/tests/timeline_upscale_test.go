package tests

import (
	"strings"
	"testing"
)

// Upscale in the Timeline and Export (API 1.124, contracts/README.md "Upscale: the Timeline and Export"; plan 48 phase
// 3): a clip's Upscale… with the sequence's canvas and session, Use on clip (replace takes an upscale of the clip's
// own take), the export plan's below_canvas, and Upscale them first: the job waits for the runs, a failed one fails
// it, and when the last succeeds the takes are replaced in one revision and the export is sent.
func TestTimelineUpscale(t *testing.T) {
	e := setup(t)
	e.mediaHost(0)
	video, other := e.clipTake(userA, 5, true, nil), e.clipTake(userA, 5, true, nil) // 256×128
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{video, other}}, 201)
	id := tl["id"].(string)
	base := "/v1/studio/timelines/" + id
	ids := clipIDs(tl)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": []any{
		map[string]any{"op": "canvas", "width": 512, "height": 256}}}, 200)
	at := map[string]any{"timeline_id": id}

	// Upscale… on a clip: canvas is the sequence's, listed first; the run is in the sequence's session
	up := "/v1/studio/takes/" + video + "/upscale"
	plan := e.call(userA, "POST", up, map[string]any{"size": "canvas", "timeline": at, "plan": true}, 200)
	if plan["width"] != 512.0 || plan["height"] != 256.0 || plan["sizes"].([]any)[0].(map[string]any)["size"] != "canvas" {
		t.Fatal(plan)
	}
	if got := e.call(userA, "POST", up, map[string]any{"size": "canvas"}, 422)["detail"]; got != "canvas is a board's size" {
		t.Fatal(got)
	}
	theirs := e.clipTake(userB, 5, true, nil)
	e.call(userB, "POST", "/v1/studio/takes/"+theirs+"/upscale", map[string]any{"size": "canvas", "timeline": at, "plan": true}, 404)
	run := e.call(userA, "POST", up, map[string]any{"size": "canvas", "timeline": at}, 202)
	tl = e.call(userA, "GET", base, nil, 200)
	if run["session_id"] != tl["session_id"] || run["inputs"].(map[string]any)["upscale.width"] != 512.0 {
		t.Fatal(run["session_id"], tl["session_id"], run["inputs"])
	}
	succeed := func(runID string) string {
		e.t.Helper()
		e.relay()
		r := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)
		out := videoOutput(userA, runID)
		out["width"], out["height"] = 512, 256
		e.emit(userA, r["session_id"].(string), runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
		e.emit(userA, r["session_id"].(string), runID, "output", 2, out)
		e.emit(userA, r["session_id"].(string), runID, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
		return e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)["outputs"].([]any)[0].(map[string]any)["take_id"].(string)
	}
	made := succeed(run["id"].(string))

	// Use on clip: replace takes an upscale of the clip's own take, never another clip's
	edit := func(clip string, want int) map[string]any {
		return e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 2, "dry_run": true,
			"ops": []any{map[string]any{"op": "replace", "clip": clip, "take_id": made}}}, want)
	}
	if got := edit(ids[1], 422); got["code"] != "not_alternative" {
		t.Fatal(got)
	}
	if got := edit(ids[0], 200); got["timeline"].(map[string]any)["takes"].(map[string]any)[made].(map[string]any)["upscale_of"] != video {
		t.Fatal(got)
	}

	// the plan lists both clips below the canvas
	below := e.call(userA, "POST", base+"/export/plan", map[string]any{}, 200)["below_canvas"].([]any)
	if len(below) != 2 || below[0].(map[string]any)["clip"] != ids[0] || below[0].(map[string]any)["width"] != 256.0 ||
		below[0].(map[string]any)["seconds"].(float64) <= 0 {
		t.Fatal(below)
	}

	// Upscale them first: the job waits, not sent; one run failing fails it
	export := func() (map[string]any, []string) {
		e.t.Helper()
		job := e.call(userA, "POST", base+"/export", map[string]any{"revision": 2, "upscale": map[string]any{"model": "3b"}}, 202)
		u := job["upscale"].(map[string]any)
		var runs []string
		for _, r := range u["runs"].([]any) {
			runs = append(runs, r.(map[string]any)["run_id"].(string))
		}
		if job["status"] != "queued" || u["waiting"] != true || len(runs) != 2 {
			t.Fatal(job)
		}
		return job, runs
	}
	job, runs := export()
	subjects, _ := e.relay()
	for _, s := range subjects {
		if strings.HasPrefix(s, "cmd.media.") {
			t.Fatal("sent while waiting", subjects)
		}
	}
	e.call(userA, "POST", "/v1/studio/runs/"+runs[1]+"/cancel", nil, 202)
	got := e.call(userA, "GET", "/v1/studio/media-jobs/"+job["id"].(string), nil, 200)
	if got["status"] != "failed" || !strings.HasPrefix(got["failure"].(map[string]any)["detail"].(string), "Upscale of Shot 2: ") {
		t.Fatal(got)
	}
	e.exec(`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE id = $1`, runs[0])

	// again: both succeed, the takes are replaced in one revision (Undo-able) and the export is sent at it
	job, runs = export()
	succeed(runs[0])
	if got := e.call(userA, "GET", "/v1/studio/media-jobs/"+job["id"].(string), nil, 200); got["upscale"].(map[string]any)["waiting"] != true {
		t.Fatal(got)
	}
	succeed(runs[1])
	got = e.call(userA, "GET", "/v1/studio/media-jobs/"+job["id"].(string), nil, 200)
	if got["status"] != "queued" || got["upscale"].(map[string]any)["waiting"] != false || got["revision"] != 3.0 {
		t.Fatal(got)
	}
	tl = e.call(userA, "GET", base, nil, 200)
	for i, c := range v1(tl) {
		if take := c.(map[string]any)["take_id"]; take == video || take == other || tl["revision"] != 3.0 {
			t.Fatal(i, take, tl["revision"])
		}
	}
	subjects, _ = e.relay()
	if !strings.Contains(strings.Join(subjects, " "), "cmd.media.fake.fake") {
		t.Fatal(subjects)
	}
	e.call(userA, "POST", base+"/undo", map[string]any{"revision": 3}, 200)
	if v1(e.call(userA, "GET", base, nil, 200))[0].(map[string]any)["take_id"] != video {
		t.Fatal("undo")
	}

	// cancelling a waiting job ends it at once
	e.exec(`UPDATE media_jobs SET status = 'cancelled' WHERE id = $1`, job["id"])
	job = export2(e, base)
	if got := e.call(userA, "POST", "/v1/studio/media-jobs/"+job["id"].(string)+"/cancel", nil, 200); got["status"] != "cancelled" {
		t.Fatal(got)
	}
}

// export2 exports base's current revision with Upscale them first.
func export2(e *env, base string) map[string]any {
	e.t.Helper()
	rev := e.call(userA, "GET", base, nil, 200)["revision"].(float64)
	return e.call(userA, "POST", base+"/export", map[string]any{"revision": rev, "upscale": map[string]any{"model": "3b"}}, 202)
}
