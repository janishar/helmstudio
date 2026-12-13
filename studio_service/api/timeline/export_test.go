package timeline

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// TestExportRuns runs the built arguments through a local ffmpeg on two small generated clips and an image (skipped
// without ffmpeg): a conform export with dissolves (into a video and into an image), a gap, an image and an audio-track clip, then a copy export,
// each probed for its size, rate and length (the runner's check).
func TestExportRuns(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		if out, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("ffmpeg %s: %v\n%s", strings.Join(args, " "), err, out)
		}
	}
	clip := func(name string, freq int) string {
		path := filepath.Join(dir, name)
		run("-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=256x128:r=24:d=2", "-f", "lavfi",
			"-i", "sine=f="+strconv.Itoa(freq)+":d=2:r=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
			"-shortest", path)
		return path
	}
	a, b := clip("a.mp4", 440), clip("b.mp4", 660)
	img := filepath.Join(dir, "i.png")
	run("-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=200x100", "-frames:v", "1", img)
	files := map[string]string{"A": a, "B": b, "I": img}
	vt := func(sha string) *Stream {
		return &Stream{Container: "mp4", Codec: "h264", Profile: "High", Level: 12, PixFmt: "yuv420p", Width: 256, Height: 128,
			FrameRate: "24/1", TimeBase: "1/12288", Color: map[string]any{}, ExtradataSHA256: sha}
	}
	takes := map[string]Take{"A": {Kind: "video", DurationS: 2, HasAudio: true, Stream: vt("x")},
		"B": {Kind: "video", DurationS: 2, HasAudio: true, Stream: vt("x")}, "I": {Kind: "image"}}
	keys := map[string]string{"A": "u/o/a.mp4", "B": "u/o/b.mp4", "I": "u/o/i.png"}
	id := func(s string) *string { return &s }
	written := Doc{Target: Target{Width: 256, Height: 128, FPS: 24, SampleRate: 48000}, Tracks: []Track{{Kind: "video", Clips: []Clip{
		{ID: "a", TakeID: id("A"), In: new(0.0), Out: new(1.5)},
		{ID: "b", TakeID: id("B"), In: new(0.5), Out: new(1.75), TransitionIn: &Dissolve{"dissolve", 12}},
		{ID: "i", TakeID: id("I"), Hold: new(0.5), TransitionIn: &Dissolve{"dissolve", 6}}, // into an image: no source time
		{ID: "s", Hold: new(0.5)},
	}}, {Kind: "audio", Clips: []Clip{{ID: "m", TakeID: id("A"), In: new(0.0), Out: new(1.0), At: new(0.25), GainDB: new(-6.0)}}}}}
	doc, probs := Normalize(written, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	export := func(doc Doc, wantMode string) {
		t.Helper()
		byKey := map[string]string{}
		for take, key := range keys {
			byKey[key] = take
		}
		job, err := BuildExport(doc, takes, keys, ExportPlan(doc, takes, nil))
		if err != nil || job.Mode != wantMode {
			t.Fatalf("%v %s", err, job.Mode)
		}
		out := filepath.Join(dir, wantMode+".mp4")
		list := filepath.Join(dir, "list.txt")
		var lines []string
		for _, n := range job.Concat {
			lines = append(lines, "file '"+files[byKey[job.Inputs[n].Key]]+"'")
		}
		var args []string
		for _, arg := range job.Args {
			switch {
			case arg == "{venc}":
				args = append(args, "-c:v", "libx264", "-b:v", strconv.Itoa(job.VideoBitrate))
			case arg == "{out}":
				args = append(args, out)
			case arg == "{list}":
				args = append(args, list)
			case strings.HasPrefix(arg, "{in:"):
				n, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(arg, "{in:"), "}"))
				args = append(args, files[byKey[job.Inputs[n].Key]])
			default:
				args = append(args, arg)
			}
		}
		if len(lines) > 0 {
			if err := os.WriteFile(list, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		run(args...)
		probe, err := exec.Command("ffprobe", "-v", "error", "-count_frames", "-show_entries",
			"stream=codec_type,width,height,r_frame_rate,sample_rate,nb_read_frames", "-of", "csv=p=0", out).Output()
		if err != nil {
			t.Fatal(err)
		}
		got := string(probe)
		if !strings.Contains(got, probeSize+",24/1,"+strconv.Itoa(doc.Frames)) || !strings.Contains(got, "48000") {
			t.Fatalf("%s export: %s (want %d frames)", wantMode, got, doc.Frames)
		}
	}
	export(*doc, "conform")
	whole, probs := Normalize(Doc{Target: written.Target, Tracks: []Track{{Kind: "video", Clips: []Clip{
		{ID: "a", TakeID: id("A")}, {ID: "b", TakeID: id("B"), GainDB: new(3.0)}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	export(*whole, "copy")
	// 1.106: a V1 fade in and out, a crossfade that blends, one that dips, a fade out and ducking (music under a line)
	wav := func(name string, freq int) string {
		path := filepath.Join(dir, name)
		run("-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f="+strconv.Itoa(freq)+":d=2:r=48000", path)
		return path
	}
	files["M"], files["O"] = wav("m.wav", 220), wav("o.wav", 880)
	takes["M"] = Take{Kind: "audio", DurationS: 2, HasAudio: true, Sound: "music"}
	takes["O"] = Take{Kind: "audio", DurationS: 2, HasAudio: true, Sound: "voice"}
	keys["M"], keys["O"] = "u/o/m.wav", "u/o/o.wav"
	faded, probs := Normalize(Doc{Target: written.Target, Ducking: &Ducking{On: true, DB: new(-12.0)}, Tracks: []Track{
		{Kind: "video", Clips: []Clip{{ID: "a", TakeID: id("A"), FadeIn: new(0.25), FadeOut: new(0.5)}}},
		{Kind: "audio", Clips: []Clip{
			{ID: "m1", TakeID: id("M"), In: new(0.0), Out: new(0.5), At: new(0.0), FadeIn: new(0.125), Crossfade: new(0.25)},
			{ID: "m2", TakeID: id("M"), In: new(1.5), Out: new(2.0), At: new(0.5), Crossfade: new(0.25)}, // no sound past: a dip
			{ID: "m3", TakeID: id("M"), In: new(0.0), Out: new(0.5), At: new(1.0), FadeOut: new(0.25)}}},
		{Kind: "audio", Clips: []Clip{{ID: "vo", TakeID: id("O"), In: new(0.0), Out: new(0.5), At: new(0.75)}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	if dips := Dips(*faded, takes); len(dips) != 1 || !strings.HasPrefix(dips[0], "crossfade_dip: m2 ") {
		t.Fatal(dips)
	}
	job, _ := BuildExport(*faded, takes, keys, ExportPlan(*faded, takes, nil))
	graph := strings.Join(job.Args, " ")
	for _, want := range []string{"afade=t=in:st=0:d=0.25:curve=tri", "afade=t=out:st=1.5:d=0.5:curve=tri",
		"atrim=start=0:end=0.75", "afade=t=out:st=0.5:d=0.25:curve=tri", // m1 blends: 0.25 past its out, faded over it
		"afade=t=out:st=0.375:d=0.125:curve=tri", // m2 dips: its last half
		"volume=eval=frame:volume='pow(10,-12*clip(min((t-(0.45))/0.3,(1.55-t)/0.3),0,1)/20)'"} {
		if !strings.Contains(graph, want) {
			t.Errorf("the graph has no %s:\n%s", want, graph)
		}
	}
	export(*faded, "copy")
	// 1.113: a vertical sequence fit by crop, a fill clip (1.5 s of take over 1 s, into a dissolve that holds its last
	// frame), a clip's own fit_width and contain, an image fit_height, and a voice slowed to fill (0.5 s over 1.25 s)
	vert, probs := Normalize(Doc{Target: Target{Width: 128, Height: 256, FPS: 24, SampleRate: 48000, Fit: "crop"}, Tracks: []Track{
		{Kind: "video", Clips: []Clip{
			{ID: "f", TakeID: id("A"), In: new(0.0), Out: new(1.5), Hold: new(1.0), Speed: "fill"},
			{ID: "w", TakeID: id("B"), In: new(0.5), Out: new(1.0), Fit: "fit_width", TransitionIn: &Dissolve{"dissolve", 6}},
			{ID: "c", TakeID: id("A"), In: new(0.0), Out: new(0.5), Fit: "contain"},
			{ID: "i", TakeID: id("I"), Hold: new(0.5), Fit: "fit_height"}}},
		{Kind: "audio", Clips: []Clip{{ID: "vo", TakeID: id("O"), In: new(0.0), Out: new(0.5), At: new(0.25), Hold: new(1.25), Speed: "fill"}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	plan := ExportPlan(*vert, takes, nil)
	if !slices.Contains(plan.Reasons, Reason{Code: "speed", Clip: "f"}) {
		t.Fatal(plan.Reasons)
	}
	job, _ = BuildExport(*vert, takes, keys, plan)
	graph = strings.Join(job.Args, " ")
	for _, want := range []string{"trim=start=0:end=1.5,setpts=(PTS-STARTPTS)/1.5",
		"scale=128:256:force_original_aspect_ratio=increase:", "crop=128:256",
		"scale=128:-2:", `pad=128:max(ih\,256):-1:-1,crop=128:256`, "pad=128:256:-1:-1",
		"scale=-2:256:", `pad=max(iw\,128):256:-1:-1`,
		"fps=24/1,tpad=start_duration=0:stop_duration=0.125:start_mode=clone:stop_mode=clone",
		"atrim=start=0:end=0.5,asetpts=N/SR/TB,atempo=0.5,atempo=0.8,", "atrim=duration=1.25"} {
		if !strings.Contains(graph, want) {
			t.Errorf("the graph has no %s:\n%s", want, graph)
		}
	}
	probeSize = "128,256"
	export(*vert, "conform")
	probeSize = "256,128"
}

// probeSize is the size the export's probe wants.
var probeSize = "256,128"

func TestAtempo(t *testing.T) {
	for r, want := range map[float64]string{3: "atempo=2,atempo=1.5", 0.3: "atempo=0.5,atempo=0.6", 4: "atempo=2,atempo=2",
		0.25: "atempo=0.5,atempo=0.5", 1.2: "atempo=1.2"} {
		if got := strings.Join(Atempo(r), ","); got != want {
			t.Errorf("%v: %s, want %s", r, got, want)
		}
	}
}

// ducking under many lines stays a shallow expression (ffmpeg refuses one nested past about 100 deep)
func TestDuckExprShallow(t *testing.T) {
	spans := make([][2]float64, 1000)
	for i := range spans {
		spans[i] = [2]float64{float64(2 * i), float64(2*i + 1)}
	}
	depth, most := 0, 0
	for _, r := range duckExpr(-12, spans) {
		switch r {
		case '(':
			depth++
			most = max(most, depth)
		case ')':
			depth--
		}
	}
	if most > 40 {
		t.Fatalf("nested %d deep", most)
	}
}

// TestExportOff: an off V1 clip is laid as black of its length and reads no take, the dissolve into the next clip goes,
// an off audio clip is left out (API 1.115).
func TestExportOff(t *testing.T) {
	id := func(s string) *string { return &s }
	takes := map[string]Take{"A": {Kind: "video", DurationS: 2, HasAudio: true}, "B": {Kind: "video", DurationS: 2, HasAudio: true}}
	written := Doc{Target: Target{Width: 256, Height: 128, FPS: 24, SampleRate: 48000}, Tracks: []Track{{Kind: "video", Clips: []Clip{
		{ID: "a", TakeID: id("A"), In: new(0.0), Out: new(1.0)},
		{ID: "b", TakeID: id("B"), In: new(0.5), Out: new(1.5), Off: true},
		{ID: "c", TakeID: id("A"), In: new(0.5), Out: new(1.5), TransitionIn: &Dissolve{"dissolve", 6}},
	}}, {Kind: "audio", Clips: []Clip{{ID: "m", TakeID: id("B"), In: new(0.0), Out: new(1.0), At: new(0.0), Off: true}}}}}
	doc, probs := Normalize(written, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	job, err := BuildExport(*doc, takes, map[string]string{"A": "u/o/a.mp4", "B": "u/o/b.mp4"}, ExportPlan(*doc, takes, nil))
	if err != nil {
		t.Fatal(err)
	}
	all := strings.Join(job.Args, " ")
	if len(job.Inputs) != 1 || !strings.Contains(all, "color=c=black:s=256x128:r=24/1:d=1") || strings.Contains(all, "xfade") {
		t.Fatalf("inputs %v args %s", job.Inputs, all)
	}
}

// TestExportTailFade: a sound tail past the picture's end (1.132) fades out at the picture's end, not past it where
// the final atrim would cut the fade away (1.135).
func TestExportTailFade(t *testing.T) {
	id := func(s string) *string { return &s }
	takes := map[string]Take{"A": {Kind: "video", DurationS: 2, HasAudio: true}, "M": {Kind: "audio", DurationS: 3, HasAudio: true}}
	doc, probs := Normalize(Doc{Target: Target{Width: 256, Height: 128, FPS: 24, SampleRate: 48000}, Tracks: []Track{
		{Kind: "video", Clips: []Clip{{ID: "a", TakeID: id("A"), In: new(0.0), Out: new(1.0)}}},
		{Kind: "audio", Clips: []Clip{{ID: "m", TakeID: id("M"), In: new(0.0), Out: new(3.0), At: new(0.0), FadeOut: new(0.75)}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	job, err := BuildExport(*doc, takes, map[string]string{"A": "u/o/a.mp4", "M": "u/o/m.wav"}, ExportPlan(*doc, takes, nil))
	if err != nil {
		t.Fatal(err)
	}
	if all := strings.Join(job.Args, " "); !strings.Contains(all, "afade=t=out:st=0.25:d=0.75:curve=tri") || strings.Contains(all, "st=2.25") {
		t.Fatalf("the tail's fade is not at the picture's end:\n%s", all)
	}
}

// TestExportSettingsRuns (1.140, plan 61): an In–out at 30 fps, 720p and 44.1 kHz, and a ProRes master, built from
// their settings and run through a local ffmpeg (skipped without it), each probed as the runner verifies it; (1.142)
// an H.264 re-encode and a stream copy into a .mov, probed for the QuickTime brand.
func TestExportSettingsRuns(t *testing.T) {
	var s ExportSettings // null is not absent: the sequence's rate over the preset's 30
	if err := json.Unmarshal([]byte(`{"preset":"reel","fps":null}`), &s); err != nil || s.Check() != "" {
		t.Fatal(err, s.Check())
	}
	if r, err := ResolveExport(&s, Doc{Target: Target{Width: 720, Height: 1280, FPS: 24, SampleRate: 48000}, Frames: 24}); err != nil ||
		r.FPS != nil || r.Output.FPS != 24 || r.Output.Width != 1080 {
		t.Fatalf("%v %+v", err, r)
	}
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		if out, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("ffmpeg %s: %v\n%s", strings.Join(args, " "), err, out)
		}
	}
	src := filepath.Join(dir, "a.mp4")
	run("-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=256x128:r=24:d=2", "-f", "lavfi",
		"-i", "sine=f=440:d=2:r=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src)
	id := func(s string) *string { return &s }
	takes := map[string]Take{"A": {Kind: "video", DurationS: 2, HasAudio: true, Stream: &Stream{Container: "mp4",
		Codec: "h264", Profile: "High", Level: 12, PixFmt: "yuv420p", Width: 256, Height: 128, FrameRate: "24/1",
		TimeBase: "1/12288", Color: map[string]any{}, ExtradataSHA256: "x"}}}
	doc, probs := Normalize(Doc{Target: Target{Width: 256, Height: 128, FPS: 24, SampleRate: 48000}, Tracks: []Track{{Kind: "video",
		Clips: []Clip{{ID: "a", TakeID: id("A")}, {ID: "b", TakeID: id("A"), In: new(0.5), Out: new(1.5)}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	whole, probs := Normalize(Doc{Target: doc.Target, Tracks: []Track{{Kind: "video",
		Clips: []Clip{{ID: "a", TakeID: id("A")}, {ID: "b", TakeID: id("A")}}}}}, takes, nil)
	if probs != nil {
		t.Fatal(probs)
	}
	list := filepath.Join(dir, "list.txt")
	if err := os.WriteFile(list, []byte("file '"+src+"'\nfile '"+src+"'\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		settings, venc, want, ext string
		copy                      bool
	}{
		{`{"size":"720p","fps":30,"range":{"in":0.5,"out":1.5},"audio":{"sample_rate":44100,"kbps":128}}`, "libx264",
			"h264,video,1280,640,yuv420p,30/1,30\naac,audio,44100,0/0,", "mp4", false},
		{`{"preset":"prores_master"}`, "prores_ks", "prores,video,256,128,yuv422p10le,24/1,72\naac,audio,48000,0/0,", "mov", false},
		{`{"container":"mov","quality":"high"}`, "libx264", "h264,video,256,128,yuv420p,24/1,72\naac,audio,48000,0/0,", "mov", false},
		{`{"container":"mov"}`, "libx264", "h264,video,256,128,yuv420p,24/1,96\naac,audio,48000,0/0,", "mov", true},
	} {
		var s ExportSettings
		if err := json.Unmarshal([]byte(c.settings), &s); err != nil {
			t.Fatal(err)
		}
		d, mode := *doc, "conform"
		if c.copy {
			d, mode = *whole, "copy"
		}
		r, err := ResolveExport(&s, d)
		if err != nil || r.Container != c.ext {
			t.Fatal(err, r.Container)
		}
		job, err := BuildExport(d, takes, map[string]string{"A": "u/o/a.mp4"}, ExportPlan(d, takes, &r))
		if err != nil || job.Mode != mode || job.Frames != r.Output.Frames || job.VideoCodec != r.Video || job.Container != c.ext {
			t.Fatalf("%v %+v", err, job)
		}
		out := filepath.Join(dir, "export."+c.ext)
		var args []string
		for _, arg := range job.Args {
			switch {
			case arg == "{venc}" && c.venc == "prores_ks":
				args = append(args, "-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0")
			case arg == "{venc}":
				args = append(args, "-c:v", c.venc, "-b:v", strconv.Itoa(job.VideoBitrate))
			case arg == "{out}":
				args = append(args, out)
			case arg == "{list}":
				args = append(args, list)
			case strings.HasPrefix(arg, "{in:"):
				args = append(args, src)
			default:
				args = append(args, arg)
			}
		}
		run(args...)
		probe, err := exec.Command("ffprobe", "-v", "error", "-count_frames", "-show_entries",
			"stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate,nb_read_frames", "-of", "csv=p=0", out).Output()
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.TrimSpace(string(probe)); !strings.HasPrefix(got, c.want) {
			t.Fatalf("%s: %s\nwant %s", c.settings, got, c.want)
		}
		brand, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "format_tags=major_brand", "-of", "csv=p=0", out).Output()
		if want := map[string]string{"mov": "qt", "mp4": "isom"}[c.ext]; err != nil || strings.TrimSpace(string(brand)) != want {
			t.Fatalf("%s: brand %q, want %s (%v)", c.settings, brand, want, err)
		}
	}
}

// TestExportFill (1.168, Slow-mo): a slowed clip with a ready fill version reads its picture from the version 1:1 (no
// retime) and its sound from the take, retimed; the export has the clip's frames and sound (ffmpeg, skipped without).
func TestExportFill(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		if out, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("ffmpeg %s: %v\n%s", strings.Join(args, " "), err, out)
		}
	}
	a, f := filepath.Join(dir, "a.mp4"), filepath.Join(dir, "f.mp4")
	run("-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=256x128:r=24:d=2", "-f", "lavfi", "-i",
		"sine=f=440:d=2:r=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", a)
	run("-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=256x128:r=24:d=2", "-frames:v", "48", "-c:v", "libx264",
		"-pix_fmt", "yuv420p", f)
	id := func(s string) *string { return &s }
	takes := map[string]Take{"A": {Kind: "video", DurationS: 2, HasAudio: true}, "F": {Kind: "video", DurationS: 2}}
	written := Doc{Target: Target{Width: 256, Height: 128, FPS: 24, SampleRate: 48000}, Tracks: []Track{{Kind: "video",
		Clips: []Clip{{ID: "a", TakeID: id("A"), In: new(0.0), Out: new(1.0), Hold: new(2.0), Speed: "fill", Frames: "rife"}}}}}
	doc, probs := Normalize(written, takes, nil)
	if probs != nil || doc.Tracks[0].Clips[0].Frames != "rife" {
		t.Fatal(probs)
	}
	plan := ExportPlan(*doc, takes, nil)
	plan.Fills = map[string]string{"a": "F"}
	job, err := BuildExport(*doc, takes, map[string]string{"A": "u/o/a.mp4", "F": "u/o/f.mp4"}, plan)
	all := strings.Join(job.Args, " ")
	if err != nil || len(job.Inputs) != 2 || !strings.Contains(all, "[1:v:0]trim=start=0:end=2") || strings.Contains(all, "setpts=(PTS-STARTPTS)/") {
		t.Fatalf("%v inputs %v args %s", err, job.Inputs, all)
	}
	files := map[string]string{"u/o/a.mp4": a, "u/o/f.mp4": f}
	out := filepath.Join(dir, "out.mp4")
	var args []string
	for _, arg := range job.Args {
		switch {
		case arg == "{venc}":
			args = append(args, "-c:v", "libx264")
		case arg == "{out}":
			args = append(args, out)
		case strings.HasPrefix(arg, "{in:"):
			n, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(arg, "{in:"), "}"))
			args = append(args, files[job.Inputs[n].Key])
		default:
			args = append(args, arg)
		}
	}
	run(args...)
	probe, err := exec.Command("ffprobe", "-v", "error", "-count_frames", "-show_entries", "stream=codec_type,nb_read_frames",
		"-of", "csv=p=0", out).Output()
	if err != nil || !strings.Contains(string(probe), "video,48") || !strings.Contains(string(probe), "audio") {
		t.Fatalf("%v %s", err, probe)
	}
}

// 1.171 (plan 82): the fit scales with lanczos (accurate_rnd, bitexact and the colour matrix kept), a light luma
// unsharp right after the scale only on a picture made bigger by its fit; a bake's FitSteps stays bicubic.
func TestPictureStepsLanczos(t *testing.T) {
	tg := Target{Width: 1920, Height: 1080}
	steps := func(fit string, w, h int) string {
		return strings.Join(pictureSteps(tg, fit, "24/1", &Stream{Width: w, Height: h, Color: map[string]any{"space": "bt709"}}), ",")
	}
	up := steps("contain", 960, 544)
	if !strings.Contains(up, "flags=lanczos+accurate_rnd+bitexact:in_color_matrix=bt709:in_range=tv:out_color_matrix=bt709") ||
		!strings.Contains(up, ":out_range=tv,unsharp=5:5:0.6:5:5:0,pad=1920:1080") {
		t.Fatal(up)
	}
	for _, same := range []string{steps("contain", 3840, 2160), steps("contain", 1920, 1080), steps("crop", 1920, 1200),
		strings.Join(pictureSteps(tg, "contain", "24/1", nil), ",")} {
		if strings.Contains(same, "unsharp") || !strings.Contains(same, "flags=lanczos") {
			t.Fatal(same)
		}
	}
	if !strings.Contains(steps("crop", 1920, 1000), "unsharp") || !strings.Contains(steps("fit_width", 960, 1080), "unsharp") {
		t.Fatal("crop covers, fit_width scales to the width")
	}
	if got := strings.Join(FitSteps("crop", 1920, 1080), ","); !strings.Contains(got, "flags=bicubic") || strings.Contains(got, "unsharp") {
		t.Fatal(got)
	}
}
