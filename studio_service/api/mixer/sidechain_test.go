package mixer

import (
	"bytes"
	"encoding/binary"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// keyed is base with a clip on Drums (t2) and a group G (b2).
func keyed(t *testing.T) Doc {
	return run(t, base(t), `{"op":"clip_add","track":"t2","clip":{"take_id":"`+take2+`","at":0,"out":4}}`,
		`{"op":"bus_add","bus":{"kind":"group","name":"G"}}`)
}

// TestKeyRules: a compressor's key (API 1.174): not itself, a track or a group, no loop through outputs and keys, the
// source's delete drops it, the summaries.
func TestKeyRules(t *testing.T) {
	d := keyed(t)
	refusedWith(t, d, "Vocals can't key itself.", `{"op":"compressor","track":"t1","set":{"key":"t1"}}`)
	refusedWith(t, d, "No track or group zz.", `{"op":"compressor","track":"t1","set":{"key":"zz"}}`)
	refusedWith(t, d, "No track or group b1.", `{"op":"compressor","track":"t1","set":{"key":"b1"}}`) // an FX bus
	// a group keying a track inside it, either way round
	refusedWith(t, d, "That makes a loop: G keys Vocals.", `{"op":"route","tracks":["t1"],"to":"b2"}`,
		`{"op":"compressor","track":"t1","set":{"key":"b2"}}`)
	refusedWith(t, d, "That makes a loop: G keys Vocals.", `{"op":"compressor","track":"t1","set":{"key":"b2"}}`,
		`{"op":"route","tracks":["t1"],"to":"b2"}`)
	// two strips keying each other
	refusedWith(t, d, "That makes a loop: Drums keys Vocals.", `{"op":"compressor","track":"t1","set":{"key":"t2"}}`,
		`{"op":"compressor","track":"t2","set":{"key":"t1"}}`)
	// a track keying the group it is in is no loop
	in := run(t, d, `{"op":"route","tracks":["t1"],"to":"b2"}`, `{"op":"compressor","track":"b2","set":{"key":"t1"}}`)
	if s := Describe(d, in); !strings.Contains(s, "G compressor keyed by Vocals") {
		t.Fatal(s)
	}

	d = run(t, d, `{"op":"compressor","track":"t1","set":{}}`)
	k := run(t, d, `{"op":"compressor","track":"t1","set":{"key":"t2"}}`)
	if s := Describe(d, k); s != "Vocals compressor keyed by Drums" {
		t.Fatal(s)
	}
	if off := run(t, k, `{"op":"compressor","track":"t1","set":{"key":null}}`); Describe(k, off) != "Vocals compressor key off" ||
		off.Tracks[0].Compressor.Key != nil {
		t.Fatal(Describe(k, off))
	}
	gone := run(t, k, `{"op":"track_delete","id":"t2"}`)
	if s := Describe(k, gone); gone.Tracks[0].Compressor.Key != nil || s != "Vocals key off (Drums deleted); removed Drums; removed 1 clip" {
		t.Fatal(s)
	}
	g := run(t, d, `{"op":"compressor","track":"t1","set":{"key":"b2"}}`, `{"op":"bus_delete","id":"b2"}`)
	if g.Tracks[0].Compressor.Key != nil {
		t.Fatal("key kept")
	}
}

// TestKeyRender: the source's pre tap splits once more per key, the keyed compressor is sidechaincompress on its
// chain split around it; a source solo hides is still built (to anullsink); a muted one leaves the makeup.
func TestKeyRender(t *testing.T) {
	d := run(t, keyed(t), `{"op":"compressor","track":"t1","set":{"key":"t2"}}`, `{"op":"send","from":"t2","bus":"b1","set":{"pre":true}}`)
	r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	g := graphOf(r.Outputs[0])
	for _, want := range []string{"[t0c0]apad=whole_len=518640[t0z];[t0z][t1y0]sidechaincompress=threshold=0.125893:ratio=3:attack=3:" +
		"release=250:makeup=1:knee=8:link=maximum:detection=peak[t0s];", "[t1s]asplit=3[t1m][t1k0][t1y0];"} {
		if !strings.Contains(g, want) {
			t.Fatalf("%s\nwant %s", g, want)
		}
	}
	// solo hides the source: its chain is still built, into anullsink
	solo := run(t, d, `{"op":"track","id":"t1","set":{"solo":true}}`)
	r, _ = BuildRender(solo, RenderOptions{Mode: "mix", Inputs: inputs})
	want := "[0:a:0]atrim=start=0:end=10,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[t0c0];" +
		"[t0c0]apad=whole_len=480000[t0z];" +
		"[t0z][t1y0]sidechaincompress=threshold=0.125893:ratio=3:attack=3:release=250:makeup=1:knee=8:link=maximum:detection=peak[t0s];" +
		"[t0s]anull[t0o];" +
		"[1:a:0]atrim=start=0:end=4,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[t1c0];" +
		"[t1c0]apad=whole_len=480000[t1s];[t1s]asplit=2[t1m][t1y0];[t1m]anull[t1o];[t1o]anullsink;" +
		"[t0o]amix=inputs=1:normalize=0:duration=longest,atrim=end_sample=480000[out]"
	if g := graphOf(r.Outputs[0]); g != want {
		t.Fatalf("got\n%s\nwant\n%s", g, want)
	}
	if reads := solo.Reads("mix"); len(reads) != 2 || len(solo.Rendered("mix")) != 1 {
		t.Fatal(reads)
	}
	// a group key hidden by solo: its tracks and itself built, the group into anullsink
	grp := run(t, keyed(t), `{"op":"route","tracks":["t2"],"to":"b2"}`, `{"op":"compressor","track":"t1","set":{"key":"b2"}}`,
		`{"op":"track","id":"t1","set":{"solo":true}}`)
	r, _ = BuildRender(grp, RenderOptions{Mode: "mix", Inputs: inputs})
	if g := graphOf(r.Outputs[0]); !strings.Contains(g, "[t1o]amix=inputs=1:normalize=0:duration=longest[g1s];[g1s]asplit=2[g1m][g1y0];") ||
		!strings.Contains(g, "[g1o]anullsink") || !strings.Contains(g, "[t0z][g1y0]sidechaincompress") {
		t.Fatal(g)
	}
	// a muted source keys nothing: the makeup only
	muted := run(t, d, `{"op":"track","id":"t2","set":{"mute":true}}`, `{"op":"compressor","track":"t1","set":{"makeup_db":3}}`)
	r, _ = BuildRender(muted, RenderOptions{Mode: "mix", Inputs: inputs})
	if g := graphOf(r.Outputs[0]); !strings.Contains(g, "[t0c0]apad=whole_len=480000,volume=3dB[t0s]") || strings.Contains(g, "t1") {
		t.Fatal(g)
	}
}

// TestKeyNull renders a strip keyed by an identical copy of itself (solo hides the copy) and the same strip on its own
// acompressor through a local ffmpeg (skipped without it): sidechaincompress and acompressor are one compressor, so
// the two WAVs are the same samples.
func TestKeyNull(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "a.wav")
	if out, err := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
		"aevalsrc=0.9*sin(2*PI*220*t)*(0.55+0.45*sin(2*PI*3*t)):s=48000:d=2", src).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	clip := `{"op":"clip_add","track":"%s","clip":{"take_id":"` + take + `","at":0,"out":2}}`
	plain := run(t, Empty(), `{"op":"track_add","track":{"name":"A"}}`, strings.Replace(clip, "%s", "t1", 1),
		`{"op":"compressor","track":"t1","set":{"threshold_db":-30,"ratio":4,"makeup_db":2}}`)
	key := run(t, plain, `{"op":"track_add","track":{"name":"Copy"}}`, strings.Replace(clip, "%s", "t2", 1),
		`{"op":"compressor","track":"t1","set":{"key":"t2"}}`, `{"op":"track","id":"t1","set":{"solo":true}}`)
	samples := func(d Doc, name string) []int16 {
		r, err := BuildRender(d, RenderOptions{Mode: "mix", Inputs: map[string]int{take: 0}})
		if err != nil {
			t.Fatal(err)
		}
		out := filepath.Join(dir, name+".wav")
		var args []string
		for _, a := range r.Outputs[0].Args {
			switch a {
			case "{in:0}":
				a = src
			case "{out}":
				a = out
			}
			args = append(args, a)
		}
		if b, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", name, err, b)
		}
		data, _ := os.ReadFile(out)
		i := bytes.Index(data, []byte("data"))
		pcm := make([]int16, (len(data)-i-8)/2)
		_ = binary.Read(bytes.NewReader(data[i+8:]), binary.LittleEndian, pcm)
		return pcm
	}
	a, b := samples(plain, "plain"), samples(key, "key")
	if len(a) != len(b) || len(a) != 2*2*SampleRate {
		t.Fatalf("lengths %d %d", len(a), len(b))
	}
	worst, at := 0, 0
	for i := range a {
		if d := int(a[i]) - int(b[i]); d*d > worst*worst {
			worst, at = max(d, -d), i
		}
	}
	if worst != 0 {
		t.Fatalf("not bit for bit: %d LSB at sample %s", worst, strconv.Itoa(at))
	}
}
