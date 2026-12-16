package tests

import (
	"fmt"
	"testing"
)

// TestDeleteUnusedFills (alpha.18 row 7): Delete unused keeps only the version each clip plays (the newest ready of
// its key): older versions of a played key go; a version another sequence plays, or holds as its own take, stays;
// the original stays.
func TestDeleteUnusedFills(t *testing.T) {
	e := setup(t)
	orig := e.clipTake(userA, 2, true, nil)
	fill := func(frames, age int) string {
		id := e.clipTake(userA, 1, true, map[string]any{"workflow_id": "echo-fill", "inputs": map[string]any{
			"fill.source": map[string]any{"take_id": orig, "in": 0, "out": 2}, "fill.frames": frames, "fill.fps": 24,
			"fill.model": "rife"}})
		e.exec(`UPDATE takes SET created_at = now() - make_interval(mins => $2) WHERE id = $1`, id, age)
		return id
	}
	other := fill(144, 10)                                  // the other sequence's key (6 s)
	old1, old2, v3 := fill(96, 9), fill(96, 8), fill(96, 7) // three runs of one key (4 s): v3 plays
	slow := func(hold int) (string, string) {
		tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{orig}}, 201)
		id, clip := tl["id"].(string), v1(tl)[0].(map[string]any)["id"].(string)
		e.call(userA, "POST", "/v1/studio/timelines/"+id+"/edits", map[string]any{"base_revision": 1, "ops": []any{
			map[string]any{"op": "set", "clip": clip, "speed": "fill", "hold": hold, "frames": "rife"}}}, 200)
		return id, clip
	}
	id, clip := slow(4)
	slow(6)
	got := e.call(userA, "GET", "/v1/studio/timelines/"+id, nil, 200)["fills"].(map[string]any)[clip].([]any)
	used := map[string]bool{}
	for _, f := range got {
		m := f.(map[string]any)
		used[m["take_id"].(string)] = m["used"].(bool)
		if m["current"] == true && m["take_id"] != v3 {
			t.Fatal("plays", m)
		}
	}
	if len(got) != 4 || !used[v3] || !used[other] || used[old2] || used[old1] {
		t.Fatal(got)
	}
	e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{old1}}, 201) // holds old1 itself
	gone := e.call(userA, "DELETE", "/v1/studio/takes/"+orig+"/fills?unused=true", nil, 200)
	if gone["deleted"] != float64(1) || gone["bytes"] != float64(400000) {
		t.Fatal(gone)
	}
	for take, want := range map[string]int{orig: 200, v3: 200, other: 200, old1: 200, old2: 404} {
		e.call(userA, "GET", fmt.Sprintf("/v1/studio/takes/%s", take), nil, want)
	}
}
