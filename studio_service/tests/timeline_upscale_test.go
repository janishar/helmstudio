package tests

import (
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/micro"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/common"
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
	succeed := func(runID string) string { return upscaled(e, runID) }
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

	// the plan lists both clips below the output (the canvas: no settings), each at Auto's pick (an upload: Natural,
	// the fake standing in), and the Upscale popup's five rows (API 1.171)
	xplan := e.call(userA, "POST", base+"/export/plan", map[string]any{}, 200)
	below, rows := xplan["below_canvas"].([]any), xplan["upscales"].([]any)
	if len(below) != 2 || below[0].(map[string]any)["clip"] != ids[0] || below[0].(map[string]any)["width"] != 256.0 ||
		below[0].(map[string]any)["seconds"].(float64) <= 0 || below[0].(map[string]any)["model"] != "natural" ||
		len(rows) != 5 || rows[0].(map[string]any)["model"] != "auto" || rows[0].(map[string]any)["reason"] != nil {
		t.Fatal(below, rows)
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
		if job["status"] != "queued" || u["waiting"] != true || len(runs) != 2 || u["runs"].([]any)[0].(map[string]any)["model"] != "3b" {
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

	// cancelling a waiting job ends it at once and (API 1.171) cancels its runs not yet done; a finished one stays
	e.exec(`UPDATE media_jobs SET status = 'cancelled' WHERE id = $1`, job["id"])
	job = export2(e, base, "auto")
	u := job["upscale"].(map[string]any)
	first, second := u["runs"].([]any)[0].(map[string]any), u["runs"].([]any)[1].(map[string]any)
	if u["model"] != "auto" || first["model"] != "natural" {
		t.Fatal(u)
	}
	if in := e.call(userA, "GET", "/v1/studio/runs/"+first["run_id"].(string), nil, 200)["inputs"].(map[string]any); in["upscale.width"] != 512.0 {
		t.Fatal(in)
	}
	succeed(first["run_id"].(string))
	if got := e.call(userA, "POST", "/v1/studio/media-jobs/"+job["id"].(string)+"/cancel", nil, 200); got["status"] != "cancelled" {
		t.Fatal(got)
	}
	if got := e.call(userA, "GET", "/v1/studio/runs/"+second["run_id"].(string), nil, 200); got["status"] != "cancelled" {
		t.Fatal(got)
	}
	if got := e.call(userA, "GET", "/v1/studio/runs/"+first["run_id"].(string), nil, 200); got["status"] != "succeeded" {
		t.Fatal(got)
	}
	if got := e.call(userA, "GET", "/v1/studio/media-jobs/"+job["id"].(string), nil, 200); got["status"] != "cancelled" {
		t.Fatal("a cancelled run fails no ended export", got)
	}

	// a choice outside the five is refused
	rev := e.call(userA, "GET", base, nil, 200)["revision"]
	e.call(userA, "POST", base+"/export", map[string]any{"revision": rev, "upscale": map[string]any{"model": "4x"}}, 422)
}

// upscaled succeeds userA's upscale run with a 512×256 video take, its id.
func upscaled(e *env, runID string) string {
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

// Save to download with Upscale (alpha.18 row 3): once the file is stored the clips go back to their original takes
// and the upscale takes the export made are deleted (swept after Grace), except one another sequence holds; Gallery
// keeps them on the clips.
func TestTimelineExportDownloadUpscales(t *testing.T) {
	e := setup(t)
	group := &micro.NatsJetStreamGroup{}
	studio.NewProjector(e.pool).MountMedia(group)
	e.mediaHost(0)
	video, other := e.clipTake(userA, 5, true, nil), e.clipTake(userA, 5, true, nil) // 256×128
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{video, other}}, 201)
	base := "/v1/studio/timelines/" + tl["id"].(string)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": []any{
		map[string]any{"op": "canvas", "width": 512, "height": 256}}}, 200)
	takes := func() []any {
		var out []any
		for _, c := range v1(e.call(userA, "GET", base, nil, 200)) {
			out = append(out, c.(map[string]any)["take_id"])
		}
		return out
	}
	deleted := func(id string) bool {
		e.t.Helper()
		var gone bool
		if err := common.System(t.Context(), e.pool, func(tx pgx.Tx) error {
			return tx.QueryRow(t.Context(), `SELECT deleted_at IS NOT NULL FROM takes WHERE id = $1`, id).Scan(&gone)
		}); err != nil {
			t.Fatal(err)
		}
		return gone
	}
	export := func(save string, meanwhile func(made []string)) []string {
		e.t.Helper()
		rev := e.call(userA, "GET", base, nil, 200)["revision"]
		job := e.call(userA, "POST", base+"/export", map[string]any{"revision": rev, "save": save,
			"upscale": map[string]any{"model": "3b"}}, 202)
		var made []string
		for _, r := range job["upscale"].(map[string]any)["runs"].([]any) {
			made = append(made, upscaled(e, r.(map[string]any)["run_id"].(string)))
		}
		if meanwhile != nil {
			meanwhile(made)
		}
		e.relay()
		jobID := job["id"].(string)
		prefix := "u/" + userA + "/exports/" + jobID + "/"
		frame := func(name string) map[string]any {
			return map[string]any{"key": prefix + name, "width": 512, "height": 256, "bytes": 9}
		}
		e.media(group, userA, jobID, "status", 1, map[string]any{"status": "succeeded", "encoder": "libx264", "result": map[string]any{
			"key": prefix + "export.mp4", "width": 512, "height": 256, "bytes": 9000, "mode": "encode",
			"video": map[string]any{"duration_s": 5, "fps": 24, "frames": 120, "has_audio": true,
				"poster": frame("export.poster.png"), "last": frame("export.last.png")}}})
		if got := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200); got["status"] != "succeeded" {
			t.Fatal(got)
		}
		return made
	}

	lengths := func() []any { // each stored clip's in, out, hold, speed (absent: nil)
		e.t.Helper()
		var doc struct {
			Tracks []struct {
				Clips []map[string]any `json:"clips"`
			} `json:"tracks"`
		}
		if err := common.System(t.Context(), e.pool, func(tx pgx.Tx) error {
			return tx.QueryRow(t.Context(), `SELECT doc FROM timelines WHERE id = $1`, tl["id"]).Scan(&doc)
		}); err != nil {
			t.Fatal(err)
		}
		var out []any
		for _, m := range doc.Tracks[0].Clips {
			out = append(out, []any{m["in"], m["out"], m["hold"], m["speed"]})
		}
		return out
	}
	// the fake's upscale is 49 frames, so the replace trims the 5 s clips to it; the clear puts 0..5 back
	before := fmt.Sprint(lengths())
	var fill string
	made := export("download", func(made []string) {
		// the second's upscale on another sequence too; a Slow-mo version of the first's
		e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{made[1]}}, 201)
		fill = e.clipTake(userA, 5, true, map[string]any{"workflow_id": "echo-fill",
			"inputs": map[string]any{"fill.source": map[string]any{"take_id": made[0]}}})
	})
	if got := takes(); got[0] != video || got[1] != other {
		t.Fatal("not restored", got, made)
	}
	if got := fmt.Sprint(lengths()); got != before {
		t.Fatal("lengths not as before", got, before)
	}
	if !deleted(made[0]) || !deleted(fill) || deleted(made[1]) || deleted(video) || deleted(other) {
		t.Fatal("only the unused upscale (and its Slow-mo version) goes", made)
	}
	e.call(userA, "GET", "/v1/studio/takes/"+made[0], nil, 404)

	made = export("gallery", nil)
	if got := takes(); got[0] != made[0] || got[1] != made[1] || deleted(made[0]) || deleted(made[1]) {
		t.Fatal("gallery keeps its upscales", got, made)
	}
}

// export2 exports base's current revision with Upscale at model.
func export2(e *env, base, model string) map[string]any {
	e.t.Helper()
	rev := e.call(userA, "GET", base, nil, 200)["revision"].(float64)
	return e.call(userA, "POST", base+"/export", map[string]any{"revision": rev, "upscale": map[string]any{"model": model}}, 202)
}
