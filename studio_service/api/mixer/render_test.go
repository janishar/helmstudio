package mixer

import (
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

const take2 = "1c9d7c1e-2f3a-4b5c-8d6e-7f8091a2b3c5"

// full is a mix with every effect on: Vocals (t1: two clips of one take, fades, EQ, compressor, ping-pong delay with
// a mix lane, limiter, volume and pan lanes, reverb send with a lane), Drums (t2: panned, a 1/8 delay), a muted Bass
// (t3), and a master with a reference.
func full(t *testing.T) Doc {
	return run(t, base(t),
		`{"op":"clip_trim","id":"c1","out":1}`,
		`{"op":"clip","id":"c1","set":{"gain_db":-3,"fade_in":0.1,"fade_out":0.2}}`,
		`{"op":"clip_add","track":"t1","clip":{"take_id":"`+take+`","at":1.5,"in":0.5,"out":1.5}}`,
		`{"op":"eq","track":"t1","band":1,"band_set":{"db":3}}`,
		`{"op":"eq","track":"t1","band":2,"band_set":{"db":-2}}`,
		`{"op":"bus","id":"b1","set":{"effect":{"room":"hall"}}}`,
		`{"op":"compressor","track":"t1","set":{}}`,
		`{"op":"delay","track":"t1","set":{"time_ms":250,"ping_pong":true}}`,
		`{"op":"limiter","track":"t1","set":{}}`,
		`{"op":"send","from":"t1","bus":"b1","set":{}}`,
		`{"op":"automation","track":"t1","lane":"volume","points":[{"t":0,"v":-6},{"t":2,"v":0}]}`,
		`{"op":"automation","track":"t1","lane":"pan","points":[{"t":0,"v":-100},{"t":2,"v":100}]}`,
		`{"op":"automation","track":"t1","lane":"send:b1","points":[{"t":0,"v":-30},{"t":1,"v":-12}]}`,
		`{"op":"automation","track":"t1","lane":"delay","points":[{"t":0,"v":0},{"t":2,"v":50}]}`,
		`{"op":"clip_add","track":"t2","clip":{"take_id":"`+take2+`","at":0.25,"out":2}}`,
		`{"op":"track","id":"t2","set":{"pan":50,"gain_db":-2}}`,
		`{"op":"delay","track":"t2","set":{"feedback":0}}`,
		`{"op":"track_add","track":{"name":"Bass"}}`,
		`{"op":"clip_add","track":"t3","clip":{"take_id":"`+take2+`","at":0,"out":1}}`,
		`{"op":"track","id":"t3","set":{"mute":true}}`,
		`{"op":"master","set":{"gain_db":-1,"reference":{"take_id":"`+take2+`","strength":70,"match":true}}}`)
}

var inputs = map[string]int{take: 0, take2: 1}

// TestRenderGolden pins the graph of a one-clip mix and its master.
func TestRenderGolden(t *testing.T) {
	d := run(t, base(t), `{"op":"clip","id":"c1","set":{"fade_in":0.5}}`, `{"op":"track","id":"t1","set":{"gain_db":-3,"pan":-50}}`)
	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	want := "[0:a:0]atrim=start=0:end=10,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
		"afade=t=in:st=0:d=0.5:curve=tri[t0c0];" +
		"[t0c0]apad=whole_len=480000[t0s];" +
		"[t0s]volume=-3dB,pan=stereo|c0=1*c0+0.707107*c1|c1=0*c0+0.707107*c1[t0o];" +
		"[t0o]amix=inputs=1:normalize=0:duration=longest,atrim=end_sample=480000[out]"
	if g := graphOf(r.Outputs[0]); g != want || r.Seconds != 10 || len(r.Outputs) != 1 || r.Loudness != nil {
		t.Fatalf("got\n%s\nwant\n%s\n%+v", g, want, r)
	}
	if a := strings.Join(r.Outputs[0].Args, " "); !strings.HasPrefix(a, "-hide_banner -nostdin -loglevel error -y -nostats -i {in:0} -filter_complex ") ||
		!strings.HasSuffix(a, " -map [out] -map_metadata -1 -c:a pcm_s16le -ar 48000 -ac 2 -f wav {out}") {
		t.Fatal(a)
	}
	r, _ = BuildRender(d, RenderOptions{Mode: "master", Inputs: inputs})
	want = "[t0o]amix=inputs=1:normalize=0:duration=longest,{loudness}," +
		"alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true," +
		"alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true,atrim=end_sample=480000[out]"
	if g := graphOf(r.Outputs[0]); !strings.HasSuffix(g, want) || *r.Loudness.LUFS != -14 || r.Match != nil {
		t.Fatalf("%s %+v", g, r)
	}
	lufs := -9.0
	if r, _ = BuildRender(d, RenderOptions{Mode: "master", LUFS: &lufs, Inputs: inputs}); *r.Loudness.LUFS != -9 {
		t.Fatal(r.Loudness)
	}
	// alpha.13 row 7: lufs null, no loudness step; the limiters stay
	r, _ = BuildRender(d, RenderOptions{Mode: "master", NoTarget: true, Inputs: inputs})
	if g := graphOf(r.Outputs[0]); strings.Contains(g, "{loudness}") || !strings.Contains(g, "alimiter") || r.Loudness != nil {
		t.Fatalf("%s %+v", g, r)
	}
}

// TestEchoesStop: no echo later than aecho's 90 s (a quarter at 20 bpm, feedback 90 %).
func TestEchoesStop(t *testing.T) {
	bpm, note := 20.0, "1/4"
	step, decays := Doc{BPM: &bpm}.echoes(&Delay{On: true, Note: &note, Feedback: 90})
	if step != 3 || len(decays) != 30 || float64(len(decays))*step > MaxEcho {
		t.Fatal(step, len(decays))
	}
}

// TestRenderEffects pins each effect's filter.
func TestRenderEffects(t *testing.T) {
	d := full(t)
	r, err := BuildRender(d, RenderOptions{Mode: "master", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	g := graphOf(r.Outputs[0])
	for _, want := range []string{
		"[0:a:0]atrim=start=0:end=1,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=-3dB," +
			"afade=t=in:st=0:d=0.1:curve=tri,afade=t=out:st=0.8:d=0.2:curve=tri[t0c0]",
		"[0:a:0]atrim=start=0.5:end=1.5,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=delays=72000S:all=1[t0c1]",
		"[t0c0][t0c1]amix=inputs=2:normalize=0:duration=longest,apad=whole_len=",
		"lowshelf=f=120:t=s:w=1:g=3,equalizer=f=1200:t=q:w=1:g=-2,acompressor=threshold=0.125893:ratio=3:attack=3:release=250:makeup=1:knee=8:link=maximum:detection=peak[t0s]",
		"[t0s]asplit=2[t0d][t0w]", "[t0w]pan=mono|c0=0.5*c0+0.5*c1,asplit=2[t0wl][t0wr]",
		"[t0wl]aecho=0:1:250|750|1250|1750:1|0.1225|0.015006|0.001838[t0el]",
		"[t0wr]aecho=0:1:500|1000|1500:0.35|0.042875|0.005252[t0er]",
		"[t0el][t0er]join=inputs=2:channel_layout=stereo,volume=eval=frame:volume='((0+25*clip(t-0,0,2)))/100'[t0x]",
		"[t0d]volume=eval=frame:volume='1-((0+25*clip(t-0,0,2)))/100'[t0y]",
		"[t0e]alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true,volume=eval=frame:volume='pow(10,((-6+3*clip(t-0,0,2)))/20)'[t0f]",
		"[t0L1]volume=eval=frame:volume='st(0,((-100+100*clip(t-0,0,2)))/100);if(lte(ld(0),0),1,cos(ld(0)*PI/2))'[t0a]",
		"[t0p]anull,asplit=2[t0o][t0r]", "[t0r]volume=eval=frame:volume='pow(10,((-30+18*clip(t-0,0,1)))/20)'[t0v]",
		"[1:a:0]atrim=start=0:end=2,", "adelay=delays=12000S:all=1[t1c0]",
		"[t1s]asplit=2[t1d][t1w]", "[t1w]aecho=0:1:250:1,volume=0.2[t1x]", "[t1d]volume=0.8[t1y]",
		"[t1e]volume=-2dB,pan=stereo|c0=0.707107*c0+0*c1|c1=0.707107*c0+1*c1[t1o]",
		"aevalsrc=exprs='if(lt(t,0.02),0,(2*random(0)-1)*exp(-6.907755*(t-0.02)/2.5))|if(lt(t,0.02),0,(2*random(0)-1+0*random(0))*exp(-6.907755*(t-0.02)/2.5))':s=48000:d=2.52[ir]",
		"[t0v][ir]afir=irnorm=2:irfmt=input[rev]",
		"[t0o][t1o][rev]amix=inputs=3:normalize=0:duration=longest,volume=-1dB,{match},{loudness}," +
			"alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true,alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true," +
			"atrim=end_sample=240960[out]",
	} {
		if !strings.Contains(g, want) {
			t.Errorf("missing %s\nin %s", want, g)
		}
	}
	if strings.Contains(g, "t2") { // Bass is muted
		t.Error("a muted track plays")
	}
	// the length: the last clip's end (2.5 s, Vocals) plus the hall (2.52 s) or the delay's last echo (7 × 0.25 s)
	if r.Seconds != 5.02 || r.Match == nil || r.Match.Reference != 1 || r.Match.Strength != 0.7 || r.Loudness.LUFS == nil {
		t.Fatalf("%+v %+v", r, r.Match)
	}
	s, _ := BuildRender(d, RenderOptions{Mode: "stems", Inputs: inputs})
	if len(s.Outputs) != 2 || s.Outputs[0].Name != "t1" || s.Outputs[1].Name != "t2" || s.Loudness != nil {
		t.Fatalf("%+v", s.Outputs)
	}
	if g := graphOf(s.Outputs[0]); !strings.Contains(g, "[t0o][rev]amix=inputs=2") || strings.Contains(graphOf(s.Outputs[1]), "afir") {
		t.Fatal(g)
	}
	// solo: only the soloed track; nothing audible is refused
	solo := run(t, d, `{"op":"track","id":"t2","set":{"solo":true}}`)
	if r, _ := BuildRender(solo, RenderOptions{Mode: "mix", Inputs: inputs}); strings.Contains(graphOf(r.Outputs[0]), "[t0o]") {
		t.Fatal("a track plays under another's solo")
	}
	// off: silent in a mix and in stems, and not a solo
	off := run(t, d, `{"op":"track","id":"t1","set":{"off":true}}`)
	if got := off.Rendered("mix"); len(got) != 1 || off.Tracks[got[0]].ID != "t2" {
		t.Fatalf("mix %v", got)
	}
	if got := off.Rendered("stems"); len(got) != 1 || off.Tracks[got[0]].ID != "t2" {
		t.Fatalf("stems %v", got)
	}
	if off2 := run(t, off, `{"op":"track","id":"t1","set":{"solo":true}}`); !off2.Audible(off2.Tracks[1]) {
		t.Fatal("an off track's solo silences the others")
	}
	if _, err := BuildRender(Empty(), RenderOptions{Mode: "mix"}); err == nil {
		t.Fatal("an empty mix renders")
	}
}

func TestLane(t *testing.T) {
	pts := []Point{{0, -6}, {2, 0}, {3, 0}, {4, -12}}
	if e := laneExpr(pts); e != "(-6+(3*clip(t-0,0,2)+-12*clip(t-3,0,1)))" {
		t.Fatal(e)
	}
	for _, c := range [][2]float64{{-1, -6}, {1, -3}, {2.5, 0}, {3.5, -6}, {9, -12}} {
		if v := LaneAt(pts, c[0]); v != c[1] {
			t.Errorf("at %g: %g", c[0], v)
		}
	}
	if a, b, c, e := panGains(0); a != 1 || b != 0 || c != 1 || e != 0 {
		t.Fatal(a, b, c, e)
	}
}

func graphOf(o Output) string {
	for i, a := range o.Args {
		if a == "-filter_complex" {
			return o.Args[i+1]
		}
	}
	return ""
}

// TestRenderRuns runs the full mix's master, mix and a stem through a local ffmpeg on two generated tones (skipped
// without ffmpeg), {match} and {loudness} filled as the runner fills them, each output a 48 kHz stereo WAV of the
// render's length.
func TestRenderRuns(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	files := []string{filepath.Join(dir, "a.wav"), filepath.Join(dir, "b.wav")}
	for i, src := range []string{"sine=f=440:d=3:r=44100", "anoisesrc=d=3:c=pink:r=48000:a=0.3"} {
		if out, err := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", src, files[i]).CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, out)
		}
	}
	// API 1.158: the bus mix too (groups, a pre send, delay and chorus buses, the master's EQ), its group's stem; with
	// lanes on every bus too (plan 68 phase 3)
	for _, x := range []struct {
		d    Doc
		mode string
		o    int
	}{{full(t), "master", 0}, {full(t), "mix", 0}, {full(t), "stems", 0}, {buses(t), "master", 0}, {buses(t), "mix", 0},
		{buses(t), "stems", 1}, {busLanes(t), "mix", 0}, {busLanes(t), "stems", 1}} {
		mode := x.mode
		r, err := BuildRender(x.d, RenderOptions{Mode: mode, Inputs: inputs})
		if err != nil {
			t.Fatal(err)
		}
		o := r.Outputs[x.o]
		out := filepath.Join(dir, mode+".wav")
		var args []string
		for _, a := range o.Args {
			switch {
			case strings.HasPrefix(a, "{in:"):
				n, _ := strconv.Atoi(strings.Trim(a, "{in:}"))
				a = files[n]
			case a == "{out}":
				a = out
			default:
				a = strings.ReplaceAll(a, "{match}", "firequalizer=gain_entry='entry(100,2);entry(1000,0);entry(8000,-3)',stereotools=slev=1.2")
				a = strings.ReplaceAll(a, "{loudness}", "volume=2.5dB")
			}
			args = append(args, a)
		}
		if b, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", mode, err, b)
		}
		probe, err := exec.Command(strings.TrimSuffix(ffmpeg, "ffmpeg")+"ffprobe", "-v", "error", "-show_entries",
			"stream=sample_rate,channels:format=duration", "-of", "json", out).Output()
		if err != nil {
			t.Fatal(err)
		}
		var p struct {
			Streams []struct {
				SampleRate string `json:"sample_rate"`
				Channels   int    `json:"channels"`
			} `json:"streams"`
			Format struct {
				Duration string `json:"duration"`
			} `json:"format"`
		}
		_ = json.Unmarshal(probe, &p)
		dur, _ := strconv.ParseFloat(p.Format.Duration, 64)
		if len(p.Streams) != 1 || p.Streams[0].SampleRate != "48000" || p.Streams[0].Channels != 2 || math.Abs(dur-r.Seconds) > 0.001 {
			t.Fatalf("%s: %s, want %g s", mode, probe, r.Seconds)
		}
		// never silent, never over full scale after the master's limiter
		vol, _ := exec.Command(ffmpeg, "-hide_banner", "-i", out, "-af", "volumedetect", "-f", "null", "-").CombinedOutput()
		m := regexp.MustCompile(`max_volume: (-?[\d.]+) dB`).FindSubmatch(vol)
		if m == nil {
			t.Fatalf("%s: %s", mode, vol)
		}
		peak, _ := strconv.ParseFloat(string(m[1]), 64)
		if peak < -40 || mode == "master" && peak > -0.9 {
			t.Fatalf("%s: peak %g dB", mode, peak)
		}
	}
	_ = os.Remove(files[0])
}

// TestFrame reads the full mix at 0.05 s: Vocals in its fade in (gain -3, the volume lane at -5.85, the fade -6 dB),
// panned hard left by its lane, its sends; Drums not yet playing; the master's loudness from Vocals' take alone.
func TestFrame(t *testing.T) {
	d := run(t, full(t), `{"op":"section_add","section":{"name":"Intro","at":0}}`)
	f := FrameAt(d, 0.05, map[string]float64{take: -20})
	v, dr, bass := f.Tracks[0], f.Tracks[1], f.Tracks[2]
	if *f.Section != "Intro" || *v.Clip != "c1" || *v.OffsetS != 0.05 || *v.LevelDB != -14.9 || v.Pan != -95 ||
		v.Sends["b1"] != -29.1 || *v.DelayMix != 1.3 || *v.LUFS != -34.9 || !v.Audible {
		t.Fatalf("%+v", v)
	}
	if dr.Clip != nil || dr.LevelDB != nil || bass.Audible || *f.Master.LUFS != -35.9 || *f.Master.Target != -14 {
		t.Fatalf("%+v %+v %+v", dr, bass, f.Master)
	}
}
