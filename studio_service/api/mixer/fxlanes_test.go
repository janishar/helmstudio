package mixer

import (
	"encoding/binary"
	"fmt"
	"math"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// busLanes are buses with lanes: the group Band's pan and send, the reverb's volume, Size and Mix, the delay's Time
// and Feedback, the chorus's Rate and Depth.
func busLanes(t *testing.T) Doc {
	return run(t, buses(t),
		`{"op":"automation","track":"b5","lane":"pan","points":[{"t":0,"v":-50},{"t":2,"v":50}]}`,
		`{"op":"automation","track":"b5","lane":"send:b1","points":[{"t":0,"v":-30},{"t":1,"v":-6}]}`,
		`{"op":"automation","track":"b1","lane":"volume","points":[{"t":0,"v":-6},{"t":4,"v":0}]}`,
		`{"op":"automation","track":"b1","lane":"fx:size","points":[{"t":0,"v":50},{"t":2,"v":200}]}`,
		`{"op":"automation","track":"b1","lane":"fx:mix","points":[{"t":0,"v":100},{"t":3,"v":40}]}`,
		`{"op":"automation","track":"b2","lane":"fx:time","points":[{"t":0,"v":250},{"t":1.5,"v":400}]}`,
		`{"op":"automation","track":"b2","lane":"fx:feedback","points":[{"t":0,"v":20},{"t":4,"v":60}]}`,
		`{"op":"automation","track":"b3","lane":"fx:rate","points":[{"t":0,"v":0.5},{"t":1,"v":2}]}`,
		`{"op":"automation","track":"b3","lane":"fx:depth","points":[{"t":2,"v":40},{"t":2.5,"v":80}]}`)
}

// TestBusLanesGraph pins the lanes on buses (plan 68 phase 3): a group's pan and send lanes, an FX bus's volume lane,
// and each effect's own lanes; the tail follows a lane's highest Size, Time and Feedback.
func TestBusLanesGraph(t *testing.T) {
	r, err := BuildRender(busLanes(t), RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	g := graphOf(r.Outputs[0])
	for _, want := range []string{
		// the group: pan lane, then its post send's lane
		"[g4L1]volume=eval=frame:volume='st(0,((-50+50*clip(t-0,0,2)))/100);",
		"[g4r]volume=eval=frame:volume='pow(10,((-30+24*clip(t-0,0,1)))/20)'[g4v]",
		// reverb: two impulses (50 % and 200 % of the room's 0.8 s), blended by Size; Mix ramps; the volume lane after
		":d=0.405[ir]", ":d=1.605[irh]",
		"[x0w0][ir]afir=irnorm=2:irfmt=input,volume=eval=frame:volume='1-clip((((50+75*clip(t-0,0,2)))-50)/150,0,1)'[x0l]",
		"[x0w1][irh]afir=irnorm=2:irfmt=input,volume=eval=frame:volume='clip((((50+75*clip(t-0,0,2)))-50)/150,0,1)'[x0h]",
		"[x0v]volume=eval=frame:volume='((100+-20*clip(t-0,0,3)))/100'[x0x]",
		"[x0y][x0x]amix=inputs=2:normalize=0:duration=longest,volume=eval=frame:volume='pow(10,((-6+1.5*clip(t-0,0,4)))/20)'[rev]",
		// delay: cut at 1.5 s, a tap each at feedback(t)^n
		"[t0h0]asplit=2[x1q0][x1q1]", "[x1q0]volume=eval=frame:volume='lt(t,1.5)'[x1t0g]",
		"[x1q1]volume=eval=frame:volume='gte(t,1.5)'[x1t1g]",
		"[x1t0n0]adelay=delays=12000S:all=1[x1t0o0]",
		"[x1t0n1]adelay=delays=24000S:all=1,volume=eval=frame:volume='pow(((20+10*clip(t-0,0,4)))/100,1)'[x1t0o1]",
		"[x1t1n0]adelay=delays=19200S:all=1[x1t1o0]", "[x1t0x][x1t1x]amix=inputs=2",
		// chorus: cut at 1 s (rate), 2, 2.25 and 2.5 s (depth); the right voice half a cycle on
		"[x2L]asplit=5[x2L0][x2L1][x2L2][x2L3][x2L4]",
		"[x2L0]atrim=start_sample=0:end_sample=48480,asetpts=PTS-STARTPTS,adelay=delays=960S:all=1,vibrato=f=0.5:d=0.4,atrim=start_sample=0,asetpts=PTS-STARTPTS,afade=t=out:st=1:d=0.01[x2vL0]",
		"[x2R0]atrim=start_sample=0:end_sample=48480,asetpts=PTS-STARTPTS,adelay=delays=48960S:all=1,vibrato=f=0.5:d=0.4,atrim=start_sample=48000,",
		"vibrato=f=2:d=0.5,", "vibrato=f=2:d=0.7,", "vibrato=f=2:d=0.8,",
		"afade=t=in:st=0.05:d=0.01,afade=t=out:st=1.05:d=0.01,adelay=delays=45600S:all=1[x2vL1]",
		"[x2a][x2b]join=inputs=2:channel_layout=stereo[rev2]",
	} {
		if !strings.Contains(g, want) {
			t.Errorf("missing %s\nin %s", want, g)
		}
	}
	// the tail: the delay's 400 ms at 60 % (14 echoes, 5.6 s) over the hall at 200 %
	if r.Seconds != 15.6 {
		t.Fatal(r.Seconds)
	}
}

// TestBusLanesNull: lanes that hold one value render what the effect's own value renders, through a local ffmpeg
// (skipped without it): the chorus cut at its points (its LFO carried across the cuts), the delay cut by Time and in
// taps by Feedback, the reverb's Mix and Size lanes; each within -60 dB of the plain effect.
func TestBusLanesNull(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	files := []string{filepath.Join(dir, "a.wav"), filepath.Join(dir, "b.wav")}
	for i, src := range []string{"anoisesrc=d=3:c=pink:r=48000:a=0.3", "sine=f=440:d=3"} {
		if out, err := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", src, files[i]).CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, out)
		}
	}
	samples := func(d Doc) []float32 {
		r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
		if err != nil {
			t.Fatal(err)
		}
		var args []string
		for _, a := range r.Outputs[0].Args {
			switch {
			case strings.HasPrefix(a, "{in:"):
				n, _ := strconv.Atoi(strings.Trim(a, "{in:}"))
				a = files[n]
			case a == "{out}":
				a = "-"
			case a == "pcm_s16le":
				a = "pcm_f32le"
			case a == "wav":
				a = "f32le"
			}
			args = append(args, a)
		}
		b, err := exec.Command(ffmpeg, args...).Output()
		if x, ok := err.(*exec.ExitError); ok {
			t.Fatalf("%v %s", err, x.Stderr)
		}
		out := make([]float32, len(b)/4)
		for i := range out {
			out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[i*4:]))
		}
		return out
	}
	for _, c := range []struct {
		name, effect string
		lanes        []string
	}{
		{"chorus", `{"type":"chorus","rate_hz":1.25,"depth":60}`, []string{
			`{"op":"automation","track":"b2","lane":"fx:rate","points":[{"t":0,"v":1.25},{"t":0.77,"v":1.25},{"t":1.9,"v":1.25}]}`,
			`{"op":"automation","track":"b2","lane":"fx:depth","points":[{"t":0.4,"v":60},{"t":2.3,"v":60}]}`}},
		{"delay", `{"type":"delay","time_ms":180,"feedback":45,"ping_pong":true}`, []string{
			`{"op":"automation","track":"b2","lane":"fx:time","points":[{"t":0,"v":180},{"t":1.1,"v":180}]}`,
			`{"op":"automation","track":"b2","lane":"fx:feedback","points":[{"t":0,"v":45},{"t":2,"v":45}]}`}},
		{"reverb", `{"type":"reverb","room":"plate","size":120,"mix":70}`, []string{
			`{"op":"automation","track":"b2","lane":"fx:size","points":[{"t":0,"v":120},{"t":1,"v":120}]}`,
			`{"op":"automation","track":"b2","lane":"fx:mix","points":[{"t":0,"v":70},{"t":2,"v":70}]}`}},
	} {
		plain := run(t, base(t), `{"op":"bus_add","bus":{"kind":"fx","effect":`+c.effect+`}}`,
			`{"op":"send","from":"t1","bus":"b2","set":{"send_db":0,"pre":true}}`, `{"op":"track","id":"t1","set":{"gain_db":-60}}`)
		a, b := samples(plain), samples(run(t, plain, c.lanes...))
		if len(a) != len(b) || len(a) == 0 {
			t.Fatalf("%s: %d and %d samples", c.name, len(a), len(b))
		}
		peak, diff := 0.0, 0.0
		for i := range a {
			peak, diff = max(peak, math.Abs(float64(a[i]))), max(diff, math.Abs(float64(a[i]-b[i])))
		}
		if r := 20 * math.Log10(diff/peak+1e-12); peak < 0.01 || r > -60 {
			t.Errorf("%s: off by %.1f dB of its peak %.3f", c.name, r, peak)
		}
	}
}

