package mixer

import (
	"math"
	"strings"
	"testing"
)

const version = "2c9d7c1e-2f3a-4b5c-8d6e-7f8091a2b3c6"

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

// TestStretchRules: a clip's stretch (API 1.174): its end, fields kept, normalised, its range, formants by default on
// a vocals stem or a voice take, the overlap refusal, split, trim and duplicate in the take's seconds, the summaries.
func TestStretchRules(t *testing.T) {
	d := run(t, base(t), `{"op":"clip","id":"c1","set":{"stretch":{"ratio":1.2,"semitones":2}}}`)
	c := d.Tracks[0].Clips[0]
	if c.Stretch == nil || c.Stretch.Ratio != 1.2 || c.Stretch.Semitones != 2 || !c.Stretch.Formants || !near(c.End(), 12) ||
		!near(d.Duration(), 12) {
		t.Fatalf("%+v %v", c.Stretch, c.End())
	}
	if s := Describe(base(t), d); s != "Vocals 1 stretch 120 % · +2 st" {
		t.Fatal(s)
	}
	// fields absent are kept; kept to 0.001 and 0.01
	d2 := run(t, d, `{"op":"clip","id":"c1","set":{"stretch":{"semitones":-1.234,"formants":false}}}`)
	if s := d2.Tracks[0].Clips[0].Stretch; s.Ratio != 1.2 || s.Semitones != -1.23 || s.Formants {
		t.Fatalf("%+v", s)
	}
	// {1, 0} or null takes it off
	for _, set := range []string{`{"ratio":1,"semitones":0}`, `null`} {
		off := run(t, d, `{"op":"clip","id":"c1","set":{"stretch":`+set+`}}`)
		if off.Tracks[0].Clips[0].Stretch != nil || Describe(d, off) != "Vocals 1 stretch off" {
			t.Fatal(set, Describe(d, off))
		}
	}
	refusedWith(t, d, "set.stretch: ratio is 0.5 to 2", `{"op":"clip","id":"c1","set":{"stretch":{"ratio":2.5}}}`)
	refusedWith(t, d, "set.stretch: ratio is 0.5 to 2", `{"op":"clip","id":"c1","set":{"stretch":{"semitones":13}}}`)
	refusedWith(t, d, "unknown field speed", `{"op":"clip","id":"c1","set":{"stretch":{"speed":2}}}`)
	if why := Check(Doc{Tracks: []*Track{{ID: "t1", Name: "A", Clips: []*Clip{{ID: "c1", TakeID: take, Out: 1,
		Stretch: &Stretch{Ratio: 3}}}}}}); !strings.Contains(why, "stretch: ratio 0.5 to 2") {
		t.Fatal(why)
	}

	// formants: off on a track that is not vocals, on for a voice take
	d3 := run(t, base(t), `{"op":"clip_add","track":"t2","clip":{"take_id":"`+take2+`","at":0,"out":4}}`)
	plain := run(t, d3, `{"op":"clip","id":"c2","set":{"stretch":{"ratio":0.5}}}`)
	if s := plain.Tracks[1].Clips[0].Stretch; s.Formants || !near(plain.Tracks[1].Clips[0].End(), 2) {
		t.Fatalf("%+v", s)
	}
	voiced := ApplyWith(d3, op(t, `{"op":"clip","id":"c2","set":{"stretch":{"ratio":0.5}}}`), func(id string) bool { return id == take2 })
	if voiced.Error != "" || !voiced.Doc.Tracks[1].Clips[0].Stretch.Formants {
		t.Fatal(voiced)
	}

	// an end that runs into the next clip is refused; one that fits is not
	d4 := run(t, base(t), `{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":12.5,"out":2}}`)
	refusedWith(t, d4, "Vocals is taken there.", `{"op":"clip","id":"c1","set":{"stretch":{"ratio":1.3}}}`)
	d4 = run(t, d4, `{"op":"clip","id":"c1","set":{"stretch":{"ratio":1.25}}}`)
	refusedWith(t, d4, "Vocals is taken there.", `{"op":"clip_move","id":"c2","at":12}`)

	// split at mix time 7: the take is cut at in + 7 ÷ 1.2 (5.833), the second starts where the first ends
	sp := run(t, d, `{"op":"clip_split","id":"c1","at":7,"new_id":"c9"}`)
	a, b := sp.Tracks[0].Clips[0], sp.Tracks[0].Clips[1]
	if a.Out != 5.833 || b.In != 5.833 || b.At != 7 || b.Out != 10 || b.Stretch == nil || b.Stretch.Ratio != 1.2 ||
		math.Abs(b.End()-12) > gap || math.Abs(a.End()-b.At) > gap {
		t.Fatalf("%+v %+v", a, b)
	}
	// trim: the head moves by the take's seconds × the ratio
	tr := run(t, d, `{"op":"clip_trim","id":"c1","in":1}`)
	if c := tr.Tracks[0].Clips[0]; c.At != 1.2 || c.In != 1 || !near(c.End(), 12) {
		t.Fatalf("%+v", c)
	}
	// duplicate: right after it, stretched too
	du := run(t, d, `{"op":"clip_duplicate","id":"c1"}`)
	if c := du.Tracks[0].Clips[1]; c.At != 12 || c.Stretch == nil || !near(c.End(), 24) {
		t.Fatalf("%+v", c)
	}
	// a crossfade into a stretched clip needs half of it before its in × ratio
	x := run(t, base(t), `{"op":"clip_trim","id":"c1","out":4}`,
		`{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":4,"in":0.3,"out":6}}`,
		`{"op":"clip","id":"c1","set":{"crossfade":0.5}}`)
	if x.Tracks[0].Clips[0].Crossfade == nil {
		t.Fatal("crossfade dropped")
	}
	x = run(t, x, `{"op":"clip","id":"c2","set":{"stretch":{"ratio":0.5}}}`) // 0.3 × 0.5 is under 0.25
	if x.Tracks[0].Clips[0].Crossfade != nil {
		t.Fatal("crossfade kept")
	}
	// the frame reads the take's second: in + into ÷ ratio
	if f := FrameAt(d, 6, nil); *f.Tracks[0].OffsetS != 5 {
		t.Fatal(*f.Tracks[0].OffsetS)
	}
}

