package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
)

// Upscale (API 1.124, contracts/README.md "Upscale"; plan 48): the plan (sizes from the take's aspect, each model's
// time and peak, Tiles: Auto), its refusals, and the run of the fake echo-upscale with the size resolved.
func TestUpscale(t *testing.T) {
	e := setup(t)
	video, image := e.clipTake(userA, 5, true, nil), e.image(userA) // 256×128, 120 frames
	e.exec(`UPDATE takes SET bytes = 5 WHERE kind = 'video'`)       // clipTake's objects are 5 bytes ("0.mp4")
	path := "/v1/studio/takes/" + video + "/upscale"
	detail := func(path string, body any, want int) string {
		t.Helper()
		return fmt.Sprint(e.call(userA, "POST", path, body, want)["detail"])
	}
	e.host(time.Hour) // the fake runner is off
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201)
	if got := detail(path, map[string]any{"size": "2x"}, 409); got != "Can't upscale: no runner that can upscale is on; start the Mac's runner and ask again." {
		t.Fatal(got)
	}
	e.host(0)
	if got := detail("/v1/studio/takes/"+image+"/upscale", map[string]any{"size": "2x"}, 422); got != "Not a video" {
		t.Fatal(got)
	}
	if got := detail(path, map[string]any{"size": "4k"}, 422); got != "size must be canvas, 720p, 1080p, 2x or {width, height}" {
		t.Fatal(got)
	}
	e.call(userB, "POST", path, map[string]any{"size": "2x"}, 404)
	long := e.clipTake(userA, 21, true, nil)
	if got := detail("/v1/studio/takes/"+long+"/upscale", map[string]any{"size": "2x"}, 422); got != "Over 20 s" {
		t.Fatal(got)
	}

	// the plan: the three sizes with their reasons; 720p (1440×720, above the measured 1280×736) turns tiles on
	plan := e.call(userA, "POST", path, map[string]any{"size": "720p", "plan": true}, 200)
	if fmt.Sprint(plan["sizes"]) != "[map[height:720 reason:<nil> size:720p width:1440] map[height:1080 reason:Over 2048 a side size:1080p width:2160] map[height:256 reason:<nil> size:2x width:512]]" {
		t.Fatal(plan["sizes"])
	}
	models := plan["models"].([]any)
	m3, m7 := models[0].(map[string]any), models[1].(map[string]any)
	if plan["width"] != 1440.0 || plan["tiles"] != "on" || plan["model"] != "3b" || plan["fits"] != true || plan["reason"] != nil ||
		plan["chunks"] != 1.0 || plan["host"] != "fake" || m3["present"] != true || m7["peak_gb"].(float64) <= m3["peak_gb"].(float64) ||
		plan["seconds"] != m3["seconds"] || plan["ask"] != false {
		t.Fatal(plan)
	}
	// 2x stays untiled: echo/upscale's own peak_gb (SeedVR2's floor is seedvr2's), 20 + 2.4 × MP × frames seconds
	if p := e.call(userA, "POST", path, map[string]any{"size": "2x", "plan": true}, 200); p["tiles"] != "off" || p["peak_gb"] != 0.01 || p["seconds"] != 58.0 {
		t.Fatal(p)
	}
	for want, body := range map[string]map[string]any{
		"Already 256×128 or bigger":                    {"size": map[string]any{"width": 128, "height": 64}},
		"Over 2048 a side":                             {"size": "1080p"},
		"Untiled is measured up to 1280×736: tiles on": {"size": "720p", "tiles": "off"},
	} {
		if got := detail(path, body, 422); got != want {
			t.Fatalf("%s: got %s", want, got)
		}
		body["plan"] = true // the plan answers the same words
		if got := e.call(userA, "POST", path, body, 200); got["reason"] != want || got["fits"] != false {
			t.Fatal(got)
		}
	}

	// the run: the fake upscale at the resolved size, tiles as Auto resolved them
	run := e.call(userA, "POST", path, map[string]any{"size": "720p", "model": "7b"}, 202)
	inputs := run["inputs"].(map[string]any)
	if run["workflow_id"] != "echo-upscale" || inputs["upscale.width"] != 1440.0 || inputs["upscale.height"] != 720.0 ||
		inputs["upscale.tiles"] != "on" {
		t.Fatal(run)
	}
	// API 1.171: Fast, Sharp and Natural (the fake standing in where their packs are not published): any length, up to
	// 4096 a side, no tiles; their own estimate; the dialog's models stay SeedVR2's
	longPath := "/v1/studio/takes/" + long + "/upscale"
	e.exec(`UPDATE takes SET bytes = 5 WHERE id = $1`, long)
	p := e.call(userA, "POST", longPath, map[string]any{"size": map[string]any{"width": 4096, "height": 2048}, "model": "anime", "plan": true}, 200)
	if p["reason"] != nil || p["tiles"] != "off" || p["model"] != "anime" || p["seconds"] != 5.0+math.Round(504*0.032768/9.5) ||
		p["models"].([]any)[0].(map[string]any)["model"] != "3b" {
		t.Fatal(p)
	}
	if got := detail(longPath, map[string]any{"size": "2x", "model": "3b"}, 422); got != "Over 20 s" {
		t.Fatal(got)
	}
	if got := detail(path, map[string]any{"size": map[string]any{"width": 4104, "height": 2048}, "model": "general"}, 422); got != "width and height must be 16-4096, multiples of 8" {
		t.Fatal(got)
	}
	if got := detail(path, map[string]any{"size": "2x", "model": "1b"}, 422); got != "model must be 3b, 7b, anime, general or natural" {
		t.Fatal(got)
	}
	nat := e.call(userA, "POST", longPath, map[string]any{"size": "2x", "model": "natural"}, 202)
	if in := nat["inputs"].(map[string]any); nat["workflow_id"] != "echo-upscale" || in["upscale.width"] != 512.0 {
		t.Fatal(nat)
	}
	e.call(userA, "POST", "/v1/studio/runs/"+nat["id"].(string)+"/cancel", nil, 202)

	// queued behind it, the next plan names it
	if p := e.call(userA, "POST", path, map[string]any{"size": "2x", "plan": true}, 200); p["after"] == nil ||
		p["after"].(map[string]any)["run_id"] != run["id"] {
		t.Fatal(p)
	}
	// never listed among the workflows (its own route and dialog)
	for _, w := range e.call(userA, "GET", "/v1/studio/workflows", nil, 200)["workflows"].([]any) {
		if w.(map[string]any)["id"] == "echo-upscale" {
			t.Fatal("echo-upscale is listed")
		}
	}

	// the Assistant: plan: true answers the plan; above the ask rule's limit the card's preview first, its Yes runs
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	ask := func(call string, confirmed bool, args map[string]any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: "upscale", Args: raw, Confirmed: confirmed})
	}
	if r := ask("1", false, map[string]any{"take_id": video, "size": "2x", "plan": true}); r.Code != "" || r.Preview != nil ||
		r.Result.(*dto.UpscalePlan).Width != 512 {
		t.Fatal(r)
	}
	e.exec(`INSERT INTO magic_settings (owner_id, ask_above_gpu_minutes) VALUES ($1, 0.5)`, userA)
	if r := ask("2", false, map[string]any{"take_id": video, "size": "2x"}); r.Preview == nil || r.Result != nil {
		t.Fatal(r)
	}
	if r := ask("2", true, map[string]any{"take_id": video, "size": "2x"}); r.Code != "" || r.Result == nil {
		t.Fatal(r)
	}
}
