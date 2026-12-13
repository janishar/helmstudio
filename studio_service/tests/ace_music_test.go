package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/common"
)

// aceMusicHost publishes the ace-music pack (its canonical fixtures) on a live host mac, env mlx.
func (e *env) aceMusicHost() {
	e.t.Helper()
	for _, kind := range []string{"nodes", "workflows", "models"} {
		data, err := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "registry", "ace-music."+kind+".valid.json"))
		if err == nil {
			err = e.registry.SetRegistry("mac.mlx."+kind, data)
		}
		if err != nil {
			e.t.Fatal(err)
		}
	}
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "mac", "env": "mlx", "state": "idle", "run_id": nil,
		"updated_at": time.Now().UTC(), "published_by": "test"})
	if err := e.registry.SetHost("mac.mlx", value); err != nil {
		e.t.Fatal(err)
	}
}

// ACE Music songs (API 1.170, plan 81): a song's take keeps its Retake state (never served) and its score with its
// MIDI and MusicXML exports (signed on Take.score; a side file not its own dropped, the song kept), the sweep deletes
// them with the take, and POST …/runs refuses ace-music-retake on another model's take ("ACE Music takes only"),
// ace-music-cover on a Source over 10 min ("Source over 10:00") and ace-music-score's blank ABC ("Score empty").
func TestAceMusic(t *testing.T) {
	e := setup(t)
	e.aceMusicHost()
	ctx := context.Background()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	song := e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", map[string]any{"workflow_id": "ace-music", "inputs": map[string]any{
		"prompt.text": "upbeat indie pop, bright female vocal", "seed.seed": 7, "song.lyrics": "[Verse 1]\nla la"}}, 202)
	runID := song["id"].(string)
	e.relay()
	prefix := "u/" + userA + "/runs/" + runID + "/1/"
	for _, f := range []string{"0.wav", "0.abc", "0.mid", "0.musicxml", "0.state.zip", "1.wav"} {
		_ = e.store.Put(ctx, prefix+f, strings.NewReader("data"), 4, "application/octet-stream")
	}
	e.emit(userA, sid, runID, "status", 1, map[string]any{"status": "running", "host": "mac"})
	audio := map[string]any{"duration_s": 29.28, "sample_rate": 48000, "channels": 2}
	side := func(f string) map[string]any { return map[string]any{"key": prefix + f, "bytes": 4} }
	score := map[string]any{"key": prefix + "0.abc", "bytes": 4, "plan": "full", "midi": side("0.mid"), "musicxml": side("0.musicxml")}
	e.emit(userA, sid, runID, "output", 2, map[string]any{"index": 0, "key": prefix + "0.wav", "kind": "audio", "bytes": 4,
		"seed": 7, "audio": audio, "score": score, "state": side("0.state.zip")})
	e.emit(userA, sid, runID, "output", 3, map[string]any{"index": 1, "key": prefix + "1.wav", "kind": "audio", "bytes": 4,
		"seed": 8, "audio": audio, "state": side("0.state.zip")}) // not its own: dropped
	e.emit(userA, sid, runID, "status", 4, map[string]any{"status": "succeeded", "host": "mac"})
	outs := e.call(userA, "GET", "/v1/studio/runs/"+runID, nil, 200)["outputs"].([]any)
	take, plain := outs[0].(map[string]any)["take_id"].(string), outs[1].(map[string]any)["take_id"].(string)
	e.exec(`UPDATE takes SET sound = 'music' WHERE id = ANY($1::uuid[])`, []string{take, plain}) // the test projector has no registry
	got := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200)
	sc, _ := got["score"].(map[string]any)
	midi, _ := sc["midi"].(map[string]any)
	xml, _ := sc["musicxml"].(map[string]any)
	if midi == nil || xml == nil || !strings.Contains(midi["url"].(string), "0.mid?") || !strings.Contains(xml["url"].(string), "0.musicxml?") ||
		midi["bytes"] != 4.0 {
		t.Fatal(got["score"])
	}
	if raw, _ := json.Marshal(got); strings.Contains(string(raw), "state.zip") {
		t.Fatal("the Retake state is never served:", string(raw))
	}
	var states int
	_ = common.System(ctx, e.pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FROM takes WHERE id = ANY($1::uuid[]) AND state IS NOT NULL`,
			[]string{take, plain}).Scan(&states)
	})
	if states != 1 {
		t.Fatal("only the take's own state is kept:", states)
	}

	detail := func(body map[string]any) string {
		t.Helper()
		return fmt.Sprint(e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", body, 422)["detail"])
	}
	// Retake: ACE Music takes only (one without a Retake state is another model's)
	retake := func(id string) map[string]any {
		return map[string]any{"workflow_id": "ace-music-retake", "inputs": map[string]any{
			"retake.source": map[string]any{"take_id": id}, "retake.keep_s": 10}}
	}
	if d := detail(retake(plain)); d != "ACE Music takes only" {
		t.Fatal(d)
	}
	if r := e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", retake(take), 202); r["workflow_id"] != "ace-music-retake" {
		t.Fatal(r)
	}
	// Cover: a Source up to 10:00
	e.exec(`UPDATE takes SET audio = jsonb_set(audio, '{duration_s}', '600.5') WHERE id = $1`, plain)
	cover := map[string]any{"workflow_id": "ace-music-cover", "inputs": map[string]any{
		"prompt.text": "acoustic folk", "transcribe.source": map[string]any{"take_id": plain}}}
	if d := detail(cover); d != "Source over 10:00" {
		t.Fatal(d)
	}
	// Score: the same 422s as yue2-score
	if d := detail(map[string]any{"workflow_id": "ace-music-score"}); d != "Score empty" {
		t.Fatal(d)
	}

	// the sweep deletes the state and the exports with the take
	e.call(userA, "DELETE", "/v1/studio/takes/"+take, nil, 204)
	e.exec(`UPDATE takes SET deleted_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, take)
	if _, err := gallery.NewSweeper(e.pool, e.store).Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"0.wav", "0.abc", "0.mid", "0.musicxml", "0.state.zip"} {
		if _, err := e.store.Stat(ctx, prefix+f); err == nil {
			t.Error("the sweep left", f)
		}
	}
}
