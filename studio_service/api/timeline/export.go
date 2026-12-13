package timeline

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
)

// The export's ffmpeg arguments: one filter graph, ported from the old studio's internal/timeline Build and
// EncodeArgs (contracts/README.md, Timeline: export). Placeholders the runner fills: {in:<n>} = inputs[n]'s local
// path, {list} = the concat list it writes from Concat, {out} = the output file, {venc} = its video encoder's
// arguments.

// MediaInput is one object a media job reads (cmd.media.job inputs).
type MediaInput struct {
	Key  string `json:"key"`
	Kind string `json:"kind"` // video | image | (1.32) audio
}

// ExportTarget is cmd.media.job's export.target.
type ExportTarget struct {
	Width      int     `json:"width"`
	Height     int     `json:"height"`
	FPS        float64 `json:"fps"`
	Rate       string  `json:"rate"`
	SampleRate int     `json:"sample_rate"`
}

// Expect is a copy plan's stream facts of one video input.
type Expect struct {
	Input  int    `json:"input"`
	Stream Stream `json:"stream"`
}

// ExportJob is what an export command carries besides its kind and output prefix.
type ExportJob struct {
	Inputs       []MediaInput
	Mode         string // copy | conform
	Target       ExportTarget
	Frames       int
	Samples      int
	VideoBitrate int
	VideoCodec   string // 1.140: with settings (h264, hevc, prores); "" = h264
	Container    string // 1.142: with settings (mp4, mov); "" = mp4
	Args         []string
	Concat       []int    // copy only
	Expect       []Expect // copy only
	ConformArgs  []string // copy only
}

// BuildExport builds the export of a normalized document. keys: take id → its object key (every take the document
// names). The plan decides the mode; a copy plan also carries the conform arguments to fall back to. With the plan's
// settings (1.140) the graph is built on the output's size and sample rate, then cut to In–out and set to its rate.
func BuildExport(doc Doc, takes map[string]Take, keys map[string]string, plan Plan) (ExportJob, error) {
	g := NewGrid(doc.Target)
	doc = withoutOff(doc, takes, g)
	o := ExportOutput{FPS: doc.Target.FPS, Frames: doc.Frames, SampleRate: doc.Target.SampleRate, VideoCodec: "h264",
		AudioBitrate: 192000, VideoBitrate: plan.Bitrate, End: doc.Frames}
	if st := plan.Settings; st != nil {
		o = st.Output
		doc.Target.Width, doc.Target.Height, doc.Target.SampleRate = o.Width, o.Height, o.SampleRate
	}
	og := NewGrid(Target{FPS: o.FPS, SampleRate: o.SampleRate})
	job := ExportJob{Mode: "conform", Frames: o.Frames, VideoBitrate: o.VideoBitrate, Inputs: []MediaInput{}, // [] not null: a sequence of empty slots reads nothing
		Target: ExportTarget{doc.Target.Width, doc.Target.Height, o.FPS, og.RateString(), o.SampleRate}}
	if plan.Settings != nil {
		job.VideoCodec, job.Container = o.VideoCodec, o.Container
	}
	if doc.Frames < 1 || len(doc.Tracks[0].Clips) == 0 {
		return job, errors.New("the sequence is empty")
	}
	job.Samples = Rnd(float64(o.Frames) * float64(o.SampleRate) * float64(og.den) / float64(og.num))
	x := exportOut{o: o, rate: og.RateString(), ranged: plan.Settings != nil && plan.Settings.Range != nil, fills: map[string]string{}}
	index := map[string]int{}
	for _, t := range doc.Tracks {
		for _, c := range t.Clips {
			tid := c.Take()
			if tid == "" {
				continue
			}
			if _, done := index[tid]; done {
				continue
			}
			key, ok := keys[tid]
			tk, known := takes[tid]
			if !ok || !known {
				return job, fmt.Errorf("clip %s is offline", c.ID)
			}
			index[tid] = len(job.Inputs)
			job.Inputs = append(job.Inputs, MediaInput{Key: key, Kind: tk.Kind})
		}
	}
	for _, c := range doc.Tracks[0].Clips { // 1.168: a fill version, read beside its original (whose sound plays)
		f, ok := plan.Fills[c.ID]
		if !ok || !c.fill() {
			continue
		}
		key, ok := keys[f]
		if _, known := takes[f]; !ok || !known {
			continue
		}
		if _, done := index[f]; !done {
			index[f] = len(job.Inputs)
			job.Inputs = append(job.Inputs, MediaInput{Key: key, Kind: "video"})
		}
		x.fills[c.ID] = f
	}
	conform := buildArgs(doc, takes, index, g, false, x)
	if !plan.StreamCopy {
		job.Args = conform
		return job, nil
	}
	job.Mode, job.ConformArgs, job.Args = "copy", conform, buildArgs(doc, takes, index, g, true, x)
	for _, c := range doc.Tracks[0].Clips {
		n := index[c.Take()]
		job.Concat = append(job.Concat, n)
		if s := takes[c.Take()].Stream; s != nil && !hasExpect(job.Expect, n) {
			job.Expect = append(job.Expect, Expect{Input: n, Stream: *s})
		}
	}
	return job, nil
}

