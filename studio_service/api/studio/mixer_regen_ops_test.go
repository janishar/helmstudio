package studio

import (
	"testing"

	"github.com/helmstudio/studio_service/api/mixer"
)

// plan 69 review: a YuE2 New take shorter than the clip plus half its crossfade out is cut to fit inside the take
// (checkMixTakes' rule), and one that leaves under regenMinS is its own reason, not "Clip changed".
func TestRegenOpsCutsYuE2ToItsLength(t *testing.T) {
	xf := 0.5
	doc := func() mixer.Doc {
		return mixer.Doc{Tracks: []*mixer.Track{{ID: "t1", Clips: []*mixer.Clip{
			{ID: "c1", TakeID: "old", At: 0, In: 0, Out: 20, Crossfade: &xf},
			{ID: "c2", TakeID: "x", At: 20, In: 5, Out: 10}}}}}
	}
	p := regenPlan{Model: "yue2", Clips: []regenClip{{ID: "c1", TakeID: "old"}}}
	filed := map[string]string{"c1": "new"}
	for n, want := range map[float64]string{
		30:     `{"id":"c1","op":"clip","set":{"take_id":"new"}}`,                                           // longer: kept
		20.125: `{"id":"c1","op":"clip","set":{"take_id":"new"}}|{"id":"c1","op":"clip_trim","out":19.875}`, // inside its fade
		12:     `{"id":"c1","op":"clip","set":{"take_id":"new"}}|{"id":"c1","op":"clip_trim","out":11.75}`,
	} {
		ops, why := regenOps(doc(), p, filed, map[string]float64{"new": n})
		got := ""
		for i, op := range ops {
			if i > 0 {
				got += "|"
			}
			got += string(op.Raw)
		}
		if why != "" || got != want {
			t.Fatal(n, why, got)
		}
	}
	if _, why := regenOps(doc(), p, filed, map[string]float64{"new": 1.1}); why != regenShort {
		t.Fatal(why)
	}
	if _, why := regenOps(doc(), regenPlan{Clips: []regenClip{{ID: "c1", TakeID: "other"}}}, filed, nil); why != regenGone {
		t.Fatal(why)
	}
}
