package mixer

import (
	"strings"
	"testing"
)

// buses is base plus Bass (t3), an Echo delay bus (b2), a Wide chorus (b3), groups Drums (b4: Drums and Bass) inside
// Band (b5), Vocals' pre send to Echo, Drums' send to Wide, Band's to Reverb, a band of the master's EQ.
func buses(t *testing.T) Doc {
	return run(t, base(t),
		`{"op":"track_add","track":{"name":"Bass"}}`,
		`{"op":"clip_add","track":"t2","clip":{"take_id":"`+take2+`","at":0,"out":2}}`,
		`{"op":"clip_add","track":"t3","clip":{"take_id":"`+take2+`","at":0.5,"out":1}}`,
		`{"op":"bus_add","bus":{"kind":"fx","name":"Echo","effect":{"type":"delay","note":"1/8","feedback":50}}}`,
		`{"op":"bus_add","bus":{"kind":"fx","name":"Wide","effect":{"type":"chorus"}}}`,
		`{"op":"bus_add","bus":{"kind":"group","name":"Drums"}}`,
		`{"op":"bus_add","bus":{"kind":"group","name":"Band"}}`,
		`{"op":"route","tracks":["t2","t3"],"to":"b4"}`,
		`{"op":"route","tracks":["b4"],"to":"b5"}`,
		`{"op":"send","from":"t1","bus":"b2","set":{"pre":true}}`,
		`{"op":"send","from":"t2","bus":"b3","set":{"send_db":-12}}`,
		`{"op":"send","from":"b5","bus":"b1","set":{}}`,
		`{"op":"bus","id":"b5","set":{"gain_db":-3,"pan":20}}`,
		`{"op":"compressor","track":"b5","set":{}}`,
		`{"op":"eq","track":"master","band":5,"band_set":{"on":true,"db":-3,"hz":350}}`)
}