// withoutOff is doc as the export lays it (1.115, Turn off): an off V1 clip an empty slot of its length (black and
// silence; its dissolve and the next clip's into it go: cuts), an off audio-track clip left out.
func withoutOff(doc Doc, takes map[string]Take, g Grid) Doc {
	d := doc.Clone()
	v1 := d.Tracks[0].Clips
	for i, c := range v1 {
		if !c.Off {
			continue
		}
		v1[i] = Clip{ID: c.ID, Hold: new(g.S(Len(c, Kind(c, takes), g, false))), At: c.At, GainDB: new(0.0),
			Mute: new(false), Alternatives: []string{}}
		if i+1 < len(v1) {
			v1[i+1].TransitionIn = nil
		}
	}
	for ti := 1; ti < len(d.Tracks); ti++ {
		d.Tracks[ti].Clips = slices.DeleteFunc(d.Tracks[ti].Clips, func(c Clip) bool { return c.Off })
	}
	return d
}

func hasExpect(list []Expect, n int) bool {
	for _, e := range list {
		if e.Input == n {
			return true
		}
	}
	return false
}

// span is where the export reads a clip from (a dissolve widens it by half on each side) and the dissolve it ends;
// a fill clip (1.113) is timed by its hold like an image, head and tail its held first and last frames.
type span struct{ start, end, fadeOut, head, tail float64 }

// exportOut is what buildArgs puts the sequence's graph into (1.140): the output, its rate, and whether In–out cuts it.
type exportOut struct {
	o      ExportOutput
	rate   string
	ranged bool
	fills  map[string]string // 1.168: a slowed clip's fill version
}

