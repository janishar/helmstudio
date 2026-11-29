package studio

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// bigBoard is an agent view of lanes × per blocks, each with a long request and many takes, as decoded JSON.
func bigBoard(lanes, per int) map[string]any {
	var ls, bs []any
	for l := range lanes {
		ls = append(ls, map[string]any{"id": fmt.Sprint("l", l), "name": "Lane", "role": "shots", "hidden": false, "blocks": per})
		for b := range per {
			takes := []any{}
			for range 10 {
				takes = append(takes, "00000000-0000-0000-0000-000000000000")
			}
			bs = append(bs, map[string]any{"id": fmt.Sprint("b", l, "_", b), "lane": fmt.Sprint("l", l), "kind": "video",
				"name": "Shot", "at_s": 0.0, "end_s": 2.0, "status": "done", "take_ids": takes,
				"request": map[string]any{"kind": "video", "prompt": strings.Repeat("rain on the bus ", 30)}})
		}
	}
	raw, _ := json.Marshal(map[string]any{"id": "x", "name": "Big", "revision": 3, "target": map[string]any{"fps": 24},
		"frames": 10, "duration_s": 1, "lanes": ls, "blocks": bs, "transitions": []any{}, "assets": []any{}, "notes": []any{}})
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return out
}

// review of alpha.9: the short form keeps a block's off, mute and has_audio and a lane's off (API 1.115), as small
func TestShowBoardShortKeepsOff(t *testing.T) {
	view := bigBoard(5, 5)
	jsonRows(view["blocks"])[0]["off"], jsonRows(view["blocks"])[1]["mute"] = true, true
	jsonRows(view["blocks"])[1]["has_audio"] = true
	jsonRows(view["lanes"])[2]["off"] = true
	got := shortBoard(view, map[string]any{"seconds": 1.0})
	board := got["board"].(map[string]any)
	blocks, lanes := board["blocks"].([]map[string]any), board["lanes"].([]map[string]any)
	if got["short"] == nil || blocks[0]["off"] != true || blocks[1]["mute"] != true || blocks[1]["has_audio"] != true ||
		lanes[2]["off"] != true || blocks[2]["off"] != nil {
		t.Fatal(blocks[:3], lanes[2])
	}
}

// API 1.114: a big board comes short but keeps every block id; the last lane's block reads back whole.
func TestShowBoardShortAndPick(t *testing.T) {
	plan := map[string]any{"seconds": 9.0, "ask": false, "ask_text": "1 shot", "limit_minutes": 10.0, "blocks": []any{}}
	small := bigBoard(1, 1)
	if got := shortBoard(small, plan); got["short"] != nil || got["board"].(map[string]any)["blocks"] == nil {
		t.Fatal(got)
	}
	for _, n := range []int{5, 400} { // 5 lanes × 5: the summary; 5 × 400 (the 2000-block cap): the ids alone
		view := bigBoard(5, n)
		got := shortBoard(view, plan)
		text, _ := json.Marshal(got)
		board := got["board"].(map[string]any)
		if len(text) > boardReadMax || got["short"] == nil || (board["blocks"] != nil) != (n == 5) {
			t.Fatal(n, len(text), got["short"])
		}
		for _, b := range jsonRows(view["blocks"]) {
			if !strings.Contains(string(text), `"`+b["id"].(string)+`"`) {
				t.Fatal("missing", b["id"])
			}
		}
		lane := "l4"
		picked, missing := pickBoard(view, []string{fmt.Sprint("b4_", n-1)}, &lane)
		blocks := picked["blocks"].([]map[string]any)
		if missing != "" || len(blocks) != n || blocks[n-1]["request"].(map[string]any)["prompt"] != strings.Repeat("rain on the bus ", 30) {
			t.Fatal(missing, len(blocks))
		}
	}
	if _, missing := pickBoard(small, []string{"nope"}, nil); missing != "block nope" {
		t.Fatal(missing)
	}
}
