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
	if len(wants) != 2 || wants[0].key != (gallerydto.FillKey{Model: "rife", In: 1, Out: 3, Frames: 96, FPS: 24}) || wants[1].key.Model != "" {
		t.Fatal(wants)
	}
	set := fillSet{takes: map[string][]fillTake{"o": {{id: "new", key: gallerydto.FillKey{Model: "gimm", In: 1, Out: 3, Frames: 96, FPS: 24}},
		{id: "old", key: gallerydto.FillKey{Model: "rife", In: 1, Out: 3.001, Frames: 96, FPS: 24}, bytes: 10}}},
		runs: map[string][]fillRun{"o": {{id: "r", status: "running", key: wants[0].key, progress: new(0.42)}}}}
	fills, ids := fillsOf(set, wants, map[string][]gallerydto.FillKey{"o": {wants[0].key}})
	a := fills["a"]
	if len(a) != 2 || *a[0].TakeID != "new" || a[0].Current || !a[1].Current || !a[1].Used || a[0].Used || len(ids) != 2 ||
		len(fills["c"]) != 2 || fills["c"][1].Current {
		t.Fatal(fills)
	}
	set.takes["o"] = set.takes["o"][:1] // the rife one gone: the clip shows its run
	fills, _ = fillsOf(set, wants, nil)
	if a := fills["a"]; a[0].State != "running" || *a[0].Progress != 0.42 || !a[0].Current || a[0].TakeID != nil {
		t.Fatal(a)
	}
	d := magic.Doc{Target: magic.Target{FPS: 24}, Blocks: []*magic.Block{{ID: "s", Kind: "video", Length: 96,
		Takes: []string{"o"}, Speed: new("fill"), Frames: "gimm"}}}
	bw := boardWants(d, func(string) (float64, bool) { return 2, true })
	if len(bw) != 1 || bw[0].key != (gallerydto.FillKey{Model: "gimm", In: 0, Out: 2, Frames: 96, FPS: 24}) {
		t.Fatal(bw)
	}
	tk := upscaleTake{Kind: "video", Width: 64, Seconds: 4}
	for want, k := range map[string]gallerydto.FillKey{"": wants[0].key, "Over 20 s": {In: 0, Out: 21, Frames: 1000, FPS: 24},
		"Not slower: frames must be more than the span's own": {In: 0, Out: 2, Frames: 48, FPS: 24}} {
		if got := fillCheck(tk, k); got != want && !(want == "Over 20 s" && got == want) {
			t.Fatal(want, got)
		}
	}
}