// buildArgs is the whole argument list: copy = the picture through the concat demuxer, conform = re-encoded.
func buildArgs(doc Doc, takes map[string]Take, index map[string]int, g Grid, copyMode bool, x exportOut) []string {
	tg, v1 := doc.Target, doc.Tracks[0]
	rate, dur := g.RateString(), secs(g.S(doc.Frames))
	args := []string{"-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-fflags", "+bitexact", "-progress", "pipe:1", "-nostats"}
	next := 0
	if copyMode {
		args = append(args, "-f", "concat", "-safe", "0", "-i", "{list}")
		next = 1
	}
	spans := make([]span, len(v1.Clips))
	for i, c := range v1.Clips {
		if c.In != nil && !c.fill() {
			spans[i] = span{start: *c.In, end: *c.Out}
		} else {
			spans[i] = span{end: val(c.Hold)}
		}
	}
	for i, c := range v1.Clips {
		if i == 0 || c.TransitionIn == nil {
			continue
		}
		half := g.S(c.TransitionIn.Frames / 2)
		switch {
		case c.fill(): // 1.113: its first frame held
			spans[i].end += half
			spans[i].head = half
		case c.In != nil:
			spans[i].start = max(0, spans[i].start-half) // a video's incoming handle (Normalize checked it)
		default:
			spans[i].end += half // an image or a slot has no source time: it holds half a dissolve longer
		}
		spans[i-1].end += half
		if v1.Clips[i-1].fill() {
			spans[i-1].tail = half
		}
		spans[i-1].fadeOut = g.S(c.TransitionIn.Frames)
	}
	var chains, vlabels []string
	type sound struct {
		input             int
		start, end, at    float64
		gain, fadeIn, out float64
		// 1.106: its own fades in chain seconds ([inSt, inSt+inD), [outSt, outSt+outD)) and whether music ducks
		inSt, inD, outSt, outD float64
		music                  bool
		// 1.113: a fill clip's rate and its length on the sequence (0: end − start)
		rate, length float64
	}
	var sounds []sound
	for i, c := range v1.Clips {
		kind, label := Kind(c, takes), "v"+strconv.Itoa(i)
		length := spans[i].end - spans[i].start
		var steps []string
		switch {
		case kind == "slot": // black, no sound
			steps = []string{fmt.Sprintf("color=c=black:s=%dx%d:r=%s:d=%s", tg.Width, tg.Height, rate, secs(length))}
		case kind == "image":
			args = append(args, "-loop", "1", "-framerate", rate, "-t", secs(length), "-i", in(index[c.Take()]))
			steps = []string{fmt.Sprintf("[%d:v:0]trim=duration=%s", next, secs(length))}
			next++
		case c.fill(): // 1.113: in..out retimed to its hold (setpts), the dissolve handles its held ends (tpad, below)
			args = append(args, "-i", in(index[c.Take()]))
			r := c.Rate()
			steps = []string{fmt.Sprintf("[%d:v:0]trim=start=%s:end=%s", next, secs(*c.In), secs(*c.Out)),
				"setpts=(PTS-STARTPTS)/" + secs(r)}
			if f, ok := x.fills[c.ID]; ok { // 1.168: its Slow-mo fill version, frame for frame (the sound stays the take's)
				args = append(args, "-i", in(index[f]))
				steps = []string{fmt.Sprintf("[%d:v:0]trim=start=0:end=%s", next+1, secs(*c.Hold))}
			}
			if tk := takes[c.Take()]; tk.HasAudio && !*c.Mute && !*v1.Mute {
				// ponytail: its sound has no dissolve handles; a dissolve's fades fall inside its own length
				s := sound{input: next, start: *c.In, end: *c.Out, at: *c.At, gain: *v1.GainDB + *c.GainDB, out: spans[i].tail,
					fadeIn: spans[i].head, rate: r, length: *c.Hold}
				s.inD, s.outSt, s.outD = val(c.FadeIn), *c.Hold-val(c.FadeOut), val(c.FadeOut)
				sounds = append(sounds, s)
			}
			next++
			if _, ok := x.fills[c.ID]; ok {
				next++
			}
		default:
			args = append(args, "-i", in(index[c.Take()]))
			steps = []string{fmt.Sprintf("[%d:v:0]trim=start=%s:end=%s", next, secs(spans[i].start), secs(spans[i].end))}
			tk := takes[c.Take()]
			if tk.HasAudio && !*c.Mute && !*v1.Mute {
				s := sound{input: next, start: spans[i].start, end: spans[i].end, at: *c.At, gain: *v1.GainDB + *c.GainDB, out: spans[i].fadeOut}
				if c.TransitionIn != nil && i > 0 {
					s.fadeIn = g.S(c.TransitionIn.Frames)
					s.at -= g.S(c.TransitionIn.Frames / 2)
				}
				// 1.106: its own fades from its own start and to its own end (a dissolve's handle lies outside them)
				head, ln := *c.At-s.at, g.S(Len(c, kind, g, false))
				s.inSt, s.inD = head, val(c.FadeIn)
				s.outSt, s.outD = head+ln-val(c.FadeOut), val(c.FadeOut)
				sounds = append(sounds, s)
			}
			next++
		}
		steps = append(steps, "setpts=PTS-STARTPTS")
		steps = append(steps, pictureSteps(tg, tg.FitOf(c), rate, takes[c.Take()].Stream)...)
		if sp := spans[i]; sp.head > 0 || sp.tail > 0 { // after fps: whole frames cloned
			at := slices.Index(steps, "fps="+rate) + 1
			steps = slices.Insert(steps, at, fmt.Sprintf("tpad=start_duration=%s:stop_duration=%s:start_mode=clone:stop_mode=clone",
				secs(sp.head), secs(sp.tail)))
		}
		chains = append(chains, strings.Join(steps, ",")+"["+label+"]")
		vlabels = append(vlabels, label)
	}
	duck, voice := Duck(doc, takes)
	for ti := 1; ti < len(doc.Tracks); ti++ {
		t := doc.Tracks[ti]
		for _, c := range t.Clips {
			if c.Take() == "" || c.Offline || *c.Mute || *t.Mute { // a line placeholder reads nothing
				continue
			}
			if len(v1.Clips) > 0 && g.Smp(*c.At) >= g.Smp(g.S(doc.Frames)) { // 1.135: wholly past the picture (past_end)
				continue
			}
			args = append(args, "-i", in(index[c.Take()]))
			s := sound{input: next, start: *c.In, end: *c.Out, at: *c.At, gain: *t.GainDB + *c.GainDB,
				music: duck != nil && takes[c.Take()].Sound == "music"}
			length := *c.Out - *c.In
			if c.fill() { // 1.113: in..out stretched over its hold
				s.rate, s.length, length = c.Rate(), *c.Hold, *c.Hold
			}
			// 1.106: a crossfade's sides in place of the clip's own fades (a blend plays d past out, faded out over it;
			// a dip fades each side over d/2); the two overlap in the amix, each placed on its own
			switch prev := into(doc, ti, c, takes); {
			case prev != nil && prev.Blend:
				s.inD = g.S(prev.Frames)
			case prev != nil:
				s.inD = g.S(prev.Frames) / 2
			default:
				s.inD = val(c.FadeIn)
			}
			switch x := Xfade(doc, c, takes); {
			case x != nil && x.Blend:
				d := g.S(x.Frames)
				s.end += d * cmp.Or(s.rate, 1)
				if s.length > 0 {
					s.length += d
				}
				s.outSt, s.outD = length, d
			case x != nil:
				s.outSt, s.outD = length-g.S(x.Frames)/2, g.S(x.Frames)/2
			default:
				s.outSt, s.outD = length-val(c.FadeOut), val(c.FadeOut)
				// 1.135: a tail past the picture's end fades out at the end, where the final atrim cuts it
				if room := g.S(doc.Frames) - *c.At; len(v1.Clips) > 0 && s.outD > 0 && room < length {
					s.outD = min(s.outD, room)
					s.outSt = room - s.outD
				}
			}
			sounds = append(sounds, s)
			next++
		}
	}
	if copyMode {
		chains = nil // the picture is the concat demuxer's
	} else {
		acc, accLen := vlabels[0], spans[0].end-spans[0].start
		for n := 1; n < len(vlabels); n++ {
			out, length := "vj"+strconv.Itoa(n), spans[n].end-spans[n].start
			if d := v1.Clips[n].TransitionIn; d != nil {
				ds := g.S(d.Frames)
				chains = append(chains, fmt.Sprintf("[%s][%s]xfade=transition=fade:duration=%s:offset=%s[%s]", acc, vlabels[n], secs(ds), secs(accLen-ds), out))
				accLen += length - ds
			} else {
				chains = append(chains, fmt.Sprintf("[%s][%s]concat=n=2:v=1:a=0[%s]", acc, vlabels[n], out))
				accLen += length
			}
			acc = out
		}
		tail := ""
		if x.ranged { // 1.140: In–out in sequence frames, then the output's rate
			tail = fmt.Sprintf(",trim=start_frame=%d:end_frame=%d,setpts=PTS-STARTPTS", x.o.Start, x.o.End)
		}
		if x.rate != rate {
			tail += ",fps=" + x.rate
		}
		chains = append(chains, fmt.Sprintf("[%s]trim=duration=%s,setpts=PTS-STARTPTS%s[vout]", acc, dur, tail))
	}
	// sound: each clip's trimmed and padded to its picture, laid at its exact sample with a silence prefix (never
	// adelay), mixed without amix dividing by its input count (normalize=0), encoded once (the 81 ms AAC lesson)
	silence := fmt.Sprintf("anullsrc=r=%d:cl=stereo", tg.SampleRate)
	chains = append(chains, fmt.Sprintf("%s,atrim=duration=%s,asetpts=N/SR/TB[abase]", silence, dur))
	alabels := []string{"abase"}
	for i, s := range sounds {
		label := "a" + strconv.Itoa(i)
		length := cmp.Or(s.length, s.end-s.start)
		steps := []string{fmt.Sprintf("atrim=start=%s:end=%s", secs(s.start), secs(s.end)), "asetpts=N/SR/TB"}
		if s.rate > 0 { // 1.113: a fill clip's speed, pitch kept
			steps = append(steps, Atempo(s.rate)...)
		}
		steps = append(steps, fmt.Sprintf("aresample=%d:async=1:first_pts=0", tg.SampleRate),
			"aformat=sample_fmts=fltp:channel_layouts=stereo", "apad", "atrim=duration="+secs(length))
		// order (1.106): its own fades, a dissolve's fades, gain, then (placed) ducking
		if s.inD > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=in:st=%s:d=%s:curve=tri", secs(s.inSt), secs(s.inD)))
		}
		if s.outD > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=tri", secs(s.outSt), secs(s.outD)))
		}
		if s.out > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=tri", secs(length-s.out), secs(s.out)))
		}
		if s.fadeIn > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=in:st=0:d=%s:curve=tri", secs(s.fadeIn)))
		}
		if s.gain != 0 {
			steps = append(steps, "volume="+secs(s.gain)+"dB")
		}
		steps = append(steps, "asetpts=N/SR/TB")
		chains = append(chains, fmt.Sprintf("[%d:a:0]%s[%sb]", s.input, strings.Join(steps, ","), label))
		placed := label
		if s.music && len(voice) > 0 {
			placed = label + "u"
		}
		if s.at > 0 {
			chains = append(chains, fmt.Sprintf("%s,atrim=duration=%s,asetpts=N/SR/TB[%sp]", silence, secs(s.at), label),
				fmt.Sprintf("[%sp][%sb]concat=n=2:v=0:a=1[%s]", label, label, placed))
		} else {
			chains = append(chains, fmt.Sprintf("[%sb]anull[%s]", label, placed))
		}
		if placed != label { // 1.106: ducking, a volume automation in sequence seconds
			chains = append(chains, fmt.Sprintf("[%s]volume=eval=frame:volume='%s'[%s]", placed, duckExpr(*duck, voice), label))
		}
		alabels = append(alabels, label)
	}
	atail := ""
	if x.ranged { // 1.140: the range's sequence frames on the output's sample grid
		smp := func(f int) int { return Rnd(float64(f) * float64(tg.SampleRate) * float64(g.den) / float64(g.num)) }
		atail = fmt.Sprintf(",atrim=start_sample=%d:end_sample=%d,asetpts=N/SR/TB", smp(x.o.Start), smp(x.o.End))
	}
	if len(alabels) == 1 {
		chains = append(chains, fmt.Sprintf("[abase]atrim=duration=%s,asetpts=N/SR/TB%s[aout]", dur, atail))
	} else {
		chains = append(chains, fmt.Sprintf("[%s]amix=inputs=%d:normalize=0:duration=longest,atrim=duration=%s,asetpts=N/SR/TB%s[aout]",
			strings.Join(alabels, "]["), len(alabels), dur, atail))
	}
	args = append(args, "-filter_complex", strings.Join(chains, ";"))
	if copyMode {
		// the picture is the sources' own, colour tags included: nothing converted it, so nothing relabels it
		args = append(args, "-map", "0:v:0", "-c:v", "copy")
	} else {
		// -r: the graph's rate does not always reach the muxer (ffmpeg 7 writes 25 fps after concat/xfade without it)
		pix := "yuv420p"
		if x.o.VideoCodec == "prores" { // 1.140: ProRes 422 HQ is 10-bit 4:2:2
			pix = "yuv422p10le"
		}
		args = append(args, "-map", "[vout]", "{venc}", "-r", x.rate, "-pix_fmt", pix, "-fps_mode", "cfr",
			"-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv")
	}
	format := "mp4"
	if x.o.Container == "mov" {
		format = "mov"
	}
	return append(args, "-map", "[aout]", "-map_metadata", "-1", "-c:a", "aac", "-b:a", strconv.Itoa(x.o.AudioBitrate/1000)+"k",
		"-ar", strconv.Itoa(tg.SampleRate), "-ac", "2", "-movflags", "+faststart", "-f", format, "{out}")
}

