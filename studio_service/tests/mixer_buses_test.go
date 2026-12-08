// Migration 00092 (API 1.158, plan 68): every mix stored before buses, its document and every revision, upgraded once
// (FX 1 "Reverb" with the old room, sends, 8-band EQs); a new mix starts with FX 1 Reverb (Room); create_mix still
// takes a document of the old shape; an edit with buses, a group and a loop refused.
package tests

import (
	"database/sql"
	"os"
	"testing"

	"github.com/pressly/goose/v3"
)

func TestMixBusesMigration(t *testing.T) {
	e := setup(t)
	const root = "/v1/studio/mixer/mixes"
	mix := e.call(userA, "POST", root, nil, 201)
	id, base := mix["id"].(string), root+"/"+mix["id"].(string)
	buses := mix["doc"].(map[string]any)["buses"].([]any)
	if len(buses) != 1 || buses[0].(map[string]any)["name"] != "Reverb" ||
		buses[0].(map[string]any)["effect"].(map[string]any)["room"] != "room" {
		t.Fatal(buses)
	}
	old, err := os.ReadFile("../api/mixer/testdata/old_mix.json")
	if err != nil {
		t.Fatal(err)
	}
	// as the store held it before 00092: the document and its revision in the old shape
	e.exec(`UPDATE mixes SET doc = $2 WHERE id = $1`, id, old)
	e.exec(`UPDATE mix_revisions SET doc = $2 WHERE mix_id = $1`, id, old)

	sqldb, err := sql.Open("pgx", os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer sqldb.Close()
	if err = goose.DownTo(sqldb, ".", 91); err != nil {
		t.Fatal(err)
	}
	if err = goose.Up(sqldb, "."); err != nil {
		t.Fatal(err)
	}
	if n := e.count(`SELECT count(*) FROM mixes WHERE doc ? 'buses' AND NOT doc ? 'reverb_kind'`); n != 1 {
		t.Fatal("mix not upgraded")
	}
	if n := e.count(`SELECT count(*) FROM mix_revisions WHERE doc ? 'buses' AND doc->'tracks'->0->'eq' ? 'bands'`); n != 1 {
		t.Fatal("revision not upgraded")
	}
	got := e.call(userA, "GET", base, nil, 200)["doc"].(map[string]any)
	b := got["buses"].([]any)[0].(map[string]any)
	t1 := got["tracks"].([]any)[0].(map[string]any)
	if b["effect"].(map[string]any)["room"] != "plate" || t1["sends"].(map[string]any)["b1"].(map[string]any)["send_db"].(float64) != -18 ||
		len(t1["eq"].(map[string]any)["bands"].([]any)) != 8 {
		t.Fatal(got)
	}

	// a bus edit: a chorus bus, a pre send, groups nested, a loop refused
	ops := []any{
		map[string]any{"op": "bus_add", "bus": map[string]any{"kind": "fx", "name": "Wide", "effect": map[string]any{"type": "chorus"}}},
		map[string]any{"op": "bus_add", "bus": map[string]any{"kind": "group", "name": "Drums"}},
		map[string]any{"op": "bus_add", "bus": map[string]any{"kind": "group", "name": "Band"}},
		map[string]any{"op": "route", "tracks": []any{"t2"}, "to": "b3"},
		map[string]any{"op": "route", "tracks": []any{"b3"}, "to": "b4"},
		map[string]any{"op": "send", "from": "t1", "bus": "b2", "set": map[string]any{"pre": true}},
	}
	r := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 1, "ops": ops}, 200)
	if added := r["diff"].(map[string]any)["buses"].(map[string]any)["added"].([]any); len(added) != 3 {
		t.Fatal(r)
	}
	loop := []any{map[string]any{"op": "route", "tracks": []any{"b4"}, "to": "b3"}}
	if r := e.call(userA, "POST", base+"/edits", map[string]any{"base_revision": 2, "ops": loop}, 422); r["detail"] != "That makes a loop: Drums feeds Band." {
		t.Fatal(r)
	}
	// the old revision restores in the new shape
	if got := e.call(userA, "POST", base+"/restore", map[string]any{"revision": 2, "to": 1}, 200); len(got["doc"].(map[string]any)["buses"].([]any)) != 1 {
		t.Fatal(got)
	}
	// create_mix with a document of the old shape: upgraded
	doc := e.call(userA, "POST", root, map[string]any{"doc": map[string]any{"reverb_kind": "hall", "sections": []any{}, "tracks": []any{},
		"master": map[string]any{"gain_db": 0, "lufs": nil}}}, 201)["doc"].(map[string]any)
	if fx := doc["buses"].([]any)[0].(map[string]any); fx["effect"].(map[string]any)["room"] != "hall" {
		t.Fatal(doc)
	}
}