func TestBusOps(t *testing.T) {
	d := buses(t)
	if len(d.Buses) != 5 || d.Buses[1].Name != "Echo" || *d.Buses[1].Effect.Note != "1/8" || *d.Buses[1].Effect.Feedback != 50 ||
		*d.Buses[1].Effect.PingPong || *d.Buses[2].Effect.RateHz != 0.8 || *d.Tracks[1].Out != "b4" ||
		*d.Buses[3].Out != "b5" || !d.Tracks[0].Sends["b2"].Pre || d.Master.EQ.Bands[4].Hz != 350 {
		t.Fatalf("%+v", d.Buses)
	}
	refusedWith(t, d, "A mix has at most 4 FX buses.", `{"op":"bus_add","bus":{"kind":"fx"}}`,
		`{"op":"bus_add","bus":{"kind":"fx"}}`)
	refusedWith(t, d, "A mix has at most 4 groups.", `{"op":"bus_add","bus":{"kind":"group"}}`,
		`{"op":"bus_add","bus":{"kind":"group"}}`, `{"op":"bus_add","bus":{"kind":"group"}}`)
	refusedWith(t, d, "That makes a loop: Drums feeds Band.", `{"op":"route","tracks":["b5"],"to":"b4"}`)
	refusedWith(t, d, "A group can't feed itself.", `{"op":"route","tracks":["b4"],"to":"b4"}`)
	refusedWith(t, d, "An FX bus goes to the master.", `{"op":"route","tracks":["b1"],"to":"b4"}`)
	refusedWith(t, d, "That group is gone.", `{"op":"route","tracks":["t1"],"to":"b1"}`)
	refusedWith(t, d, "That FX bus is gone.", `{"op":"send","from":"t1","bus":"b4","set":{}}`)
	refusedWith(t, d, "Sends are a track's or a group's.", `{"op":"send","from":"b1","bus":"b2","set":{}}`)
	refusedWith(t, d, "Echo is a delay: no Size lane.", `{"op":"automation","track":"b2","lane":"fx:size","points":[{"t":0,"v":100}]}`)
	refusedWith(t, d, "Echo has no compressor.", `{"op":"compressor","track":"b2","set":{}}`)
	refusedWith(t, d, "a group's, not an FX bus's", `{"op":"bus","id":"b1","set":{"pan":10}}`)
	refusedWith(t, d, "a chorus has no room", `{"op":"bus","id":"b3","set":{"effect":{"room":"hall"}}}`)
	refusedWith(t, d, "values are 1 to 2000", `{"op":"automation","track":"b2","lane":"fx:time","points":[{"t":0,"v":0}]}`)
	refusedWith(t, d, "send:b4 is not an FX bus", `{"op":"automation","track":"t1","lane":"send:b4","points":[{"t":0,"v":-6}]}`)
	refusedWith(t, d, "band is 1 to 8", `{"op":"eq","track":"t1","band":9,"band_set":{}}`)
	refusedWith(t, d, "band 1: q is 0.1 to 18", `{"op":"eq","track":"t1","band":1,"band_set":{"q":40}}`)

	// another effect drops its own lanes; a time lane on a delay is kept until then
	e := run(t, d, `{"op":"automation","track":"b2","lane":"fx:time","points":[{"t":0,"v":250},{"t":2,"v":500}]}`)
	if len(e.Buses[1].Automation["fx:time"]) != 2 {
		t.Fatal("time lane")
	}
	e = run(t, e, `{"op":"bus","id":"b2","set":{"effect":{"type":"chorus","depth":60}}}`)
	if x := e.Buses[1]; x.Effect.Type != "chorus" || *x.Effect.Depth != 60 || x.Effect.Note != nil || x.Automation != nil {
		t.Fatalf("%+v", x)
	}
	// delete a group: its tracks and groups go to its own out; delete an FX bus: its sends and send lanes go
	g := run(t, d, `{"op":"bus_delete","id":"b4"}`)
	if *g.Tracks[1].Out != "b5" || *g.Tracks[2].Out != "b5" {
		t.Fatal("group delete")
	}
	f := run(t, d, `{"op":"automation","track":"t1","lane":"send:b2","points":[{"t":0,"v":-6}]}`, `{"op":"bus_delete","id":"b2"}`)
	if f.Tracks[0].Sends != nil || f.Tracks[0].Automation != nil {
		t.Fatalf("%+v", f.Tracks[0])
	}
	// route back to the master; reset an EQ to the new bands
	r := run(t, d, `{"op":"route","tracks":["t2"],"to":null}`, `{"op":"eq","track":"master","reset":true}`)
	if r.Tracks[1].Out != nil || r.Master.EQ.Bands[4].On {
		t.Fatal("route null, reset")
	}
	// a loop in a whole document is refused too
	bad := d.Clone()
	b5 := "b4"
	bad.Buses[4].Out = &b5
	if why := Check(bad); !strings.Contains(why, "feeds itself") {
		t.Fatal(why)
	}
	if got := Describe(base(t), run(t, base(t),
		`{"op":"bus_add","bus":{"kind":"fx","name":"Wide","effect":{"type":"chorus"}}}`,
		`{"op":"bus_add","bus":{"kind":"group","name":"Drums"}}`,
		`{"op":"route","tracks":["t2"],"to":"b3"}`,
		`{"op":"send","from":"t1","bus":"b1","set":{"pre":true}}`,
		`{"op":"eq","track":"t1","band":5,"band_set":{"on":true,"hz":350,"db":-3}}`)); got !=
		"Vocals EQ band 5 Bell 350 Hz −3 dB; Vocals send to Reverb −18.0 dB pre-fader; Drums → Drums; New FX bus Wide (Chorus); New group Drums" {
		t.Fatal(got)
	}
}

// TestAudibleBuses: a muted group silences what goes through it, a soloed group solos it, FX returns are solo-safe.
func TestAudibleBuses(t *testing.T) {
	d := buses(t)
	m := run(t, d, `{"op":"bus","id":"b5","set":{"mute":true}}`)
	if m.Audible(m.Tracks[1]) || !m.Audible(m.Tracks[0]) || m.BusAudible(m.Buses[3]) {
		t.Fatal("group mute")
	}
	s := run(t, d, `{"op":"bus","id":"b4","set":{"solo":true}}`)
	if s.Audible(s.Tracks[0]) || !s.Audible(s.Tracks[1]) || !s.Audible(s.Tracks[2]) || !s.BusAudible(s.Buses[0]) {
		t.Fatal("group solo")
	}
	if got := s.Stems(); len(got) != 2 || got[0].ID != "t1" || got[1].ID != "b5" || len(got[1].Tracks) != 2 {
		t.Fatalf("stems ignore solo, one per group: %+v", got)
	}
}

