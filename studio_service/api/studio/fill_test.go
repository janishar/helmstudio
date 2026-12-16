package studio

import (
	"testing"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/timeline"
)

// TestFillKeys (API 1.168, Slow-mo): a fill run's original and key from its inputs (the vfi variant, the fake's
// model), a slowed clip's and block's own key, what a clip lists and which version it plays.
func TestFillKeys(t *testing.T) {
	src := map[string]any{"take_id": "o", "in": 1.0, "out": 3.0}
	of, key, ok := gallery.FillOf("fill", map[string]any{"fill.source": src, "fill.frames": 96.0, "fill.fps": 24.0,
		"model.variant": "gimm-r"})
	if !ok || of != "o" || key != (gallerydto.FillKey{Model: "gimm", In: 1, Out: 3, Frames: 96, FPS: 24}) || key.Rate() != 0.5 {
		t.Fatal(of, key)
	}
	if _, fake, _ := gallery.FillOf("echo-fill", map[string]any{"fill.source": src, "fill.model": "rife"}); fake.Model != "rife" {
		t.Fatal(fake)
	}
	if _, _, ok := gallery.FillOf("upscale", map[string]any{"fill.source": src}); ok {
		t.Fatal("not a fill workflow")
	}
	id := func(s string) *string { return &s }
	rules := map[string]timeline.Take{"o": {Kind: "video", DurationS: 4}}
	doc := timeline.Doc{Target: timeline.Target{Width: 64, Height: 64, FPS: 24, SampleRate: 48000}, Tracks: []timeline.Track{{
		Kind: "video", Clips: []timeline.Clip{
			{ID: "a", TakeID: id("o"), In: new(1.0), Out: new(3.0), Hold: new(4.0), Speed: "fill", Frames: "rife"},
			{ID: "b", TakeID: id("o"), In: new(0.0), Out: new(2.0), Hold: new(1.0), Speed: "fill"}, // 2×: not slowed
			{ID: "c", TakeID: id("o"), In: new(0.0), Out: new(1.0), Hold: new(3.0), Speed: "fill"}, // slowed, repeat
		}}}}
	wants := timelineWants(doc, rules)
	if len(wants) != 3 || wants[0].key != (gallerydto.FillKey{Model: "rife", In: 1, Out: 3, Frames: 96, FPS: 24}) ||
		wants[1].key != (gallerydto.FillKey{}) || wants[2].key.Model != "" || wants[2].key.Frames != 72 {
		t.Fatal(wants) // b is not slowed: listed without a key, so its versions stay reachable
	}
	set := fillSet{takes: map[string][]fillTake{"o": {{id: "new", key: gallerydto.FillKey{Model: "gimm", In: 1, Out: 3, Frames: 96, FPS: 24}},
		{id: "old", key: gallerydto.FillKey{Model: "rife", In: 1, Out: 3.001, Frames: 96, FPS: 24}, bytes: 10}}},
		runs: map[string][]fillRun{"o": {{id: "r", status: "running", key: wants[0].key, progress: new(0.42)}}}}
	fills, ids := fillsOf(set, wants, map[string]int{"old": 2})
	a := fills["a"] // its running run first (alpha.18 row 8: loading over the ready rife one, which still plays)
	if len(a) != 3 || a[0].State != "running" || !a[0].Current || a[0].TakeID != nil {
		t.Fatal(a)
	}
	a = a[1:]
	if len(a) != 2 || *a[0].TakeID != "new" || a[0].Current || !a[1].Current || !a[1].Used || a[1].Uses != 2 || a[0].Used ||
		len(ids) != 2 || len(fills["c"]) != 2 || fills["c"][1].Current || len(fills["b"]) != 2 || fills["b"][1].Current {
		t.Fatal(fills)
	}
	set.takes["o"][1].runID = "r" // its run's take already recorded while the run still reads running: listed once
	if fills, _ = fillsOf(set, wants, nil); len(fills["a"]) != 2 || fills["a"][0].TakeID == nil {
		t.Fatal(fills["a"])
	}
	set.takes["o"][1].runID = ""
	set.takes["o"] = set.takes["o"][:1] // the rife one gone: the clip shows its run
	fills, _ = fillsOf(set, wants, nil)
	if a := fills["a"]; a[0].State != "running" || *a[0].Progress != 0.42 || !a[0].Current || a[0].TakeID != nil {
		t.Fatal(a)
	}
	d := magic.Doc{Target: magic.Target{FPS: 24}, Blocks: []*magic.Block{{ID: "s", Kind: "video", Length: 96,
		Takes: []string{"o"}, Speed: new("fill"), Frames: "gimm"}}}
	secs := func(string) (float64, bool) { return 2, true }
	bw := boardWants(d, secs)
	if len(bw) != 1 || bw[0].key != (gallerydto.FillKey{Model: "gimm", In: 0, Out: 2, Frames: 96, FPS: 24}) {
		t.Fatal(bw)
	}
	d.Blocks[0].Length = 48 // back to 1×: listed without a key, and its frames dropped (decision 3 on Magic)
	if bw := boardWants(d, secs); len(bw) != 1 || bw[0].key != (gallerydto.FillKey{}) {
		t.Fatal(bw)
	}
	if dropStaleFrames(d, secs); d.Blocks[0].Frames != "" {
		t.Fatal("frames kept on a shot at 1×")
	}
	tk := upscaleTake{Kind: "video", Width: 64, Seconds: 4}
	if v := (upscaleTake{Kind: "video", Width: 64, Seconds: 4, Workflow: "fill"}); fillCheck(v, wants[0].key) != "Not a video" {
		t.Fatal("a fill version filled again") // fills never stack
	}
	for want, k := range map[string]gallerydto.FillKey{"": wants[0].key, "Over 20 s": {In: 0, Out: 21, Frames: 1000, FPS: 24},
		"Not slower: frames must be more than the span's own": {In: 0, Out: 2, Frames: 48, FPS: 24}} {
		if got := fillCheck(tk, k); got != want && !(want == "Over 20 s" && got == want) {
			t.Fatal(want, got)
		}
	}
}

