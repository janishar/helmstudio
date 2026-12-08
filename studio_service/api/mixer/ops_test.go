package mixer

import (
	"encoding/json"
	"strings"
	"testing"
)

const take = "0b9d7c1e-2f3a-4b5c-8d6e-7f8091a2b3c4"

func op(t *testing.T, s string) Op {
	t.Helper()
	var o Op
	if err := json.Unmarshal([]byte(s), &o); err != nil {
		t.Fatal(err)
	}
	return o
}

// run applies ops in order and fails the test on a refusal.
func run(t *testing.T, d Doc, ops ...string) Doc {
	t.Helper()
	for _, s := range ops {
		r := Apply(d, op(t, s))
		if r.Error != "" {
			t.Fatalf("%s: %s", s, r.Error)
		}
		d = r.Doc
	}
	return d
}

// refusedWith applies ops and wants the last refused with a reason containing want.
func refusedWith(t *testing.T, d Doc, want string, ops ...string) {
	t.Helper()
	d = run(t, d, ops[:len(ops)-1]...)
	r := Apply(d, op(t, ops[len(ops)-1]))
	if !strings.Contains(r.Error, want) {
		t.Fatalf("%s: got %q, want %q", ops[len(ops)-1], r.Error, want)
	}
}

// base is a mix with Vocals (t1) holding a 10 s clip c1 at 0 and Drums (t2).
func base(t *testing.T) Doc {
	return run(t, Empty(),
		`{"op":"track_add","track":{"name":"Vocals","stem":"vocals"}}`,
		`{"op":"track_add","track":{"name":"Drums"}}`,
		`{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":0,"out":10}}`)
}

func TestEmpty(t *testing.T) {
	d := Empty()
	if why := Check(d); why != "" {
		t.Fatal(why)
	}
	if *d.Master.LUFS != -14 || !d.Master.Limiter.On || len(d.Buses) != 1 || d.Buses[0].Name != "Reverb" || *d.Buses[0].Effect.Room != "room" {
		t.Fatalf("%+v", d.Master)
	}
	data, _ := json.Marshal(d)
	back, err := Parse(data)
	if err != nil || !same(back, d) {
		t.Fatalf("round trip: %v %s", err, data)
	}
	if _, err := Parse([]byte(`{"tracks":[],"x":1}`)); err == nil {
		t.Fatal("unknown field kept")
	}
}

func TestTracks(t *testing.T) {
	d := base(t)
	if d.Tracks[0].ID != "t1" || d.Tracks[1].ID != "t2" || d.Tracks[0].Clips[0].ID != "c1" {
		t.Fatalf("ids: %+v", d.Tracks)
	}
	d = run(t, d,
		`{"op":"track","id":"t2","set":{"name":" Kit ","gain_db":-4.5,"pan":-12,"mute":true,"colour":"amber"}}`,
		`{"op":"track_move","id":"t2","by":-1}`,
		`{"op":"track_duplicate","id":"t2"}`,
		`{"op":"track_add","track":{"id":"rain","name":"Rain"},"after":"t2"}`)
	names := []string{}
	for _, tr := range d.Tracks {
		names = append(names, tr.ID+":"+tr.Name)
	}
	if got := strings.Join(names, ","); got != "t2:Kit,rain:Rain,t3:Kit copy,t1:Vocals" {
		t.Fatal(got)
	}
	if k := d.Tracks[0]; k.GainDB != -4.5 || k.Pan != -12 || !k.Mute || *k.Colour != "amber" {
		t.Fatalf("%+v", k)
	}
	d = run(t, d, `{"op":"track","id":"t2","set":{"colour":null}}`, `{"op":"track_delete","id":"t3"}`)
	if d.Tracks[0].Colour != nil || len(d.Tracks) != 3 {
		t.Fatal("colour or delete")
	}
	refusedWith(t, d, "can't move further", `{"op":"track_move","id":"t2","by":-1}`)
	refusedWith(t, d, "gone", `{"op":"track_delete","id":"nope"}`)
	refusedWith(t, d, "taken", `{"op":"track_add","track":{"id":"c1","name":"X"}}`)
	refusedWith(t, d, "gain_db is -60 to 12", `{"op":"track","id":"t1","set":{"gain_db":20}}`)
	refusedWith(t, d, "unknown field x", `{"op":"track","id":"t1","set":{"x":1}}`)
	refusedWith(t, d, "stem is one of", `{"op":"track","id":"t1","set":{"stem":"flute"}}`)
	full := Empty()
	for range MaxTracks {
		full = run(t, full, `{"op":"track_add","track":{"name":"T"}}`)
	}
	refusedWith(t, full, "at most 16 tracks", `{"op":"track_add","track":{"name":"T"}}`)
}

