// The Mixer's store (API 1.148, plan 64 phase 2, contracts/README.md "Mixer"): create (empty, from takes, from a
// document), the take rules, edits with a dry run and the stale 409, revisions, undo, redo and restore, rename,
// delete, another user's mix, and the Assistant's tools (a card tool's preview before the Yes).
package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

func TestMixer(t *testing.T) {
	e := setup(t)
	song, rain, picture := e.audioTake(userA, 192), e.audioTake(userA, 30), e.image(userA)
	foreign := e.audioTake(userB, 10)
	const root = "/v1/studio/mixer/mixes"

	empty := e.call(userA, "POST", root, nil, 201)
	if empty["name"] != "Untitled mix" || empty["revision"].(float64) != 1 || len(empty["doc"].(map[string]any)["tracks"].([]any)) != 0 ||
		empty["doc"].(map[string]any)["master"].(map[string]any)["lufs"].(float64) != -14 {
		t.Fatal(empty)
	}
	mix := e.call(userA, "POST", root, map[string]any{"name": "Hill theme mix", "takes": []string{song, rain}}, 201)
	id, base := mix["id"].(string), root+"/"+mix["id"].(string)
	tracks := mix["doc"].(map[string]any)["tracks"].([]any)
	if len(tracks) != 2 || tracks[0].(map[string]any)["name"] != "tone" || mix["duration_s"].(float64) != 192 ||
		mix["takes"].(map[string]any)[song].(map[string]any)["duration_s"].(float64) != 192 {
		t.Fatal(mix)
	}
	e.call(userA, "POST", root, map[string]any{"takes": []string{picture}}, 422)
	e.call(userA, "POST", root, map[string]any{"takes": []string{foreign}}, 422)
	e.call(userA, "POST", root, map[string]any{"takes": []string{song}, "doc": map[string]any{}}, 422)
	e.call(userA, "POST", root, map[string]any{"name": ""}, 422)
	bad := map[string]any{"reverb_kind": "hall", "sections": []any{}, "master": map[string]any{"gain_db": 0, "lufs": nil},
		"tracks": []any{map[string]any{"id": "t1", "name": "A", "gain_db": 0, "pan": 0, "mute": false, "solo": false,
			"clips": []any{map[string]any{"id": "c1", "take_id": rain, "at": 0, "in": 0, "out": 40}}}}}
	if got := e.call(userA, "POST", root, map[string]any{"doc": bad}, 422)["detail"]; got != "c1 runs past its take's end." {
		t.Fatal(got)
	}

	// edits: a dry run stores nothing; the stale 409; a refused op names its index
	edits := func(rev int, dry bool, ops ...string) map[string]any {
		var list []any
		for _, o := range ops {
			var v any
			_ = json.Unmarshal([]byte(o), &v)
			list = append(list, v)
		}
		return map[string]any{"base_revision": rev, "ops": list, "dry_run": dry}
	}
	body := edits(1, true, `{"op":"track","id":"t2","set":{"gain_db":-12}}`)
	dry := e.call(userA, "POST", base+"/edits", body, 200)
	if dry["revision"].(float64) != 1 || dry["summary"] != "tone volume 0.0 → −12.0 dB" ||
		e.call(userA, "GET", base, nil, 200)["revision"].(float64) != 1 {
		t.Fatal(dry)
	}
	body = edits(1, false, `{"op":"track","id":"t2","set":{"gain_db":-12,"name":"Rain"}}`,
		`{"op":"automation","track":"t2","lane":"volume","points":[{"t":2,"v":-21},{"t":10,"v":-12}]}`,
		`{"op":"send","from":"t1","bus":"b1","set":{"send_db":-18}}`,
		`{"op":"section_add","section":{"name":"Chorus","at":48}}`)
	done := e.callVia(userA, "web", "POST", base+"/edits", body, 200)
	if done["revision"].(float64) != 2 || len(done["diff"].(map[string]any)["sections"].(map[string]any)["added"].([]any)) != 1 {
		t.Fatal(done)
	}
	e.call(userA, "POST", base+"/edits", body, 409)
	body = edits(2, false, `{"op":"track","id":"t1","set":{"pan":10}}`, `{"op":"track_delete","id":"nope"}`)
	if r := e.call(userA, "POST", base+"/edits", body, 422); r["op_index"].(float64) != 1 || r["detail"] != "That track is gone." {
		t.Fatal(r)
	}
	body = edits(2, false, `{"op":"clip_add","track":"t1","clip":{"take_id":"`+picture+`","at":200,"out":1}}`)
	if r := e.call(userA, "POST", base+"/edits", body, 422); !strings.HasSuffix(r["detail"].(string), " is not audio.") {
		t.Fatal(r)
	}
	body = edits(2, false, `{"op":"clip_trim","id":"c2","out":31}`)
	if r := e.call(userA, "POST", base+"/edits", body, 422); r["detail"] != "c2 runs past its take's end." {
		t.Fatal(r)
	}
	e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 2, "ops": []any{map[string]any{"op": "track", "x": 1}}}, 422)

	// history: undo, redo, restore
	revs := e.call(userA, "GET", base+"/revisions", nil, 200)["revisions"].([]any)
	if len(revs) != 2 || revs[0].(map[string]any)["ops_summary"] != "track, automation, send, section_add" ||
		revs[0].(map[string]any)["via"] != "web" || revs[1].(map[string]any)["ops_summary"] != "create" {
		t.Fatal(revs)
	}
	got := e.call(userA, "POST", base+"/undo", map[string]any{"revision": 2}, 200)
	if got["revision"].(float64) != 3 || !got["can_redo"].(bool) || len(got["doc"].(map[string]any)["sections"].([]any)) != 0 {
		t.Fatal(got)
	}
	got = e.call(userA, "POST", base+"/redo", map[string]any{"revision": 3}, 200)
	if len(got["doc"].(map[string]any)["sections"].([]any)) != 1 || got["can_redo"].(bool) {
		t.Fatal(got)
	}
	e.call(userA, "POST", base+"/redo", map[string]any{"revision": 4}, 409)
	got = e.call(userA, "POST", base+"/restore", map[string]any{"revision": 4, "to": 1}, 200)
	if got["revision"].(float64) != 5 || len(got["doc"].(map[string]any)["sections"].([]any)) != 0 {
		t.Fatal(got)
	}
	e.call(userA, "POST", base+"/restore", map[string]any{"revision": 5, "to": 99}, 422)

	// list, rename, another user's, delete
	list := e.call(userA, "GET", root+"?q=hill", nil, 200)["mixes"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["tracks"].(float64) != 2 || list[0].(map[string]any)["clips"].(float64) != 2 {
		t.Fatal(list)
	}
	if e.call(userA, "PATCH", base, map[string]any{"name": " Hills "}, 200)["name"] != "Hills" {
		t.Fatal("rename")
	}
	for _, m := range []string{"GET", "DELETE"} {
		e.call(userB, m, base, nil, 404)
	}
	e.call(userA, "GET", root+"/not-a-uuid", nil, 404)

	// the Assistant: reads, a dry run, edit_mix's card preview then the Yes (via assistant, its summary kept)
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	n := 0
	ask := func(tool string, confirmed bool, call string, args map[string]any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		if call == "" {
			n++
			call = fmt.Sprint(n)
		}
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: tool, Args: raw, Confirmed: confirmed})
	}
	asMap := func(v any) map[string]any {
		raw, _ := json.Marshal(v)
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return out
	}
	if r := ask("list_mixes", false, "", map[string]any{}); r.Code != "" || len(asMap(r.Result)["mixes"].([]any)) != 2 {
		t.Fatal(r)
	}
	if r := ask("show_mix", false, "", map[string]any{"mix_id": id}); r.Code != "" ||
		asMap(r.Result)["mix"].(map[string]any)["revision"].(float64) != 5 {
		t.Fatal(r)
	}
	ops := []any{map[string]any{"op": "track", "id": "t1", "set": map[string]any{"gain_db": -4.5}}}
	if r := ask("try_mix_edit", false, "", map[string]any{"mix_id": id, "base_revision": 5, "ops": ops}); r.Code != "" ||
		asMap(r.Result)["summary"] != "tone volume 0.0 → −4.5 dB" {
		t.Fatal(r)
	}
	args := map[string]any{"mix_id": id, "base_revision": 5, "ops": ops}
	if r := ask("edit_mix", false, "91", args); r.Preview == nil || r.Result != nil {
		t.Fatal(r)
	}
	if e.call(userA, "GET", base, nil, 200)["revision"].(float64) != 5 {
		t.Fatal("the preview stored")
	}
	r := ask("edit_mix", true, "91", args)
	if r.Code != "" || asMap(r.Result)["revision"].(float64) != 6 {
		t.Fatal(r)
	}
	revs = e.call(userA, "GET", base+"/revisions?limit=1", nil, 200)["revisions"].([]any)
	if v := revs[0].(map[string]any); v["via"] != "assistant" || v["ops_summary"] != "tone volume 0.0 → −4.5 dB" {
		t.Fatal(v)
	}
	if r := ask("restore_mix", false, "92", map[string]any{"mix_id": id, "revision": 6, "to": 5}); r.Preview == nil {
		t.Fatal(r)
	}
	if r := ask("restore_mix", true, "92", map[string]any{"mix_id": id, "revision": 6, "to": 5}); r.Code != "" ||
		asMap(r.Result)["revision"].(float64) != 7 {
		t.Fatal(r)
	}
	created := ask("create_mix", false, "", map[string]any{"name": "Stems", "takes": []string{rain}})
	other := asMap(created.Result)["mix_id"].(string)
	// alpha.13 row 7: rename_mix, no card
	if r := ask("rename_mix", false, "", map[string]any{"mix_id": other, "name": "Stems"}); r.Code != "" ||
		asMap(r.Result)["name"] != "Stems" || asMap(r.Result)["mix_id"] != other {
		t.Fatal(r)
	}
	if p := ask("delete_mix", false, "93", map[string]any{"mix_id": other}); p.Preview == nil ||
		asMap(p.Preview)["name"] != "Stems" {
		t.Fatal(p)
	}
	if r := ask("delete_mix", true, "93", map[string]any{"mix_id": other}); r.Code != "" || asMap(r.Result)["deleted"] != other {
		t.Fatal(r)
	}
	e.call(userA, "GET", root+"/"+other, nil, 404)
	if r := ask("show_mix", false, "", map[string]any{"mix_id": other}); r.Code != "not_found" {
		t.Fatal(r)
	}
	e.call(userA, "DELETE", base, nil, 204)
	if l := e.call(userA, "GET", root, nil, 200)["mixes"].([]any); len(l) != 1 || !strings.Contains(fmt.Sprint(l), "Untitled mix") {
		t.Fatal(l)
	}
}