// pictureSteps put a clip's frames on the target: fitted by fit (FitFilter; its own colour matrix and range read
// from stream), square pixels, the target's rate, yuv420p on one timebase, tagged bt709.
func pictureSteps(tg Target, fit, rate string, stream *Stream) []string {
	matrix, rng := "bt601", "tv"
	if s := stream; s != nil {
		switch s.Color["space"] {
		case "bt709":
			matrix = "bt709"
		case "bt2020nc", "bt2020_ncl":
			matrix = "bt2020nc"
		}
		if r := s.Color["range"]; r == "pc" || r == "full" {
			rng = "pc"
		}
	}
	// 1.171 (plan 82): lanczos, and a light luma unsharp right after the scale on a picture made bigger
	flags := fmt.Sprintf("flags=lanczos+accurate_rnd+bitexact:in_color_matrix=%s:in_range=%s:out_color_matrix=bt709:out_range=tv", matrix, rng)
	steps := FitFilter(fit, tg.Width, tg.Height, flags)
	if stream != nil && scaledUp(fit, stream.Width, stream.Height, tg.Width, tg.Height) {
		steps = slices.Insert(steps, 1, Unsharp)
	}
	return append(steps,
		"setsar=1", "fps="+rate, "format=yuv420p",
		// every chain on one timebase: xfade refuses two sides counting in different units after a concat
		"settb=AVTB",
		// the frames carry their colour: videotoolbox writes its own VUI and drops primaries and transfer
		"setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709")
}

