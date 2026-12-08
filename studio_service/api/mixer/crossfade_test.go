package mixer

import (
	"strings"
	"testing"
)

// TestCrossfade (API 1.153, plan 66): a clip's crossfade into the clip at its end, centred on the cut; its rules,
// what an edit drops, a split keeping it on its second part, the version swap's op, and the render's graph.
func TestCrossfade(t *testing.T) {
	d := run(t, base(t),
		`{"op":"clip_split","id":"c1","at":4,"new_id":"mid"}`,
		`{"op":"clip_split","id":"mid","at":6,"new_id":"right"}`,
		`{"op":"clip","id":"c1","set":{"crossfade":0.03,"fade_out":0.5}}`,
		`{"op":"clip","id":"mid","set":{"crossfade":0.03,"take_id":"`+take2+`"}}`)
	tr := d.Tracks[0]
	if in, out := Xfades(tr, 1); in != 0.03 || out != 0.03 || tr.Clips[1].TakeID != take2 {
		t.Fatal(in, out, tr.Clips[1])
	}
	if in, out := Xfades(tr, 0); in != 0 || out != 0.03 {
		t.Fatal(in, out)
	}
	refusedWith(t, d, "crossfade is more than 0 and at most 1 s", `{"op":"clip","id":"c1","set":{"crossfade":1.5}}`)
	refusedWith(t, d, "set.take_id: a take's UUID", `{"op":"clip","id":"c1","set":{"take_id":"x"}}`)
	if c := run(t, d, `{"op":"clip","id":"c1","set":{"crossfade":0}}`).Tracks[0].Clips[0]; c.Crossfade != nil {
		t.Fatal(c.Crossfade)
	}
	// a clip moved away: nothing starts at its end, its crossfade goes; a split keeps it on the second part
	if c := run(t, d, `{"op":"clip_move","id":"right","at":7}`).Tracks[0].Clips[1]; c.Crossfade != nil {
		t.Fatal("kept", *c.Crossfade)
	}
	split := run(t, d, `{"op":"clip_split","id":"mid","at":5,"new_id":"m2"}`).Tracks[0].Clips
	if split[1].Crossfade != nil || split[2].ID != "m2" || split[2].Crossfade == nil {
		t.Fatal(split[1].Crossfade, split[2])
	}
	// the next clip needs half of it before its in
	head := run(t, base(t), `{"op":"clip_trim","id":"c1","out":4}`,
		`{"op":"clip_add","track":"t1","clip":{"id":"n","take_id":"`+take2+`","at":4,"out":2}}`,
		`{"op":"clip","id":"c1","set":{"crossfade":0.5}}`)
	if head.Tracks[0].Clips[0].Crossfade != nil {
		t.Fatal("kept with no sound before the next clip's in")
	}

	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	g := graphOf(r.Outputs[0])
	for _, want := range []string{
		"atrim=start=0:end=4.015,", "afade=t=out:st=3.985:d=0.03:curve=qsin[t0c0]", // c1: its own fade out does not play
		"[1:a:0]atrim=start=3.985:end=6.015,", "afade=t=in:st=0:d=0.03:curve=qsin,afade=t=out:st=2:d=0.03:curve=qsin,adelay=delays=191280S",
		"atrim=start=5.985:end=10,", "afade=t=in:st=0:d=0.03:curve=qsin,adelay=delays=287280S",
	} {
		if !strings.Contains(g, want) {
			t.Fatalf("no %q in\n%s", want, g)
		}
	}
}
