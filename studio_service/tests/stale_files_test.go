package tests

// Stale files (alpha.11 row 21; contracts/README.md, Code shots: the writer, HTTP, and Takes, Deleting): the code
// sweep tidies a code shot's folder once its run, session or takes are gone, expires a failed render's chunks and
// retries a store error on its next pass; the take sweep deletes the files linked to a take but not in its row.

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/api/studio"
)

const chunkTTL = 3 * 24 * time.Hour

var folderFiles = []string{"in/clip.mp4", "stills/0-0.jpg", "chunks/1.mp4", "chunks/index.json", "bundle.zip", "manifest.json"}

// codeFolder puts every file of run's folder and returns its prefix.
func (e *env) codeFolder(run string) string {
	e.t.Helper()
	prefix := fmt.Sprintf("u/%s/code/%s/", userA, run)
	for _, k := range folderFiles {
		e.putObject(prefix+k, "x")
	}
	return prefix
}

// folderLeft is what is left of the folder, of folderFiles.
func (e *env) folderLeft(prefix string) string {
	var left []string
	for _, k := range folderFiles {
		if _, err := e.store.Stat(context.Background(), prefix+k); err == nil {
			left = append(left, k)
		}
	}
	return strings.Join(left, " ")
}

func (e *env) runTake(run string) string {
	id := utility.NewID()
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes, ready, run_id)
		VALUES ($1, $2, 'video', 'create', 'shot', $3, 'video/mp4', 1280, 720, 9, true, $4)`, id, userA,
		fmt.Sprintf("u/%s/runs/%s/1/0.mp4", userA, run), run)
	return id
}

func (e *env) ended(run, status string, ago time.Duration) {
	e.exec(`UPDATE runs SET status = $2, finished_at = clock_timestamp() - make_interval(secs => $3) WHERE id = $1`,
		run, status, ago.Seconds())
}

func TestCodeSweep(t *testing.T) {
	e := setup(t)
	e.codeSetup()
	ctx := context.Background()
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	shot := func() string {
		return e.shot(userA, map[string]any{"style": "cutline", "prompt": "a", "session_id": sid}, 202)["id"].(string)
	}
	later := time.Now().Add(2 * time.Hour)
	sweep := func(at time.Time) int {
		t.Helper()
		n, err := e.service.SweepCode(ctx, at, chunkTTL)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}

	// (a) a live succeeded run: its chunks go while its take is live; once the take is deleted only its stills stay
	a := shot()
	e.ended(a, "succeeded", time.Minute)
	take := e.runTake(a)
	pa := e.codeFolder(a)
	// (b) the run deleted first (bundle, manifest and in/ kept for its take), then the take
	b := shot()
	e.ended(b, "succeeded", time.Minute)
	takeB := e.runTake(b)
	pb := e.codeFolder(b)
	e.call(userA, "DELETE", "/v1/studio/runs/"+b, nil, 204)
	e.putObject(pb+"stills/0-0.jpg", "x") // a leftover: stills and chunks of a deleted run with a live take go
	// a run never made: its in/ copies only
	never := fmt.Sprintf("u/%s/code/%s/", userA, utility.NewID())
	e.putObject(never+"in/clip.mp4", "x")
	// a failed render: its chunks kept for a retry until chunkTTL after it ended
	failed := shot()
	e.ended(failed, "failed", 24*time.Hour)
	pf := e.codeFolder(failed)
	// (d) a board's or block's removal cancels its open shot; the run stays live (a library shot) and keeps its
	// inputs for a retry, its chunks expire like a failed one's
	gone := shot()
	e.ended(gone, "cancelled", 4*24*time.Hour)
	pd := e.codeFolder(gone)

	if n := sweep(time.Now()); n != 0 {
		t.Fatal("nothing under an hour old is touched:", n)
	}
	if n := sweep(later); n != 4 {
		t.Fatal("a, b, never, d changed:", n)
	}
	for prefix, want := range map[string]string{
		pa:    "in/clip.mp4 stills/0-0.jpg bundle.zip manifest.json",
		pb:    "in/clip.mp4 bundle.zip manifest.json",
		pf:    strings.Join(folderFiles, " "),
		pd:    "in/clip.mp4 stills/0-0.jpg bundle.zip manifest.json",
		never: "",
	} {
		if got := e.folderLeft(prefix); got != want {
			t.Errorf("%s: %q, want %q", prefix, got, want)
		}
	}
	if _, err := e.store.Stat(ctx, never+"in/clip.mp4"); err == nil {
		t.Error("a never-made run's in/ copy stays")
	}

	// takes deleted: under gallery.Grace ago they still count; past it (a) keeps its stills, (b) goes whole
	e.call(userA, "DELETE", "/v1/studio/takes/"+take, nil, 204)
	e.call(userA, "DELETE", "/v1/studio/takes/"+takeB, nil, 204)
	e.exec(`UPDATE takes SET deleted_at = $2::timestamptz - interval '30 minutes' WHERE id = ANY($1::uuid[])`,
		[]string{take, takeB}, later)
	if n := sweep(later); n != 0 {
		t.Fatal("a take deleted under Grace ago keeps the folder:", n)
	}
	e.exec(`UPDATE takes SET deleted_at = clock_timestamp() WHERE id = ANY($1::uuid[])`, []string{take, takeB})
	if n := sweep(later); n != 2 {
		t.Fatal(n)
	}
	if got := e.folderLeft(pa); got != "stills/0-0.jpg" {
		t.Error("(a)", got)
	}
	if got := e.folderLeft(pb); got != "" {
		t.Error("(b)", got)
	}
	// the failed render past chunkTTL: only its chunks go; a sweep again changes nothing
	if n := sweep(later.Add(3 * 24 * time.Hour)); n != 1 {
		t.Fatal(n)
	}
	if got := e.folderLeft(pf); got != "in/clip.mp4 stills/0-0.jpg bundle.zip manifest.json" {
		t.Error("failed", got)
	}
	if n := sweep(later.Add(3 * 24 * time.Hour)); n != 0 {
		t.Fatal("swept twice:", n)
	}

	// (c) the session deleted: its runs go with it, its takes stay with run_id null; the folders go whole
	c := shot()
	e.ended(c, "succeeded", time.Minute)
	e.runTake(c)
	pc := e.codeFolder(c)
	e.call(userA, "DELETE", "/v1/studio/sessions/"+sid, nil, 204)
	if n := e.count(`SELECT count(*) FROM runs WHERE id = $1`, c); n != 0 {
		t.Fatal("the run stays:", n)
	}
	if n := sweep(later); n != 4 { // c, and a's, the failed one's and d's runs, gone with the session too
		t.Fatal(n)
	}
	for _, prefix := range []string{pa, pc, pf, pd} {
		if got := e.folderLeft(prefix); got != "" {
			t.Errorf("%s: %q", prefix, got)
		}
	}
}

// flakyStore fails its first Delete.
type flakyStore struct {
	*storage.Memory
	fails int
}

func (s *flakyStore) Delete(ctx context.Context, keys ...string) error {
	if s.fails > 0 {
		s.fails--
		return errors.New("store down")
	}
	return s.Memory.Delete(ctx, keys...)
}

func TestCodeSweepRetriesAStoreError(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	store := &flakyStore{Memory: e.store, fails: 1}
	service := studio.NewService(e.pool, nil, e.registry, nil, store)
	e.call(userA, "POST", "/v1/studio/sessions", nil, 201) // userA is an owner
	prefix := e.codeFolder(utility.NewID())                // a run never made
	if n, err := service.SweepCode(ctx, time.Now().Add(2*time.Hour), chunkTTL); err == nil || n != 0 {
		t.Fatal("the error is reported:", n, err)
	}
	if got := e.folderLeft(prefix); got != strings.Join(folderFiles, " ") {
		t.Fatal(got)
	}
	if n, err := service.SweepCode(ctx, time.Now().Add(2*time.Hour), chunkTTL); err != nil || n != 1 {
		t.Fatal("the next pass deletes it:", n, err)
	}
	if got := e.folderLeft(prefix); got != "" {
		t.Fatal(got)
	}
}

func TestTakeSweepLinkedFiles(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	sweep := func(want int) {
		t.Helper()
		if n, err := gallery.NewSweeper(e.pool, e.store).Sweep(ctx); err != nil || n != want {
			t.Fatal(n, err)
		}
	}
	gone := func(key string, want bool) {
		t.Helper()
		if _, err := e.store.Stat(ctx, key); (err != nil) != want {
			t.Errorf("%s gone: %v, want %v", key, err != nil, want)
		}
	}
	u := "u/" + userA + "/"
	deleted := func() string {
		id := utility.NewID()
		e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes, ready,
			deleted_at) VALUES ($1, $2, 'audio', 'create', 't', $3, 'audio/wav', 0, 0, 9, true, clock_timestamp() - interval '2 hours')`,
			id, userA, u+"runs/"+id+"/1/0.wav")
		e.putObject(u+"runs/"+id+"/1/0.wav", "x")
		return id
	}
	live := func() string {
		id := deleted()
		e.exec(`UPDATE takes SET deleted_at = NULL WHERE id = $1`, id)
		return id
	}

	// Revoice stems: the swept take's go, one another live take's scan names stays
	x, y := deleted(), live()
	stem := func(take, sep string, keys ...string) {
		e.exec(`UPDATE takes SET speakers = coalesce(speakers, '{}') || jsonb_build_object($2::text,
			jsonb_build_object('run_id', $3::text, 'scan', jsonb_build_object('stems',
			jsonb_build_object('dialogue', $4::text, 'background', $5::text)))) WHERE id = $1`, take, sep, utility.NewID(), keys[0], keys[1])
		for _, k := range keys {
			e.putObject(k, "x")
		}
	}
	stem(x, "htdemucs", u+"revoice/h1/htdemucs/dialogue.m4a", u+"revoice/h1/htdemucs/background.m4a")
	stem(x, "mdx", u+"revoice/h2/mdx/dialogue.m4a", u+"revoice/h2/mdx/background.m4a")
	stem(y, "mdx", u+"revoice/h2/mdx/dialogue.m4a", u+"revoice/h2/mdx/background.m4a")
	// MP3 and WAV copies: the swept take's go, another take's stay
	copyOf := func(take, format string) string {
		job := utility.NewID()
		e.exec(`INSERT INTO media_jobs (id, owner_id, kind, status, host, env, source_take_id, format)
			VALUES ($1, $2, 'audio', 'succeeded', 'fake', 'fake', $3, $4)`, job, userA, take, format)
		key := u + "audio/" + job + "/audio." + format
		e.putObject(key, "x")
		return key
	}
	mp3, wav, other := copyOf(x, "mp3"), copyOf(x, "wav"), copyOf(y, "mp3")
	// LLM thumbs an ask run saw: of the swept take they go, unless the same one is seen of a live take
	sid := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	run := e.call(userA, "POST", "/v1/studio/sessions/"+sid+"/runs", map[string]any{"workflow_id": "echo",
		"inputs": map[string]any{"prompt.text": "a fox"}}, 202)["id"].(string)
	thumb1, thumb2 := u+"llm/thumbs/a.jpg", u+"llm/thumbs/b.jpg"
	e.exec(`UPDATE runs SET answer = jsonb_build_object('seen', jsonb_build_array(
		jsonb_build_object('take_id', $2::text, 'key', $3::text), jsonb_build_object('take_id', $2::text, 'key', $4::text),
		jsonb_build_object('take_id', $5::text, 'key', $4::text))) WHERE id = $1`, run, x, thumb1, thumb2, y)
	e.putObject(thumb1, "x")
	e.putObject(thumb2, "x")
	// a pending video import past its link's life: its poster, named only in import_wait, goes with it
	imp := utility.NewID()
	impKey := u + "imports/" + imp + ".mp4"
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes, ready,
		import_wait, created_at) VALUES ($1, $2, 'video', 'import', 'i', $3, 'video/mp4', 0, 0, 9, false,
		'{"video": {"poster": {"content_type": "image/png", "bytes": 3, "width": 4, "height": 4}}}',
		clock_timestamp() - interval '2 days')`, imp, userA, impKey)
	e.putObject(impKey, "x")
	e.putObject(u+"imports/"+imp+".poster.png", "x")

	sweep(2) // x and the import
	for key, want := range map[string]bool{
		u + "revoice/h1/htdemucs/dialogue.m4a": true, u + "revoice/h1/htdemucs/background.m4a": true,
		u + "revoice/h2/mdx/dialogue.m4a": false, u + "revoice/h2/mdx/background.m4a": false,
		mp3: true, wav: true, other: false, thumb1: true, thumb2: false,
		impKey: true, u + "imports/" + imp + ".poster.png": true,
	} {
		gone(key, want)
	}
	// y swept too: its stems, copy and thumb go now
	e.exec(`UPDATE takes SET deleted_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, y)
	sweep(1)
	for _, key := range []string{u + "revoice/h2/mdx/dialogue.m4a", other, thumb2} {
		gone(key, true)
	}
}