// TestRenderBuses pins the bus graph: groups children first, a pre send, a delay and a chorus bus, the master's EQ.
func TestRenderBuses(t *testing.T) {
	d := buses(t)
	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	g := graphOf(r.Outputs[0])
	for _, want := range []string{
		"[t0s]asplit=2[t0m][t0k0]", "[t0k0]volume=-18dB[t0h0]", "[t0m]anull[t0o]",
		"[t1s]anull,asplit=2[t1o][t1r]", "[t1r]volume=-12dB[t1v]", "[t2s]anull[t2o]",
		"[t1o][t2o]amix=inputs=2:normalize=0:duration=longest[g3s]", "[g3s]anull[g3o]",
		"[g3o]amix=inputs=1:normalize=0:duration=longest,acompressor=",
		"[g4s]volume=-3dB,pan=stereo|c0=0.951057*c0+0*c1|c1=0.309017*c0+1*c1,asplit=2[g4o][g4r]", "[g4r]volume=-18dB[g4v]",
		"[g4v][ir]afir=irnorm=2:irfmt=input[rev]",
		"[t0h0]aecho=0:1:250|500|750|1000|1250|1500|1750|2000|2250|2500:1|0.5|0.25|0.125|0.0625|0.03125|0.015625|0.007812|0.003906|0.001953[x1x]",
		"[x1x]anull[rev1]",
		"[t1v]channelsplit=channel_layout=stereo[x2L][x2R]", "[x2L]adelay=delays=20:all=1,vibrato=f=0.8:d=0.4[x2a]",
		"[x2R]adelay=delays=645:all=1,vibrato=f=0.8:d=0.4,atrim=start=0.625,asetpts=PTS-STARTPTS[x2b]",
		"[t0o][g4o][rev][rev1][rev2]amix=inputs=5:normalize=0:duration=longest,equalizer=f=350:t=q:w=1:g=-3,atrim=end_sample=",
	} {
		if !strings.Contains(g, want) {
			t.Errorf("missing %s\nin %s", want, g)
		}
	}
	// the length: Vocals' 10 s plus the delay bus's last echo (10 × 0.25 s)
	if r.Seconds != 12.5 {
		t.Fatal(r.Seconds)
	}
	s, _ := BuildRender(d, RenderOptions{Mode: "stems", Inputs: inputs})
	if len(s.Outputs) != 2 || s.Outputs[0].Name != "t1" || s.Outputs[1].Name != "b5" ||
		!strings.Contains(graphOf(s.Outputs[1]), "[g4o][rev][rev1]amix=inputs=3") || strings.Contains(graphOf(s.Outputs[0]), "[t1") {
		t.Fatalf("%s\n%s", graphOf(s.Outputs[0]), graphOf(s.Outputs[1]))
	}
	// a muted FX bus is not rendered, nor sends to it; an FX bus no one sends to neither
	m := run(t, d, `{"op":"bus","id":"b3","set":{"mute":true}}`)
	if r, _ := BuildRender(m, RenderOptions{Mode: "mix", Inputs: inputs}); strings.Contains(graphOf(r.Outputs[0]), "vibrato") ||
		strings.Contains(graphOf(r.Outputs[0]), "[t1r]") {
		t.Fatal(graphOf(r.Outputs[0]))
	}
}

// TestEQSlope: a cut's slope 48 renders four biquads (three Butterworth, its Q on the last); 12 is stored absent.
func TestEQSlope(t *testing.T) {
	d := run(t, base(t), `{"op":"eq","track":"t1","band":4,"band_set":{"on":true,"hz":80,"q":2,"slope":48}}`,
		`{"op":"eq","track":"t1","band":8,"band_set":{"on":true,"hz":14000,"slope":48}}`)
	got := strings.Join(eqSteps(d.Tracks[0].EQ), ",")
	want := "highpass=f=80:p=2:t=q:w=0.707,highpass=f=80:p=2:t=q:w=0.707,highpass=f=80:p=2:t=q:w=0.707," +
		"highpass=f=80:p=2:t=q:w=2,lowpass=f=14000:p=2:t=q:w=0.707,lowpass=f=14000:p=2:t=q:w=0.707," +
		"lowpass=f=14000:p=2:t=q:w=0.707,lowpass=f=14000:p=2:t=q:w=0.707"
	if got != want {
		t.Fatal(got)
	}
	if got := Describe(base(t), run(t, base(t), `{"op":"eq","track":"t1","band":4,"band_set":{"on":true,"slope":48}}`)); got !=
		"Vocals EQ band 4 Low cut 30 Hz 48 dB/oct" {
		t.Fatal(got)
	}
	e := run(t, d, `{"op":"eq","track":"t1","band":4,"band_set":{"slope":12}}`)
	if e.Tracks[0].EQ.Bands[3].Slope != 0 || strings.Count(strings.Join(eqSteps(e.Tracks[0].EQ), ","), "highpass") != 1 {
		t.Fatalf("%+v", e.Tracks[0].EQ.Bands[3])
	}
	// a bell keeps a slope it had as a cut, and ignores it
	b := run(t, d, `{"op":"eq","track":"t1","band":4,"band_set":{"type":"bell","db":3}}`)
	if got := eqSteps(b.Tracks[0].EQ); got[0] != "equalizer=f=80:t=q:w=2:g=3" {
		t.Fatal(got)
	}
	refusedWith(t, d, "band 4: slope is 12 or 48", `{"op":"eq","track":"t1","band":4,"band_set":{"slope":24}}`)
}
