// Voices as references (API 1.120, contracts/README.md "Magic: voices as references"): a shot on MiniMax H3
// References takes an asset's voice clip ({asset, part: voice}) and one line of a dialogue ({block, part: turn,
// turn}, 0-based) as audio references, in refs' order, into generate.audios; a voice with no clip, an asset with no
// voice and a line with no take are refused in words the caller can act on, in the plan and the run.
package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestMagicVoiceRefs(t *testing.T) {
	e := setup(t)
	e.voices()
	e.native()
	clipTake := e.audioTake(userA, 5)
	withClip := e.call(userA, "POST", library, map[string]any{"kind": "voice", "group": "designed", "name": "Tom's voice",
		"voice": map[string]any{"design": "old shepherd, warm", "clip": map[string]any{"take_id": clipTake, "in": 0.5, "out": 4},
			"consent": true}}, 201)["id"].(string)
	noClip := e.call(userA, "POST", library, map[string]any{"kind": "voice", "group": "designed", "name": "Pip's voice",
		"voice": map[string]any{"design": "small lamb"}}, 201)["id"].(string)
	asset := func(id, name string, voice any) map[string]any {
		return map[string]any{"id": id, "kind": "character", "name": name, "handle": id, "sheet": []string{e.image(userA)},
			"voice_id": voice}
	}
	block := func(id, lane string, kind, name string, request map[string]any) map[string]any {
		request["kind"] = kind
		return map[string]any{"id": id, "lane": lane, "at": 0, "length": 72, "kind": kind, "name": name,
			"request": request, "takes": []string{}, "effects": []any{}}
	}
	line2 := block("v2", "voice", "voice", "Hello · line", map[string]any{"line": "Hello.", "voice": "ada"})
	line2["at"], line2["takes"] = 96, []string{clipTake}
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes": []any{map[string]any{"id": "shots", "name": "Shots", "role": "shots"},
			map[string]any{"id": "voice", "name": "Voice", "role": "voice"}},
		"assets": []any{asset("tom", "Tom", withClip), asset("pip", "Pip", noClip), asset("ned", "Ned", nil),
			asset("ada", "Ada", "echo/ada")},
		"blocks": []any{
			block("s1", "shots", "video", "1 Meadow", map[string]any{"prompt": "Tom calls", "model": "echo-video"}),
			block("v1", "voice", "voice", "Good morning · dialogue", map[string]any{"turns": []any{
				map[string]any{"speaker": "ada", "text": "Good morning!"}, map[string]any{"speaker": "ada", "text": "Baa!"}}}),
			line2,
		},
		"links": []any{}, "transitions": []any{}, "notes": []string{},
	}
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Lamb", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + board["id"].(string)
	revision := func() float64 { return e.call(userA, "GET", base, nil, 200)["revision"].(float64) }

	// the dialogue's two lines run, one take each
	r := e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"v1"}}, 202)
	session := r["board"].(map[string]any)["session_id"].(string)
	for _, s := range r["started"].([]any) {
		run := s.(map[string]any)["run_id"].(string)
		e.relay() // one run at a time on the fake host
		e.emit(userA, session, run, "status", 1, map[string]any{"status": "running", "host": "fake"})
		key, wav := "u/"+userA+"/runs/"+run+"/1/0.wav", []byte("RIFF\x24\x00\x00\x00WAVEfmt ")
		if err := e.store.Put(context.Background(), key, bytes.NewReader(wav), int64(len(wav)), "audio/wav"); err != nil {
			t.Fatal(err)
		}
		e.emit(userA, session, run, "output", 2, map[string]any{"index": 0, "key": key,
			"kind": "audio", "bytes": len(wav), "audio": map[string]any{"duration_s": 1.5, "sample_rate": 24000}})
		e.emit(userA, session, run, "status", 3, map[string]any{"status": "succeeded"})
	}
	now := e.call(userA, "GET", base, nil, 200)
	turns := now["status"].(map[string]any)["v1"].(map[string]any)["turns"].([]any)
	second := turns[1].(map[string]any)["take"].(string)
	if len(turns) != 2 || second == turns[0].(map[string]any)["take"] {
		t.Fatal(turns)
	}

	refs := func(picks ...map[string]any) {
		t.Helper()
		list := []any{}
		for _, p := range picks {
			list = append(list, p)
		}
		e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": revision(), "ops": []any{
			map[string]any{"op": "block", "id": "s1", "set": map[string]any{"request": map[string]any{"kind": "video",
				"model": "minimax-h3-references", "prompt": "@tom calls in the voice of <Audio 1>, Pip answers in <Audio 2>",
				"refs": list}}}}}, 200)
	}
	picture, voice := map[string]any{"asset": "tom"}, map[string]any{"asset": "tom", "part": "voice"}
	line := func(n int) map[string]any { return map[string]any{"block": "v1", "part": "turn", "turn": n} }
	refused := func(want string) {
		t.Helper()
		plan := e.call(userA, "POST", base+"/plan", map[string]any{"blocks": []string{"s1"}}, 200)
		if b := plan["blocks"].([]any)[0].(map[string]any); b["reason"] != want {
			t.Fatal(b)
		}
		got := e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"s1"}}, 422)
		if !strings.HasSuffix(got["detail"].(string), want) {
			t.Fatal(got, want)
		}
	}

	// the picks resolve: Tom's voice clip (its part), line 2's take; in refs' order
	refs(picture, voice, line(1))
	r = e.call(userA, "POST", base+"/run", map[string]any{"revision": revision(), "blocks": []string{"s1"}}, 202)
	run := e.call(userA, "GET", "/v1/studio/runs/"+r["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
	got, _ := json.Marshal(run["inputs"].(map[string]any)["generate.audios"])
	want := fmt.Sprintf(`[{"audio":{"in":0.5,"out":4,"take_id":"%s"}},{"audio":{"take_id":"%s"}}]`, clipTake, second)
	if string(got) != want {
		t.Fatalf("%s\n%s", got, want)
	}
	if rows := run["inputs"].(map[string]any)["generate.refs"].([]any); len(rows) != 1 {
		t.Fatal(rows)
	}
	e.exec(`UPDATE runs SET status = 'failed' WHERE id = $1`, run["id"])

	// refused with words the caller can act on
	refs(picture, map[string]any{"asset": "pip", "part": "voice"})
	refused("Pip's voice has no clip: pick one of Pip's lines instead, or save a take as Pip's voice")
	refs(picture, map[string]any{"asset": "ned", "part": "voice"})
	refused("Ned has no voice: design one first, or pick one of Ned's lines")
	refs(picture, line(2))
	refused("Good morning has no line 3")
	refs(picture, map[string]any{"block": "v2", "part": "turn", "turn": 0})
	refused("Hello is not a dialogue: pick its take")

	// the board's checks: part voice only with an asset, turn only with part turn
	for _, bad := range []map[string]any{{"block": "v1", "part": "voice"}, {"asset": "tom", "part": "turn", "turn": 0},
		{"block": "v1", "part": "take", "turn": 0}, {"block": "v1", "part": "turn", "turn": 0.5}} {
		got := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": revision(), "ops": []any{
			map[string]any{"op": "block", "id": "s1", "set": map[string]any{"request": map[string]any{"kind": "video",
				"refs": []any{bad}}}}}}, 422)
		if !strings.Contains(got["detail"].(string), "request.refs[0]") {
			t.Fatal(bad, got)
		}
	}
}
