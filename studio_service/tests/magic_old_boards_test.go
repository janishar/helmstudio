// Migration 00078 (plan 51 "Old boards", API 1.127): every Magic board made before it goes: its revisions, snapshots,
// runs index, sends and document; the row stays deleted and emptied, so its session stays hidden and its takes stay in
// the Gallery (From: Magic, no Place). The sequence it sent stays.
package tests

import (
	"database/sql"
	"os"
	"testing"

	"github.com/helmstudio/helmgo/utility"
	"github.com/pressly/goose/v3"
)

func TestMagicOldBoardsDeleted(t *testing.T) {
	e := setup(t)
	shot := e.clipTake(userA, 4, true, map[string]any{"workflow_id": "echo-video"})
	session := utility.NewID()
	e.exec(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'Tide')`, session, userA)
	e.exec(`UPDATE takes SET session_id = $1, title = 'Tide · Shot 1' WHERE id = $2`, session, shot)
	doc := map[string]any{"target": map[string]any{"width": 256, "height": 128, "fps": 24, "sample_rate": 48000},
		"lanes": []any{map[string]any{"id": "shots", "name": "Shots", "role": "shots"}},
		"blocks": []any{map[string]any{"id": "a", "lane": "shots", "at": 0, "length": 48, "kind": "video", "name": "Shot 1",
			"request": map[string]any{"kind": "video"}, "takes": []any{shot}, "effects": []any{}}},
		"links": []any{}, "transitions": []any{}, "assets": []any{}, "notes": []any{}}
	board := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Tide", "doc": doc}, 201)
	id := board["id"].(string)
	base := "/v1/studio/magic/boards/" + id
	e.exec(`UPDATE magic_boards SET session_id = $1 WHERE id = $2`, session, id)
	e.exec(`INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash) VALUES ($1, $2, $3, 'a', 'h')`,
		utility.NewID(), userA, id)
	e.call(userA, "POST", base+"/snapshots", nil, 201)
	sent := e.call(userA, "POST", base+"/send", map[string]any{"revision": board["revision"]}, 201)["send"].(map[string]any)

	sqldb, err := sql.Open("pgx", os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer sqldb.Close()
	if err = goose.DownTo(sqldb, ".", 77); err != nil {
		t.Fatal(err)
	}
	if err = goose.Up(sqldb, "."); err != nil {
		t.Fatal(err)
	}

	e.call(userA, "GET", base, nil, 404)
	if list := e.call(userA, "GET", "/v1/studio/magic/boards", nil, 200)["boards"].([]any); len(list) != 0 {
		t.Fatal(list)
	}
	for _, table := range []string{"magic_board_revisions", "magic_snapshots", "magic_runs", "magic_sends"} {
		if n := e.count(`SELECT count(*) FROM `+table+` WHERE board_id = $1`, id); n != 0 {
			t.Fatal(table, n)
		}
	}
	if n := e.count(`SELECT count(*) FROM magic_boards WHERE id = $1 AND deleted_at IS NOT NULL AND doc = '{}'
		AND session_id = $2`, id, session); n != 1 {
		t.Fatal("the board is not a deleted, emptied record")
	}
	// its take stays: From: Magic, its name, no Place; its session stays hidden; the sequence it sent stays
	if tk := e.call(userA, "GET", "/v1/studio/takes/"+shot, nil, 200); tk["title"] != "Tide · Shot 1" || tk["place"] != nil {
		t.Fatal(tk)
	}
	if got := e.call(userA, "GET", "/v1/studio/takes?source=magic", nil, 200)["takes"].([]any); len(got) != 1 ||
		got[0].(map[string]any)["id"] != shot {
		t.Fatal(got)
	}
	for _, s := range e.call(userA, "GET", "/v1/studio/sessions", nil, 200)["sessions"].([]any) {
		if s.(map[string]any)["id"] == session {
			t.Fatal("the board's session is listed")
		}
	}
	e.call(userA, "GET", "/v1/studio/timelines/"+sent["timeline_id"].(string), nil, 200)
}