// TestStretchRender: a stretched clip reads its version from in × ratio to out × ratio; the crossfades and fades in
// mix seconds; a stretch with no version is refused.
func TestStretchRender(t *testing.T) {
	d := run(t, base(t), `{"op":"clip_trim","id":"c1","in":1,"out":6}`,
		`{"op":"clip","id":"c1","set":{"stretch":{"ratio":1.2},"fade_out":0.5}}`)
	if _, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs}); err == nil || err.Error() != "Still stretching Vocals 1." {
		t.Fatal(err)
	}
	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: map[string]int{version: 0}, Versions: map[string]string{"c1": version}})
	if err != nil {
		t.Fatal(err)
	}
	want := "[0:a:0]atrim=start=1.2:end=7.2,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
		"afade=t=out:st=5.5:d=0.5:curve=tri,adelay=delays=48000S:all=1[t0c0]"
	if g := graphOf(r.Outputs[0]); !strings.HasPrefix(g, want) || r.Seconds != 7 {
		t.Fatalf("%s %v", g, r.Seconds)
	}
	// a crossfade out of it widens its end by half, in mix seconds
	x := run(t, d, `{"op":"clip","id":"c1","set":{"fade_out":null}}`,
		`{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":7,"in":2,"out":3}}`,
		`{"op":"clip","id":"c1","set":{"crossfade":0.4}}`)
	r, _ = BuildRender(x, RenderOptions{Mode: "mix", Inputs: map[string]int{version: 0, take: 1}, Versions: map[string]string{"c1": version}})
	if g := graphOf(r.Outputs[0]); !strings.HasPrefix(g, "[0:a:0]atrim=start=1.2:end=7.4,") ||
		!strings.Contains(g, "afade=t=out:st=5.8:d=0.4:curve=qsin") || !strings.Contains(g, "[1:a:0]atrim=start=1.8:end=3,") {
		t.Fatal(g)
	}
}

// TestStretchShorterFitsFades: a stretch that makes a clip shorter takes off fades longer than it, as a trim does
// (review of plan 85: it was a 422 "its fades are longer than it").
func TestStretchShorterFitsFades(t *testing.T) {
	d := run(t, base(t), `{"op":"clip","id":"c1","set":{"fade_in":3,"fade_out":3}}`)
	d = run(t, d, `{"op":"clip","id":"c1","set":{"stretch":{"ratio":0.5}}}`)
	c := d.Tracks[0].Clips[0]
	if c.FadeIn != nil || c.FadeOut != nil || !near(c.Len(), c.Out-c.In-(c.Out-c.In)/2) {
		t.Fatalf("fades %v %v, len %v", c.FadeIn, c.FadeOut, c.Len())
	}
	// fades that still fit stay
	d = run(t, base(t), `{"op":"clip","id":"c1","set":{"fade_in":1,"fade_out":1}}`)
	d = run(t, d, `{"op":"clip","id":"c1","set":{"stretch":{"ratio":0.5}}}`)
	if c := d.Tracks[0].Clips[0]; ptr(c.FadeIn) != 1 || ptr(c.FadeOut) != 1 {
		t.Fatalf("%v %v", c.FadeIn, c.FadeOut)
	}
}
