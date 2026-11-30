package main

import (
	"encoding/json"
	"slices"
)

// show_board's parts and short form (API 1.114, contracts/README.md "Magic: the Assistant"). The same code is in
// studio_service/api/studio/assistant_board_read.go (services share no code): keep the two alike.

// boardReadMax is the most characters of JSON a whole show_board answer has before it comes short; the Assistant
// keeps a result up to 32000, so the short form and its wrapper fit with room.
const boardReadMax = 24000

const (
	boardShort = "The board is too big to read whole here: blocks are listed without their requests, takes or " +
		"notes. Before you edit a block's request, read that block whole with show_board blocks [its id] (or a lane's " +
		"with lane); the plan's blocks are in plan_board."
	boardShorter = "The board is too big to read whole here: only its lanes and their block ids fit. Read the blocks " +
		"you need whole with show_board blocks or lane; the plan's blocks are in plan_board."
)

// jsonRows are a decoded JSON array of objects (anything else is left out).
func jsonRows(v any) []map[string]any {
	out := []map[string]any{}
	list, _ := v.([]any)
	for _, x := range list {
		if m, ok := x.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

// jsonOnly is m with just keys (absent ones left out).
func jsonOnly(m map[string]any, keys ...string) map[string]any {
	out := map[string]any{}
	for _, k := range keys {
		if v, ok := m[k]; ok {
			out[k] = v
		}
	}
	return out
}

// pickBoard is the agent view's blocks (and morph transitions) with an id in ids or on lane, whole; missing names an
// id or lane not on the board ("" when every one is).
func pickBoard(view map[string]any, ids []string, lane *string) (out map[string]any, missing string) {
	if lane != nil && !slices.ContainsFunc(jsonRows(view["lanes"]), func(l map[string]any) bool { return l["id"] == *lane }) {
		return nil, "lane " + *lane
	}
	found := map[string]bool{}
	out = jsonOnly(view, "id", "name", "revision")
	for _, key := range []string{"blocks", "transitions"} {
		got := []map[string]any{}
		for _, x := range jsonRows(view[key]) {
			id, _ := x["id"].(string)
			if slices.Contains(ids, id) || (key == "blocks" && lane != nil && x["lane"] == *lane) {
				got, found[id] = append(got, x), true
			}
		}
		out[key] = got
	}
	for _, id := range ids {
		if !found[id] {
			return nil, "block " + id
		}
	}
	return out, ""
}

// shortBoard is {board, plan} as it is, or past boardReadMax the board's summary with `short`, and past that too only
// its lanes with their block ids: every block id always fits.
// ponytail: "always" holds for studio's own ids (b<n>) up to the 2000-block cap; 2000 ids of 40 characters would
// not fit, then the ids page by lane (show_board lane) is the upgrade.
func shortBoard(view, plan map[string]any) map[string]any {
	full := map[string]any{"board": view, "plan": plan}
	if jsonSize(full) <= boardReadMax {
		return full
	}
	ids := map[any][]any{}
	blocks := []map[string]any{}
	for _, b := range jsonRows(view["blocks"]) {
		ids[b["lane"]] = append(ids[b["lane"]], b["id"])
		blocks = append(blocks, jsonOnly(b, "id", "lane", "kind", "name", "at_s", "end_s", "status", "off", "mute", "has_audio"))
	}
	lanes := []map[string]any{}
	for _, l := range jsonRows(view["lanes"]) {
		lane := jsonOnly(l, "id", "name", "role", "hidden", "off")
		lane["block_ids"] = append([]any{}, ids[l["id"]]...)
		lanes = append(lanes, lane)
	}
	board := jsonOnly(view, "id", "name", "revision", "target", "frames", "duration_s", "notes", "look_book") // API 1.127: the Look is small
	board["lanes"], board["blocks"] = lanes, blocks
	for key, keep := range map[string][]string{"transitions": {"id", "kind", "at_s"}, "assets": {"id", "kind", "name"}} {
		got := []map[string]any{}
		for _, x := range jsonRows(view[key]) {
			got = append(got, jsonOnly(x, keep...))
		}
		board[key] = got
	}
	out := map[string]any{"board": board, "plan": jsonOnly(plan, "seconds", "ask", "ask_text", "limit_minutes"), "short": boardShort}
	if jsonSize(out) > boardReadMax {
		for _, k := range []string{"blocks", "transitions", "assets", "notes"} {
			delete(board, k)
		}
		out["short"] = boardShorter
	}
	return out
}

// jsonSize is v's length as compact JSON.
func jsonSize(v any) int {
	b, _ := json.Marshal(v)
	return len(b)
}
