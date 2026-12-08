package tests

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// alpha.13 rows 11-21: Create over the Assistant — the library, names, deletes with their card, an append, a plain
// run with the generate card, a workflow variant and a voice designed without a board; another user's ids are 404.
func TestAssistantCreateTools(t *testing.T) {
	e := setup(t)
	e.voices()
	e.qwen()
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	thread := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	ask := func(call, tool string, confirmed bool, args any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: tool, Args: raw, Confirmed: confirmed})
	}
	result := func(reply message.ToolsReply) map[string]any {
		t.Helper()
		if reply.Code != "" || reply.Preview != nil {
			t.Fatal(reply)
		}
		raw, _ := json.Marshal(reply.Result)
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return out
	}
	preview := func(reply message.ToolsReply) map[string]any {
		t.Helper()
		p, _ := reply.Preview.(map[string]any)
		if reply.Code != "" || p == nil || p["title"] == nil {
			t.Fatal(reply)
		}
		return p
	}
	notFound := func(reply message.ToolsReply) {
		t.Helper()
		if reply.Code != "not_found" {
			t.Fatal(reply)
		}
	}
	take, other := e.image(userA), e.image(userB)
	session := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	otherSession := e.call(userB, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)

	// row 19: edit_take renames and stars (no card); rename_session
	if got := result(ask("1", "edit_take", false, map[string]any{"take_id": take, "title": "Hero", "starred": true})); got["title"] != "Hero" ||
		got["starred"] != true {
		t.Fatal(got)
	}
	if r := ask("2", "edit_take", false, map[string]any{"take_id": take}); r.Code != "invalid" {
		t.Fatal(r)
	}
	notFound(ask("3", "edit_take", false, map[string]any{"take_id": other, "starred": true}))
	if got := result(ask("4", "rename_session", false, map[string]any{"session_id": session, "title": "Moodboard"})); got["title"] != "Moodboard" {
		t.Fatal(got)
	}
	notFound(ask("5", "rename_session", false, map[string]any{"session_id": otherSession, "title": "Mine"}))

	// row 12: an element at once; row 13: rename it, give it a voice, then delete it after the card's Yes
	el := result(ask("10", "add_to_library", false, map[string]any{"kind": "element", "group": "character", "name": "Mara",
		"handle": "mara", "notes": "red coat", "take_ids": []string{take}}))
	if el["handle"] != "mara" || el["text"] != "red coat" {
		t.Fatal(el)
	}
	if r := ask("11", "add_to_library", false, map[string]any{"kind": "element", "group": "character", "name": "X",
		"handle": "x", "take_ids": []string{other}}); r.Code == "" {
		t.Fatal(r) // another user's take
	}
	item := el["id"].(string)
	if got := result(ask("12", "edit_library_item", false, map[string]any{"item_id": item, "name": "Mara B",
		"voice_id": "echo/ada"})); got["name"] != "Mara B" || got["voice_id"] != "echo/ada" || got["handle"] != "mara" {
		t.Fatal(got)
	}
	if got := result(ask("13", "edit_library_item", false, map[string]any{"item_id": item, "voice_id": nil})); got["voice_id"] != nil {
		t.Fatal(got)
	}
	if p := preview(ask("14", "edit_library_item", false, map[string]any{"item_id": item, "delete": true})); p["title"] != "Delete this element?" {
		t.Fatal(p)
	}
	if got := result(ask("14", "edit_library_item", true, map[string]any{"item_id": item, "delete": true})); got["deleted"] != item {
		t.Fatal(got)
	}
	e.call(userA, "GET", "/v1/studio/library/"+item, nil, 404)
	theirs := e.call(userB, "POST", "/v1/studio/library", map[string]any{"kind": "voice", "group": "designed", "name": "B",
		"voice": map[string]any{"design": "low"}}, 201)["id"].(string)
	notFound(ask("15", "edit_library_item", false, map[string]any{"item_id": theirs, "name": "Mine"}))
	notFound(ask("16", "edit_library_item", false, map[string]any{"item_id": theirs, "delete": true}))
	// a cloned voice asks first (the Yes is the voice-rights OK)
	audio := e.audioTake(userA, 5)
	clone := map[string]any{"kind": "voice", "name": "Nia", "clip": map[string]any{"take_id": audio}}
	if p := preview(ask("17", "add_to_library", false, clone)); p["title"] != "Clone this voice?" {
		t.Fatal(p)
	}
	if got := result(ask("17", "add_to_library", true, clone)); got["kind"] != "voice" || got["group"] != "cloned" {
		t.Fatal(got)
	}

	// row 20: delete_session asks the delete card; another user's is 404
	gone := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	preview(ask("20", "delete_session", false, map[string]any{"session_id": gone}))
	if got := result(ask("20", "delete_session", true, map[string]any{"session_id": gone})); got["deleted"] != gone {
		t.Fatal(got)
	}
	notFound(ask("21", "delete_session", false, map[string]any{"session_id": otherSession}))
	// add_to_timeline: a new sequence, then an append (no card)
	tl := result(ask("22", "add_to_timeline", false, map[string]any{"take_ids": []string{take}, "name": "Cut"}))
	if tl["id"] == nil {
		t.Fatal(tl)
	}
	if got := result(ask("23", "add_to_timeline", false, map[string]any{"timeline_id": tl["id"], "take_ids": []string{take}})); got["id"] != tl["id"] {
		t.Fatal(got)
	}

	// rows 17, 20: run_workflow's generate card, then two runs in the session
	run := map[string]any{"workflow_id": "echo", "count": 2, "session_id": session, "inputs": map[string]any{"echo.steps": 2}}
	if p := preview(ask("30", "run_workflow", false, run)); p["title"] != "Generate?" {
		t.Fatal(p)
	}
	runs := result(ask("30", "run_workflow", true, run))["runs"].([]any)
	if len(runs) != 2 || runs[0].(map[string]any)["session_id"] != session {
		t.Fatal(runs)
	}
	preview(ask("31", "run_workflow", false, map[string]any{"workflow_id": "echo", "session_id": otherSession}))
	notFound(ask("31", "run_workflow", true, map[string]any{"workflow_id": "echo", "session_id": otherSession}))
	if r := ask("32", "run_workflow", false, map[string]any{"workflow_id": "echo", "preset": "nope"}); r.Code != "invalid" {
		t.Fatal(r)
	}
	notFound(ask("33", "run_workflow", false, map[string]any{"again": other}))
	// delete_run of another user's run is 404
	theirRun := e.call(userB, "POST", "/v1/studio/sessions/"+otherSession+"/runs", map[string]any{"workflow_id": "echo"}, 202)["id"].(string)
	notFound(ask("34", "delete_run", false, map[string]any{"run_id": theirRun}))

	// row 21: save_workflow copies, renames, then deletes after the card
	wf := result(ask("40", "save_workflow", false, map[string]any{"from": "echo", "title": "Echo mine"}))
	if wf["title"] != "Echo mine" || wf["source"] != "mine" {
		t.Fatal(wf)
	}
	id := wf["id"].(string)
	if got := result(ask("41", "save_workflow", false, map[string]any{"workflow_id": id, "title": "Echo 2"})); got["title"] != "Echo 2" {
		t.Fatal(got)
	}
	if got := result(ask("42", "save_workflow", false, map[string]any{"workflow_id": id, "graph": map[string]any{"nodes": wf["nodes"]}})); got["version"].(float64) < 3 {
		t.Fatal(got)
	}
	preview(ask("43", "save_workflow", false, map[string]any{"workflow_id": id, "delete": true}))
	if got := result(ask("43", "save_workflow", true, map[string]any{"workflow_id": id, "delete": true})); got["deleted"] != id {
		t.Fatal(got)
	}
	if r := ask("44", "save_workflow", false, map[string]any{"title": "x"}); r.Code != "invalid" {
		t.Fatal(r)
	}

	// row 11: design_voice without a board: a library voice and its run in a new session; name required
	got := result(ask("50", "design_voice", true, map[string]any{"name": "Narrator", "design": "low and warm", "line": "Hello there."}))
	if got["voice_id"] == nil || got["session_id"] == nil || len(got["started"].([]any)) != 1 || got["revision"] != nil {
		t.Fatal(got)
	}
	for n, args := range []map[string]any{{"design": "x", "line": "y"}, {"name": "N", "revision": 2, "design": "x", "line": "y"}} {
		if r := ask(string(rune('a'+n)), "design_voice", true, args); r.Code != "invalid" {
			t.Fatal(args, r)
		}
	}
	notFound(ask("51", "design_voice", true, map[string]any{"name": "N", "design": "x", "line": "y", "session_id": otherSession}))
	// the route for helm mcp: the same, then save_voice without a board needs consent
	made := e.call(userA, "POST", "/v1/studio/voices/design", map[string]any{"name": "Guide", "design": "bright", "line": "Hi there, friend."}, 202)
	if made["voice_id"] == nil || made["session_id"] == nil {
		t.Fatal(made)
	}
	e.call(userA, "POST", "/v1/studio/voices/design", map[string]any{"name": "", "design": "bright", "line": "Hi"}, 422)
	if got := e.call(userA, "POST", "/v1/studio/voices/save", map[string]any{"take_id": take, "consent": false}, 422); got["detail"] != "consent: say you have the right to use this voice (consent: true)" {
		t.Fatal(got)
	}
	e.call(userA, "POST", "/v1/studio/voices/save", map[string]any{"take_id": other, "consent": true}, 404)
}