// Unsharp follows the fit's scale on a clip scaled up (1.171, plan 82): 5×5 luma at 0.6, chroma untouched.
const Unsharp = "unsharp=5:5:0.6:5:5:0"

// scaledUp reports whether a picture of sw × sh is made bigger fitting w × h by fit (FitFilter's scale); false when
// its size is unknown.
func scaledUp(fit string, sw, sh, w, h int) bool {
	if sw < 1 || sh < 1 {
		return false
	}
	sx, sy := float64(w)/float64(sw), float64(h)/float64(sh)
	scale := min(sx, sy)
	switch fit {
	case "crop":
		scale = max(sx, sy)
	case "fit_width":
		scale = sx
	case "fit_height":
		scale = sy
	}
	return scale > 1
}

// FitFilter is ffmpeg's own fit of a picture to w × h (1.113, contracts/README.md "Timeline: canvas, clip fit and
// speed"; setsar=1 follows it): contain scales it inside and pads black, crop scales it to cover and cuts the edges,
// fit_width / fit_height scale to the width / height and pad or cut the other side, all centred. flags are scale's
// own (its flags and colour matrix).
func FitFilter(fit string, w, h int, flags string) []string {
	switch fit {
	case "crop":
		return []string{fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=increase:%s", w, h, flags), fmt.Sprintf("crop=%d:%d", w, h)}
	case "fit_width":
		return []string{fmt.Sprintf("scale=%d:-2:%s", w, flags), fmt.Sprintf(`pad=%d:max(ih\,%d):-1:-1`, w, h), fmt.Sprintf("crop=%d:%d", w, h)}
	case "fit_height":
		return []string{fmt.Sprintf("scale=-2:%d:%s", h, flags), fmt.Sprintf(`pad=max(iw\,%d):%d:-1:-1`, w, h), fmt.Sprintf("crop=%d:%d", w, h)}
	}
	return []string{fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=decrease:%s", w, h, flags), fmt.Sprintf("pad=%d:%d:-1:-1", w, h)}
}

// Atempo is a speed r as atempo filters, each factor within 0.5-2 (1.113: audio retimed with its pitch kept; r = 3:
// atempo=2,atempo=1.5; r = 0.3: atempo=0.5,atempo=0.6).
func Atempo(r float64) []string {
	var out []string
	for ; r > 2; r /= 2 {
		out = append(out, "atempo=2")
	}
	for ; r < 0.5; r /= 0.5 {
		out = append(out, "atempo=0.5")
	}
	return append(out, "atempo="+secs(r))
}

// duckExpr is ducking's volume expression over the voice spans (1.106): pow(10, db × e(t) / 20), e the largest of
// each span's eased ramp, as a balanced max() tree (ffmpeg refuses an expression nested past about 100 deep).
func duckExpr(db float64, spans [][2]float64) string {
	ramps := make([]string, len(spans))
	for i, sp := range spans {
		ramps[i] = fmt.Sprintf("clip(min((t-(%s))/%s,(%s-t)/%s),0,1)", secs(sp[0]-DuckEase), secs(DuckEase), secs(sp[1]+DuckEase), secs(DuckEase))
	}
	var tree func([]string) string
	tree = func(r []string) string {
		if len(r) == 1 {
			return r[0]
		}
		return "max(" + tree(r[:len(r)/2]) + "," + tree(r[len(r)/2:]) + ")"
	}
	return fmt.Sprintf("pow(10,%s*%s/20)", secs(db), tree(ramps))
}

func in(n int) string { return "{in:" + strconv.Itoa(n) + "}" }

// secs writes a time the way ffmpeg reads it: 6 places (enough to name a 48 kHz sample), no exponent.
func secs(v float64) string {
	if math.Abs(v) < 1e-9 {
		return "0"
	}
	return strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.6f", v), "0"), ".")
}