// TestReviewFixes (plan 68 review): a Time lane holds at most 16 points; a strip with a pan lane and 4 post sends has
// no label twice in its graph; an old mix's "master" id is renamed; a solo under a muted group silences nothing else;
// mix_frame's track level counts its groups' faders.
func TestReviewFixes(t *testing.T) {
	d := busLanes(t)
	var pts []string
	for k := range 17 {
		pts = append(pts, fmt.Sprintf(`{"t":%d,"v":%d}`, k, 100+k))
	}
	refusedWith(t, d, "buses[1]: automation fx:time has at most 16 points",
		`{"op":"automation","track":"b2","lane":"fx:time","points":[`+strings.Join(pts, ",")+`]}`)

	d = run(t, d, `{"op":"bus_add","bus":{"kind":"fx","name":"Room"}}`,
		`{"op":"send","from":"b5","bus":"b2","set":{}}`, `{"op":"send","from":"b5","bus":"b3","set":{}}`,
		`{"op":"send","from":"b5","bus":"b6","set":{}}`)
	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	count := map[string]int{} // a pad links one output to one input: a label at most twice
	for _, l := range regexp.MustCompile(`\[([^\]:]+)\]`).FindAllStringSubmatch(graphOf(r.Outputs[0]), -1) {
		if count[l[1]]++; count[l[1]] == 3 {
			t.Errorf("label %s used twice", l[1])
		}
	}

	old := []byte(`{"tracks":[{"id":"master","name":"A","gain_db":0,"pan":0,"mute":false,"solo":false,"clips":[{"id":"master","take_id":"` + take2 + `","at":0,"in":0,"out":1}]}],"sections":[{"id":"master","name":"S","at":0}],"master":{"gain_db":0}}`)
	up, changed, err := Upgrade(old)
	if err != nil || !changed || strings.Contains(string(up), `"id":"master"`) {
		t.Fatalf("%v %s", err, up)
	}

	d = run(t, buses(t), `{"op":"bus","id":"b5","set":{"mute":true}}`, `{"op":"track","id":"t2","set":{"solo":true}}`)
	if d.soloing() || !d.Audible(d.Tracks[0]) {
		t.Fatal("a solo under a muted group silenced the mix")
	}

	d = buses(t)
	f := FrameAt(d, 0.1, map[string]float64{take2: -20})
	if f.Tracks[1].LevelDB == nil || *f.Tracks[1].LevelDB != -3 { // t2 at 0 dB through Drums (0) and Band (-3)
		t.Fatalf("%+v", f.Tracks[1])
	}
}
