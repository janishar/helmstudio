package studio

import (
	"errors"
	"testing"

	"github.com/helmstudio/helmgo/network"
)

// planSound (plan 59 phase 6): Off without a music input plans nothing; a style without music or effects refuses what
// it can't make; the BPM is its option's value, else its default; your music input is the music (none made).
func TestPlanSound(t *testing.T) {
	st := &codeStyle{Name: "cutline", Options: []map[string]any{{"name": "tempo", "type": "int", "default": 120.0}},
		Sound: &codeStyleSound{Music: "caper", BPMOption: "tempo", Effects: map[string]string{"hit": "thud"}}}
	if p, err := planSound(st, "Cutline", "off", nil, 4, nil); p != nil || err != nil {
		t.Fatal(p, err)
	}
	refused := func(st *codeStyle, mode, want string) {
		t.Helper()
		_, err := planSound(st, "X", mode, nil, 4, nil)
		var api *network.APIError
		if !errors.As(err, &api) || api.Message != want {
			t.Fatal(err)
		}
	}
	refused(&codeStyle{}, "music", "Sound: X has no music")
	refused(&codeStyle{Sound: &codeStyleSound{Music: "m"}}, "music_effects", "Sound: X has no effects")
	p, _ := planSound(st, "Cutline", "music_effects", nil, 4, nil)
	if p.Music != "caper" || p.BPM != 120 || p.Effects["hit"] != "thud" || p.Seconds != 4 {
		t.Fatalf("%+v", p)
	}
	if p, _ = planSound(st, "Cutline", "music", map[string]any{"tempo": int64(132)}, 4, nil); p.BPM != 132 || p.Effects != nil {
		t.Fatalf("%+v", p)
	}
	song := "take"
	if p, _ = planSound(st, "Cutline", "music", nil, 4, &song); p.Music != "" || *p.MusicTake != "take" {
		t.Fatalf("%+v", p)
	}
	if p, _ = planSound(nil, "Cutline", "", nil, 4, &song); p == nil || p.MusicTake == nil {
		t.Fatal("your music without Sound is still the music")
	}
	// what made a music take: a longer shot past the cap is the same music (it loops)
	a, b := codeSoundPlan{Music: "m", Seconds: 700}, codeSoundPlan{Music: "m", Seconds: 900}
	if a.musicFor() != b.musicFor() {
		t.Fatal(a.musicFor(), b.musicFor())
	}
}