// A mix with no name given names itself from its first take, once: on create with takes, or on the first edit that
// adds one while it is still "Untitled mix"; a name the user gave stays (alpha.13, owner 2026-12-08).
func TestMixerAutoName(t *testing.T) {
	e := setup(t)
	song := e.audioTake(userA, 10)
	e.exec(`UPDATE takes SET title = 'Hill theme' WHERE id = $1`, song)
	const root = "/v1/studio/mixer/mixes"
	if got := e.call(userA, "POST", root, map[string]any{"takes": []string{song}}, 201)["name"]; got != "Hill theme" {
		t.Fatal(got)
	}
	if got := e.call(userA, "POST", root, map[string]any{"name": "Mine", "takes": []string{song}}, 201)["name"]; got != "Mine" {
		t.Fatal(got)
	}
	add := func(rev float64) map[string]any {
		var ops []any
		_ = json.Unmarshal([]byte(`[{"op":"track_add","track":{"id":"t1","name":"A"}},
			{"op":"clip_add","track":"t1","clip":{"take_id":"`+song+`","at":0,"out":5}}]`), &ops)
		return map[string]any{"base_revision": rev, "ops": ops}
	}
	base := root + "/" + e.call(userA, "POST", root, nil, 201)["id"].(string)
	if got := e.call(userA, "POST", base+"/edits", add(1), 200)["mix"].(map[string]any)["name"]; got != "Hill theme" {
		t.Fatal(got)
	}
	base = root + "/" + e.call(userA, "POST", root, nil, 201)["id"].(string)
	e.call(userA, "PATCH", base, map[string]any{"name": "Kept"}, 200)
	if got := e.call(userA, "POST", base+"/edits", add(1), 200)["mix"].(map[string]any)["name"]; got != "Kept" {
		t.Fatal(got)
	}
	// a stem's mix is named by its song: "<song> · mix"
	stem := e.audioTake(userA, 10)
	e.exec(`UPDATE takes SET audio = audio || jsonb_build_object('stem', 'vocals', 'stem_of', $2::text) WHERE id = $1`,
		stem, song)
	if got := e.call(userA, "POST", root, map[string]any{"takes": []string{stem}}, 201)["name"]; got != "Hill theme · mix" {
		t.Fatal(got)
	}
}