func TestClips(t *testing.T) {
	d := base(t)
	refusedWith(t, d, "Vocals is taken there", `{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":5,"out":3}}`)
	refusedWith(t, d, "take ids are UUIDs", `{"op":"clip_add","track":"t2","clip":{"take_id":"x","at":0,"out":3}}`)
	d = run(t, d,
		`{"op":"clip","id":"c1","set":{"gain_db":-3,"fade_in":1,"fade_out":2}}`,
		`{"op":"clip_split","id":"c1","at":4}`)
	a, b := d.Tracks[0].Clips[0], d.Tracks[0].Clips[1]
	if a.Out != 4 || b.ID != "c2" || b.At != 4 || b.In != 4 || b.Out != 10 || a.FadeOut != nil || b.FadeIn != nil ||
		*a.FadeIn != 1 || *b.FadeOut != 2 || *b.GainDB != -3 {
		t.Fatalf("split: %+v %+v", a, b)
	}
	d = run(t, d,
		`{"op":"clip_move","id":"c2","at":2,"track":"t2"}`,
		`{"op":"clip_trim","id":"c2","in":5}`, // the head trimmed: it starts 1 s later, the sound in place
		`{"op":"clip_duplicate","id":"c2"}`,
		`{"op":"clip","id":"c1","set":{"gain_db":0,"fade_in":null}}`)
	c2, c3 := d.Tracks[1].Clips[0], d.Tracks[1].Clips[1]
	if c2.At != 3 || c2.In != 5 || c2.End() != 8 || c3.ID != "c3" || c3.At != 8 || d.Tracks[0].Clips[0].GainDB != nil ||
		d.Tracks[0].Clips[0].FadeIn != nil {
		t.Fatalf("move, trim, duplicate: %+v %+v", c2, c3)
	}
	if d.Duration() != 13 {
		t.Fatal(d.Duration())
	}
	// Loop: chained duplicates, each from the last copy, back to back
	l := run(t, d, `{"op":"clip_duplicate","id":"c3","new_id":"x1"}`, `{"op":"clip_duplicate","id":"x1","new_id":"x2"}`)
	if x := l.Tracks[1].Clips; len(x) != 4 || x[2].At != 13 || x[3].ID != "x2" || x[3].At != 18 || x[3].In != 5 {
		t.Fatalf("loop: %+v", x)
	}
	refusedWith(t, d, "Split inside", `{"op":"clip_split","id":"c2","at":20}`)
	refusedWith(t, d, "can't start before", `{"op":"clip_trim","id":"c2","in":1}`)
	refusedWith(t, d, "out is after its in", `{"op":"clip_trim","id":"c2","out":5}`)
	refusedWith(t, d, "longer than it", `{"op":"clip","id":"c2","set":{"fade_in":3,"fade_out":3}}`)
	d = run(t, d, `{"op":"clip_delete","ids":["c2","c3"]}`)
	if len(d.Tracks[1].Clips) != 0 {
		t.Fatal("delete")
	}
	refusedWith(t, d, "gone", `{"op":"clip_delete","ids":["c2"]}`)
}

func TestEffects(t *testing.T) {
	d := run(t, base(t),
		`{"op":"eq","track":"t1","band":3,"band_set":{"db":4}}`,
		`{"op":"compressor","track":"t1","set":{"ratio":4}}`,
		`{"op":"send","from":"t1","bus":"b1","set":{}}`,
		`{"op":"delay","track":"t1","set":{"time_ms":250,"ping_pong":true}}`,
		`{"op":"limiter","track":"t1","set":{"on":false}}`)
	tr := d.Tracks[0]
	if !tr.EQ.On || tr.EQ.Bands[2].DB != 4 || tr.EQ.Bands[1].Hz != 1200 || tr.Compressor.Ratio != 4 || tr.Compressor.ThresholdDB != -18 ||
		tr.Sends["b1"].SendDB != -18 || tr.Sends["b1"].Pre || tr.Delay.Note != nil || *tr.Delay.TimeMS != 250 || !tr.Delay.PingPong || tr.Limiter.On ||
		tr.Limiter.CeilingDB != -1 {
		t.Fatalf("%+v", tr)
	}
	d = run(t, d, `{"op":"delay","track":"t1","set":{"note":"1/8."}}`, `{"op":"eq","track":"t1","set":null}`)
	if d.Tracks[0].Delay.TimeMS != nil || *d.Tracks[0].Delay.Note != "1/8." || d.Tracks[0].EQ != nil {
		t.Fatal("delay sync or eq reset")
	}
	refusedWith(t, d, "note is one of", `{"op":"delay","track":"t1","set":{"note":"1/3"}}`)
	refusedWith(t, d, "ratio 1 to 20", `{"op":"compressor","track":"t1","set":{"ratio":40}}`)
	refusedWith(t, d, "gone", `{"op":"send","from":"nope","bus":"b1","set":{}}`)
}

