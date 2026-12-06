package studio

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/helmstudio/helmgo/network"
)

// planSound (plan 59 phase 6): Off without a music input plans nothing; a style without music or effects refuses what
// it can't make; the BPM is its option's value, else its default; your music input is the music (none made).
func TestPlanSound(t *testing.T) {
	st := &codeStyle{Name: "cutline", Options: []map[string]any{{"name": "tempo", "type": "int", "default": 120.0}},
		Sound: &codeStyleSound{Music: "caper", BPMOption: "tempo", Effects: map[string]string{"hit": "thud"}}}
	if p, err := planSound(st, "Cutline", "off", "", nil, 4, nil); p != nil || err != nil {
		t.Fatal(p, err)
	}
	refused := func(st *codeStyle, mode, want string) {
		t.Helper()
		_, err := planSound(st, "X", mode, "", nil, 4, nil)
		var api *network.APIError
		if !errors.As(err, &api) || api.Message != want {
			t.Fatal(err)
		}
	}
	refused(&codeStyle{}, "music", "Sound: X has no music")
	refused(&codeStyle{Sound: &codeStyleSound{Music: "m"}}, "music_effects", "Sound: X has no effects")
	p, _ := planSound(st, "Cutline", "music_effects", "", nil, 4, nil)
	if p.Music != "caper" || p.BPM != 120 || p.Effects["hit"] != "thud" || p.Seconds != 4 {
		t.Fatalf("%+v", p)
	}
	if p, _ = planSound(st, "Cutline", "music", "", map[string]any{"tempo": int64(132)}, 4, nil); p.BPM != 132 || p.Effects != nil {
		t.Fatalf("%+v", p)
	}
	song := "take"
	if p, _ = planSound(st, "Cutline", "music", "", nil, 4, &song); p.Music != "" || *p.MusicTake != "take" {
		t.Fatalf("%+v", p)
	}
	if p, _ = planSound(nil, "Cutline", "", "", nil, 4, &song); p == nil || p.MusicTake == nil {
		t.Fatal("your music without Sound is still the music")
	}
	// the prompt's own sound is the music's prompt (live test 2026-12-07: it was dropped for the style's line)
	line := soundLine("A lighthouse at dusk. Sound: soft piano and gentle sea waves, calm.\nMore")
	if p, _ = planSound(st, "Cutline", "music", line, nil, 4, nil); line != "soft piano and gentle sea waves, calm" || p.Music != line {
		t.Fatalf("%q %+v", line, p)
	}
	if soundLine("no sound here") != "" {
		t.Fatal("a line without Sound:")
	}
	// the music asked is longer than the shot, at least 30 s (a 15 s ask for a 15 s shot went silent at 9 s)
	for shot, want := range map[float64]float64{4: 30, 15: 30, 60: 75, 590: 600} {
		if got := musicSeconds(shot); got != want {
			t.Fatal(shot, got)
		}
	}
	// what made a music take: a longer shot past the cap is the same music (it loops)
	a, b := codeSoundPlan{Music: "m", Seconds: 700}, codeSoundPlan{Music: "m", Seconds: 900}
	if a.musicFor() != b.musicFor() {
		t.Fatal(a.musicFor(), b.musicFor())
	}
	// an Edit's music line: the change's, else an earlier change's (kept in the take's plan), else the prompt's; a
	// take made before the prompt's line was used (its music the style's line) takes the prompt's
	style := &codeStyleSound{Music: "caper"}
	for _, c := range []struct{ change, was, want string }{
		{"faster. Sound: drums", "harp", "drums"}, {"", "harp", "harp"}, {"", "caper", "waves"}, {"", "", "waves"},
	} {
		if got := editSoundLine(c.change, "a sea. Sound: waves", &codeSoundPlan{Music: c.was}, style); got != c.want {
			t.Fatal(c, got)
		}
	}
	if got := editSoundLine("", "Sound: waves", &codeSoundPlan{Music: "caper"}, nil); got != "caper" {
		t.Fatal("the pack off: the take's own line", got)
	}
}

// Plan 59 phases 5-6 review: Stop's transaction is run once more when Postgres ended it for a deadlock, never for
// another error; Edit and Create read a style's stills_first the same way.
func TestRetryDeadlockAndStillsFirst(t *testing.T) {
	calls := 0
	err := retryDeadlock(func() error {
		if calls++; calls == 1 {
			return fmt.Errorf("cancel: %w", &pgconn.PgError{Code: "40P01"})
		}
		return nil
	})
	if err != nil || calls != 2 {
		t.Fatal(err, calls)
	}
	calls = 0
	if err := retryDeadlock(func() error { calls++; return &pgconn.PgError{Code: "23505"} }); err == nil || calls != 1 {
		t.Fatal(err, calls)
	}
	no, yes := false, true
	for _, c := range []struct {
		st      codeStyle
		seconds float64
		asked   *bool
		want    bool
	}{
		{codeStyle{Dim: "2d"}, 6, nil, false}, {codeStyle{Dim: "3d"}, 6, nil, true}, {codeStyle{Dim: "2d"}, 60, nil, true},
		{codeStyle{Dim: "3d", StillsFirst: &no}, 6, nil, false}, {codeStyle{Dim: "2d", StillsFirst: &yes}, 6, nil, true},
		{codeStyle{Dim: "3d"}, 60, &no, false},
	} {
		if got := stillsFirst(c.st, c.seconds, c.asked); got != c.want {
			t.Fatalf("%+v: %v", c, got)
		}
	}
}