// TestFillPlayed (alpha.18 row 7): only the version a clip or block plays (the newest ready of its key) is used; older
// versions of the same key are not; another sequence's or a board's key keeps its own; the original is never a version.
func TestFillPlayed(t *testing.T) {
	k := gallerydto.FillKey{Model: "rife", In: 1, Out: 3, Frames: 96, FPS: 24}
	other := gallerydto.FillKey{Model: "gimm", In: 0, Out: 2, Frames: 96, FPS: 24}
	set := fillSet{takes: map[string][]fillTake{"o": {{id: "v3", key: k}, {id: "b1", key: other}, {id: "v2", key: k},
		{id: "v1", key: k}}}, runs: map[string][]fillRun{"o": {{id: "r", status: "failed", key: k}}}}
	clip := fillWant{id: "a", orig: "o", key: k}
	if got := set.played([]fillWant{clip, {id: "x", orig: "o"}}); len(got) != 1 || got["v3"] != 1 {
		t.Fatal(got) // v1, v2 replaced; a failed newer run leaves v3 playing; an unslowed clip plays no version
	}
	got := set.played([]fillWant{clip, clip, {id: "s", orig: "o", key: other}})
	if len(got) != 2 || got["v3"] != 2 || got["b1"] != 1 || got["o"] != 0 {
		t.Fatal(got)
	}
	fills, _ := fillsOf(set, []fillWant{clip}, got)
	if a := fills["a"]; len(a) != 4 || !a[0].Used || !a[0].Current || !a[1].Used || a[2].Used || a[3].Used {
		t.Fatal(a)
	}
}

// TestFillCost (plan 79 P0): each model's estimate at the measured size (960×512, 5 s span) is near what the M5 Pro
// took (within 40 %, or 3 s for RIFE's few seconds), and GIMM-VFI's memory is the measured ~9 GB.
func TestFillCost(t *testing.T) {
	near := func(got, want float64) bool { return got > want*0.6 && got < want*1.4 || got > want-3 && got < want+3 }
	for _, c := range []struct {
		m        string
		frames   int
		secs, gb float64
	}{{"rife", 240, 3.7, 1.1}, {"rife", 316, 8.4, 1.1}, {"gimm", 240, 162, 8.9}, {"gimm", 316, 310, 8.9}} {
		s, gb := fillCost(c.m, 960, 512, c.frames)
		if !near(s, c.secs) || gb < c.gb-0.3 || gb > c.gb+0.6 {
			t.Fatal(c.m, c.frames, s, gb)
		}
	}
}