func TestAutomationMasterSections(t *testing.T) {
	d := run(t, base(t),
		`{"op":"automation","track":"t1","lane":"volume","points":[{"t":0,"v":-3},{"t":2.0004,"v":-12}]}`,
		`{"op":"automation","track":"t1","lane":"pan","points":[{"t":1,"v":20}]}`,
		`{"op":"automation","track":"t1","lane":"pan","points":null}`,
		`{"op":"master","set":{"gain_db":-1,"lufs":-9,"limiter":{"ceiling_db":-2},"reference":{"take_id":"`+take+`"}}}`,
		`{"op":"section_add","section":{"name":"Chorus","at":48}}`,
		`{"op":"section_add","section":{"name":"Intro","at":0}}`,
		`{"op":"section","id":"s1","set":{"name":"Chorus 1"}}`,
		`{"op":"mix","set":{"bpm":96}}`)
	a := d.Tracks[0].Automation
	if len(a) != 1 || a["volume"][1].T != 2 {
		t.Fatalf("automation: %+v", a)
	}
	m := d.Master
	if m.GainDB != -1 || *m.LUFS != -9 || m.Limiter.CeilingDB != -2 || m.Reference.Strength != 70 || !m.Reference.Match {
		t.Fatalf("master: %+v", m)
	}
	if d.Sections[0].Name != "Intro" || d.Sections[1].ID != "s1" || d.Sections[1].Name != "Chorus 1" || *d.BPM != 96 {
		t.Fatalf("sections, mix: %+v", d)
	}
	if ids := TakeIDs(d); len(ids) != 1 || ids[0] != take {
		t.Fatal(ids)
	}
	d = run(t, d, `{"op":"master","set":{"lufs":null,"reference":null}}`, `{"op":"section_delete","id":"s2"}`)
	if d.Master.LUFS != nil || d.Master.Reference != nil || len(d.Sections) != 1 {
		t.Fatal("as mixed, no reference, section gone")
	}
	refusedWith(t, d, "points in time order", `{"op":"automation","track":"t1","lane":"volume","points":[{"t":2,"v":0},{"t":1,"v":0}]}`)
	refusedWith(t, d, "values are -100 to 100", `{"op":"automation","track":"t1","lane":"pan","points":[{"t":2,"v":200}]}`)
	refusedWith(t, d, "lufs is -14, -16 or -9", `{"op":"master","set":{"lufs":-20}}`)
	refusedWith(t, d, "take_id is required", `{"op":"master","set":{"reference":{"strength":10}}}`)
	refusedWith(t, d, "starts there already", `{"op":"section_add","section":{"name":"X","at":48}}`)
	refusedWith(t, d, "bpm is 20 to 300", `{"op":"mix","set":{"bpm":1000}}`)
}

func TestShape(t *testing.T) {
	for raw, want := range map[string]string{
		`{"op":"nope"}`:                                            `unknown op "nope"`,
		`{"op":"track_delete"}`:                                    "id is required",
		`{"op":"track_delete","id":"t1","x":1}`:                    "unknown field x",
		`{"op":"clip_delete","ids":[]}`:                            "ids must not be empty",
		`{"op":"track_move","id":"t1","by":2}`:                     "by must be -1 or 1",
		`{"op":"automation","track":"t1","lane":"eq","points":[]}`: "lane is volume, pan",
		`{"op":"clip_split","id":"c1","at":-1}`:                    "times are seconds",
	} {
		if got := Shape(op(t, raw)); !strings.Contains(got, want) {
			t.Errorf("%s: got %q, want %q", raw, got, want)
		}
	}
	if len(OpNames()) != len(opApply) {
		t.Fatal("every op has its apply")
	}
}

func TestDiffAndDescribe(t *testing.T) {
	a := base(t)
	b := run(t, a,
		`{"op":"track","id":"t2","set":{"gain_db":-4.5}}`,
		`{"op":"automation","track":"t1","lane":"volume","points":[{"t":2,"v":-9},{"t":4,"v":0}]}`,
		`{"op":"clip_add","track":"t2","clip":{"take_id":"`+take+`","at":0,"out":3}}`,
		`{"op":"master","set":{"lufs":-16}}`)
	diff := DiffDocs(a, b)
	if strings.Join(diff.Tracks.Changed, ",") != "t1,t2" || strings.Join(diff.Clips.Added, ",") != "c2" {
		t.Fatalf("%+v", diff)
	}
	if got := Describe(a, b); got != "Vocals volume automation 2 points; Drums volume 0.0 → −4.5 dB; added 1 clip; master to −16 LUFS" {
		t.Fatalf("got %q", got)
	}
	if Describe(a, a) != "no change" || PanText(-12) != "L12" || PanText(0) != "C" {
		t.Fatal("no change or pan")
	}
}
