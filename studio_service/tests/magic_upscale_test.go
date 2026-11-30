package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// scan reads one row as System into dest.
func (e *env) scan(query string, args []any, dest ...any) {
	e.t.Helper()
	if err := common.System(context.Background(), e.pool, func(tx pgx.Tx) error {
		return tx.QueryRow(context.Background(), query, args...).Scan(dest...)
	}); err != nil {
		e.t.Fatal(err)
	}
}

// Upscale in Magic (API 1.124, contracts/README.md "Upscale: Magic"; plan 48 phase 2): a shot's Upscale… as its board
// run (upscale_of, the plan with the canvas first, the reuse key), and Draft, then upscale: the draft run at the
// draft size, its upscale queued when it succeeds, the two-step status, the plan's two steps, the made-at badge.
func TestMagicUpscale(t *testing.T) {
	e := setup(t)
	e.host(0)
	video := e.clipTake(userA, 5, true, nil) // 256×128
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`)
	doc := magicRunBoard(video)
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Fox", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + board["id"].(string)
	get := func() map[string]any { return e.call(userA, "GET", base, nil, 200) }
	revision := func() float64 { return get()["revision"].(float64) }
	status := func(b map[string]any, id string) map[string]any {
		return b["status"].(map[string]any)[id].(map[string]any)
	}

	// Upscale…: the plan has the canvas first, the board run is indexed with upscale_of
	plan := e.call(userA, "POST", base+"/blocks/s1/upscale", map[string]any{"revision": revision(), "plan": true}, 200)
	if plan["width"] != 1280.0 || plan["height"] != 720.0 || plan["sizes"].([]any)[0].(map[string]any)["size"] != "canvas" {
		t.Fatal(plan)
	}
	if got := e.call(userA, "POST", base+"/blocks/v1/upscale", map[string]any{"revision": revision()}, 422)["detail"]; got != "Line 1 is not a shot" {
		t.Fatal(got)
	}
	if got := e.call(userA, "POST", base+"/blocks/s2/upscale", map[string]any{"revision": revision()}, 422)["detail"]; got != "Shot 2 has no take yet" {
		t.Fatal(got)
	}
	if got := e.call(userA, "POST", "/v1/studio/takes/"+video+"/upscale", map[string]any{"size": "canvas"}, 422)["detail"]; got != "canvas is a board's size" {
		t.Fatal(got)
	}
	e.call(userB, "POST", base+"/blocks/s1/upscale", map[string]any{"revision": revision()}, 404)
	started := e.call(userA, "POST", base+"/blocks/s1/upscale", map[string]any{"revision": revision(), "size": "2x"}, 202)
	up := started["started"].([]any)[0].(map[string]any)["run_id"].(string)
	run := e.call(userA, "GET", "/v1/studio/runs/"+up, nil, 200)
	if run["workflow_id"] != "echo-upscale" || run["inputs"].(map[string]any)["upscale.width"] != 512.0 {
		t.Fatal(run)
	}
	if e.count(`SELECT count(*) FROM magic_runs WHERE run_id = $1 AND upscale_of = $2 AND NOT draft`, up, video) != 1 {
		t.Fatal("not indexed")
	}
	b := get()
	if r := b["runs"].([]any)[len(b["runs"].([]any))-1].(map[string]any); r["upscale_of"] != video || r["draft"] != nil {
		t.Fatal(r)
	}
	if got := e.call(userA, "POST", base+"/blocks/s1/upscale", map[string]any{"revision": revision()}, 409)["detail"]; got != "Shot 1 is already running" {
		t.Fatal(got)
	}
	// it succeeds: its take joins the block; asked again with that key nothing runs and it is pinned
	session := run["session_id"].(string)
	e.relay()
	out := videoOutput(userA, up)
	out["width"], out["height"] = 512, 256
	e.emit(userA, session, up, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, up, "output", 2, out)
	e.emit(userA, session, up, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	b = get()
	block := b["doc"].(map[string]any)["blocks"].([]any)[0].(map[string]any)
	upTake := block["takes"].([]any)[1].(string)
	e.exec(`UPDATE magic_boards SET doc = jsonb_set(doc, '{blocks,0,pinned}', to_jsonb($2::text)) WHERE id = $1`, b["id"], video)
	again := e.call(userA, "POST", base+"/blocks/s1/upscale", map[string]any{"revision": revision(), "size": "2x"}, 202)
	if len(again["started"].([]any)) != 0 || again["board"].(map[string]any)["doc"].(map[string]any)["blocks"].([]any)[0].(map[string]any)["pinned"] != upTake {
		t.Fatal(again)
	}

	// Draft, then upscale: the board's draft on, Run makes the draft at 480 tall, queued with its upscale
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": revision(), "ops": []any{
		map[string]any{"op": "canvas", "draft": map[string]any{"height": 480, "model": "3b"}},
		map[string]any{"op": "block", "id": "s2", "set": map[string]any{"draft": map[string]any{"off": true}}},
		map[string]any{"op": "block", "id": "s1", "set": map[string]any{"pinned": nil}}}}, 200)
	pl := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"s1", "s2"}}, 200)["blocks"].([]any)
	if pl[0].(map[string]any)["steps"] != 2.0 || pl[1].(map[string]any)["steps"] != nil {
		t.Fatal(pl)
	}
	ran := e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"s1"}}, 202)
	draft := ran["started"].([]any)[0].(map[string]any)["run_id"].(string)
	var w, h int
	e.scan(`SELECT width, height FROM magic_runs WHERE run_id = $1 AND draft`, []any{draft}, &w, &h)
	dr := e.call(userA, "GET", "/v1/studio/runs/"+draft, nil, 200)
	// 480 tall on the fake's grid of 64: 832×512
	if w != 832 || h != 512 || fmt.Sprint(dr["inputs"].(map[string]any)["canvas.height"]) != "512" {
		t.Fatal(w, h, dr["inputs"])
	}
	if st := status(ran["board"].(map[string]any), "s1"); st["step"] != "draft" || st["steps"] != 2.0 {
		t.Fatal(st)
	}
	// the draft succeeds: its take joins (made at the draft size) and its upscale to the canvas is queued
	e.relay()
	out = videoOutput(userA, draft)
	out["width"], out["height"], out["bytes"] = w, h, 5 // its object, as the runner stores it
	key := out["key"].(string)
	if err := e.store.Put(context.Background(), key, bytes.NewReader([]byte("0.mp4")), 5, "video/mp4"); err != nil {
		t.Fatal(err)
	}
	e.emit(userA, session, draft, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, draft, "output", 2, out)
	e.emit(userA, session, draft, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	b = get()
	st := status(b, "s1")
	if st["status"] != "running" || st["step"] != "upscale" {
		t.Fatal(st)
	}
	var chained string
	var cw int
	e.scan(`SELECT run_id::text, width FROM magic_runs WHERE block = 's1' AND upscale_of IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
		nil, &chained, &cw)
	if chained == up || cw != 1280 {
		t.Fatal(chained, cw)
	}
	cr := e.call(userA, "GET", "/v1/studio/runs/"+chained, nil, 200)["inputs"].(map[string]any)
	if cr["upscale.width"] != 1280.0 || cr["upscale.height"] != 720.0 {
		t.Fatal(cr)
	}
	// it fails: the draft stays the block's take, the error on the block, made at the draft's size
	e.relay()
	e.emit(userA, session, chained, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, chained, "status", 2, map[string]any{"status": "failed", "error": "out of memory", "host": "fake"})
	st = status(get(), "s1")
	if st["status"] != "done" || st["error"] != "Upscale: out of memory" || st["made_at"].(map[string]any)["height"] != 512.0 {
		t.Fatal(st)
	}
	// Run again with the draft current: only the upscale runs (no new draft)
	ran = e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"s1"}}, 202)
	id := ran["started"].([]any)[0].(map[string]any)["run_id"].(string)
	if e.count(`SELECT count(*) FROM magic_runs WHERE run_id = $1 AND upscale_of IS NOT NULL`, id) != 1 {
		t.Fatal("not an upscale")
	}
	// it succeeds: the block shows it at the canvas, no made-at badge; the run lists it with upscale_of the draft
	e.relay()
	out = videoOutput(userA, id)
	out["width"], out["height"] = 1280, 720
	e.emit(userA, session, id, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, id, "output", 2, out)
	e.emit(userA, session, id, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	b = get()
	if st := status(b, "s1"); st["status"] != "done" || st["made_at"] != nil || st["error"] != nil {
		t.Fatal(st)
	}
	// Run again: the shown take is that draft's upscale, so a new draft; its upscale stopped, the old upscale pinned is
	// out of date
	final := b["doc"].(map[string]any)["blocks"].([]any)[0].(map[string]any)["takes"].([]any)
	finalTake := final[len(final)-1].(string)
	ran = e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"s1"}}, 202)
	draft2 := ran["started"].([]any)[0].(map[string]any)["run_id"].(string)
	e.relay()
	out = videoOutput(userA, draft2)
	out["width"], out["height"], out["bytes"] = w, h, 5
	if err := e.store.Put(context.Background(), out["key"].(string), bytes.NewReader([]byte("0.mp4")), 5, "video/mp4"); err != nil {
		t.Fatal(err)
	}
	e.emit(userA, session, draft2, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emit(userA, session, draft2, "output", 2, out)
	e.emit(userA, session, draft2, "status", 3, map[string]any{"status": "succeeded", "host": "fake"})
	e.exec(`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE status IN ('queued', 'running')`)
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": revision(), "ops": []any{
		map[string]any{"op": "block", "id": "s1", "set": map[string]any{"pinned": finalTake}}}}, 200)
	if st := status(get(), "s1"); st["status"] != "out_of_date" {
		t.Fatal(st)
	}

	// the Assistant's upscale with board: the block's plan, canvas by default; another take than the shown one is refused
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	ask := func(call string, args map[string]any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: "upscale", Args: raw})
	}
	on := map[string]any{"board_id": b["id"], "revision": revision(), "block": "s1"}
	if r := ask("1", map[string]any{"take_id": finalTake, "board": on, "plan": true}); r.Code != "" ||
		r.Result.(*dto.UpscalePlan).Sizes[0].Size != "canvas" {
		t.Fatal(r)
	}
	if r := ask("2", map[string]any{"take_id": video, "board": on, "plan": true}); r.Code == "" {
		t.Fatal(r)
	}
}
