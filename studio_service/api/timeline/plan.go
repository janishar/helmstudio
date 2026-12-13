package timeline

import (
	"cmp"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/helmstudio/studio_service/registry"
)

// Cuts are what an edge snaps to: 0 and every clip's start and end on every track, but the dragged clip's own.
func Cuts(doc Doc, takes map[string]Take, exclude string) []float64 {
	g, cuts := NewGrid(doc.Target), []float64{0}
	for ti, t := range doc.Tracks {
		for _, c := range t.Clips {
			if c.ID == exclude {
				continue
			}
			e := val(c.At) + audioS(c)
			if ti == 0 {
				e = g.S(g.F(val(c.At)) + Len(c, Kind(c, takes), g, false))
			}
			cuts = append(cuts, val(c.At), e)
		}
	}
	slices.Sort(cuts)
	return slices.Compact(cuts)
}

// SnapPoint is where a dragged edge lands: the nearest cut when within MagnetPx on screen (a tie: the earlier),
// else its frame.
func SnapPoint(t float64, cuts []float64, pxPerS float64, g Grid) float64 {
	if len(cuts) > 0 {
		best := cuts[0]
		for _, c := range cuts[1:] {
			if math.Abs(c-t) < math.Abs(best-t) {
				best = c
			}
		}
		if math.Abs(best-t)*pxPerS <= MagnetPx {
			return best
		}
	}
	return g.Snap(t)
}

// DropIndex is a moved V1 clip's index among the others: how many have their midpoint before mid (sequence seconds).
func DropIndex(doc Doc, clip string, mid float64, takes map[string]Take) int {
	g, n := NewGrid(doc.Target), 0
	m2 := 2 * g.F(mid)
	for _, c := range doc.Tracks[0].Clips {
		if c.ID != clip && 2*g.F(val(c.At))+Len(c, Kind(c, takes), g, false) < m2 {
			n++
		}
	}
	return n
}

// Picture is what the preview shows of a clip at a frame (T nil for an image).
type Picture struct {
	Clip    string   `json:"clip"`
	T       *float64 `json:"t"`
	Opacity float64  `json:"opacity"`
	Offline bool     `json:"offline,omitempty"`
	Rate    float64  `json:"rate,omitempty"` // 1.113: a fill clip's
	Fit     string   `json:"fit,omitempty"`  // 1.113: the clip's own
}

// Sound is what the preview plays of a clip at a frame.
type Sound struct {
	Clip   string  `json:"clip"`
	T      float64 `json:"t"`
	GainDB float64 `json:"gain_db"`
	Fade   float64 `json:"fade"`
	Rate   float64 `json:"rate,omitempty"` // 1.113: a fill clip's
}

// Src is the source seconds a V1 video clip starting at frame a plays at frame f: in + (f − a) frames; from 1.113 a
// fill clip's in + seconds(f − a) × its rate, held at in and out past its ends (a dissolve's handles).
func Src(c Clip, f, a int, g Grid) float64 {
	r := c.Rate()
	if r == 0 {
		return g.S(g.F(val(c.In)) + f - a)
	}
	return min(max(val(c.In)+g.S(f-a)*r, val(c.In)), val(c.Out))
}

// Frame is the preview at one sequence frame: pictures bottom first, and sounds.
type Frame struct {
	Pictures []Picture `json:"pictures"`
	Sounds   []Sound   `json:"sounds"`
}

// FrameAt is what the preview shows and plays at sequence frame f (frame_at; the export applies the same gains).
func FrameAt(doc Doc, f int, takes map[string]Take) Frame {
	g, out := NewGrid(doc.Target), Frame{Pictures: []Picture{}, Sounds: []Sound{}}
	v1t := doc.Tracks[0]
	dins := make([]int, len(v1t.Clips)+1)
	for k, c := range v1t.Clips {
		if !c.Off && (k == 0 || !v1t.Clips[k-1].Off) { // 1.115: a dissolve next to an off clip plays as a cut
			dins[k] = c.din()
		}
	}
	for k, c := range v1t.Clips {
		kind, a := Kind(c, takes), g.F(val(c.At))
		ln := Len(c, kind, g, false)
		start, end := a-dins[k]/2, a+ln+dins[k+1]/2
		if kind == "slot" || c.Off || f < start || f >= end { // 1.115: off is black and silence
			continue
		}
		mixIn, mixOut := 1.0, 0.0
		if dins[k] != 0 && f < a+dins[k]/2 {
			mixIn = float64(f-start) / float64(dins[k])
		}
		if dins[k+1] != 0 && f >= a+ln-dins[k+1]/2 {
			mixOut = float64(f-(a+ln-dins[k+1]/2)) / float64(dins[k+1])
		}
		var src *float64
		if kind == "video" {
			src = new(Src(c, f, a, g))
		}
		pic := Picture{Clip: c.ID, T: src, Opacity: mixIn, Rate: c.Rate(), Fit: c.Fit}
		if c.Offline {
			pic.Offline = true
			out.Pictures = append(out.Pictures, pic)
			continue
		}
		out.Pictures = append(out.Pictures, pic)
		if kind == "video" && takes[c.Take()].HasAudio && !*c.Mute && !*v1t.Mute {
			fade := 1 - mixOut
			if mixIn < 1 {
				fade = mixIn
			}
			fade *= ramp(f, a, a+ln, c.FadeIn, c.FadeOut, g)
			out.Sounds = append(out.Sounds, Sound{Clip: c.ID, T: *src, GainDB: *v1t.GainDB + *c.GainDB, Fade: fade, Rate: c.Rate()})
		}
	}
	duck, spans := Duck(doc, takes)
	for ti := 1; ti < len(doc.Tracks); ti++ {
		t := doc.Tracks[ti]
		for _, c := range t.Clips {
			if c.Take() == "" || c.Offline || c.Off || *c.Mute || *t.Mute {
				continue
			}
			a := g.F(val(c.At))
			end := a + Len(c, "video", g, true)
			x, prev := Xfade(doc, c, takes), into(doc, ti, c, takes)
			stop := end
			if x != nil && x.Blend {
				stop += x.Frames
			}
			if f < a || f >= stop {
				continue
			}
			fade := 1.0
			if prev != nil { // 1.106: the incoming side of a crossfade (its own fade in does not play)
				h := float64(prev.Frames)
				if !prev.Blend {
					h /= 2
				}
				if float64(f) < float64(a)+h {
					fade = float64(f-a) / h
				}
			} else {
				fade = ramp(f, a, end, c.FadeIn, nil, g)
			}
			switch { // the outgoing side (its own fade out does not play)
			case x != nil && x.Blend:
				if f >= end {
					fade *= float64(end+x.Frames-f) / float64(x.Frames)
				}
			case x != nil:
				if h := float64(x.Frames) / 2; float64(f) >= float64(end)-h {
					fade *= float64(end-f) / h
				}
			default:
				fade *= ramp(f, a, end, nil, c.FadeOut, g)
			}
			if duck != nil && takes[c.Take()].Sound == "music" {
				fade *= math.Pow(10, *duck*Envelope(g.S(f), spans)/20)
			}
			r := cmp.Or(c.Rate(), 1) // 1.113: a fill clip plays at its rate
			src := val(c.In) + g.S(f-a)*r
			if f >= end {
				src = val(c.Out) + g.S(f-end)*r
			}
			out.Sounds = append(out.Sounds, Sound{Clip: c.ID, T: src, GainDB: *t.GainDB + *c.GainDB, Fade: fade, Rate: c.Rate()})
		}
	}
	return out
}

// ramp is a clip's own fade in and out at frame f over [a, end) (1.106), linear in amplitude, never below 0.
func ramp(f, a, end int, fadeIn, fadeOut *float64, g Grid) float64 {
	fi, fo, k := g.F(val(fadeIn)), g.F(val(fadeOut)), 1.0
	if fi > 0 && f < a+fi {
		k *= max(0, float64(f-a)/float64(fi))
	}
	if fo > 0 && f >= end-fo {
		k *= max(0, float64(end-f)/float64(fo))
	}
	return k
}

// Crossfade is an audio-track clip's Crossfade into next (1.106): its frames, and whether it blends (its take has that
// much sound past out, in samples) or dips.
type Crossfade struct {
	Frames int
	Blend  bool
}

// Mode is blend or dip.
func (x Crossfade) Mode() string {
	if x.Blend {
		return "blend"
	}
	return "dip"
}

// Xfade is c's Crossfade into next, nil without one (an offline take dips).
func Xfade(doc Doc, c Clip, takes map[string]Take) *Crossfade {
	if c.Crossfade == nil || *c.Crossfade == 0 || c.Take() == "" || c.Hold != nil || c.Off { // 1.115: off is silence
		return nil
	}
	g := NewGrid(doc.Target)
	tk, ok := takes[c.Take()]
	blend := ok && !c.Offline && tk.DurationS > 0 && g.Smp(val(c.Out))+g.Smp(*c.Crossfade) <= g.Smp(tk.DurationS)
	return &Crossfade{Frames: g.F(*c.Crossfade), Blend: blend}
}

// Dips are the edit warnings of doc's crossfades that dip (1.106): `crossfade_dip: <clip> has no sound past its cut:
// it dips`, code first, track by track.
func Dips(doc Doc, takes map[string]Take) []string {
	out := []string{}
	for _, t := range doc.Tracks[min(1, len(doc.Tracks)):] {
		for _, c := range t.Clips {
			if x := Xfade(doc, c, takes); x != nil && !x.Blend {
				out = append(out, "crossfade_dip: "+c.ID+" has no sound past its cut: it dips")
			}
		}
	}
	return out
}

// into is the crossfade of the clip on track ti that ends on c's start frame, nil without one.
func into(doc Doc, ti int, c Clip, takes map[string]Take) *Crossfade {
	g := NewGrid(doc.Target)
	for _, x := range doc.Tracks[ti].Clips {
		if x.ID != c.ID && x.Crossfade != nil && *x.Crossfade != 0 && g.F(val(x.At))+Len(x, "video", g, true) == g.F(val(c.At)) {
			return Xfade(doc, x, takes)
		}
	}
	return nil
}

// Envelope is the duck envelope at t seconds over the voice spans [a, b) (1.106): 1 inside, 0 away, linear over
// DuckEase each side.
func Envelope(t float64, spans [][2]float64) float64 {
	e := 0.0
	for _, s := range spans {
		e = max(e, min(1, max(0, min((t-(s[0]-DuckEase))/DuckEase, (s[1]+DuckEase-t)/DuckEase))))
	}
	return e
}

// Duck is the sequence's ducking when on (1.106): its dB and the voice clips' sounding spans in seconds (a blend's
// tail in); nil when off. A voice clip is an audio-track clip whose take's class is voice, not muted, not offline.
func Duck(doc Doc, takes map[string]Take) (*float64, [][2]float64) {
	if doc.Ducking == nil || !doc.Ducking.On {
		return nil, nil
	}
	g, spans := NewGrid(doc.Target), [][2]float64{}
	for _, t := range doc.Tracks[1:] {
		for _, c := range t.Clips {
			if val2(t.Mute) || val2(c.Mute) || c.Offline || c.Off || c.Take() == "" || takes[c.Take()].Sound != "voice" {
				continue
			}
			a, e := g.F(val(c.At)), g.F(val(c.At))+Len(c, "video", g, true)
			if x := Xfade(doc, c, takes); x != nil && x.Blend {
				e += x.Frames
			}
			spans = append(spans, [2]float64{g.S(a), g.S(e)})
		}
	}
	db := doc.Ducking.Amount()
	return &db, spans
}

func val2(p *bool) bool { return p != nil && *p }

// Reason is a code and the clip it is about ("" for none): why the picture is re-encoded, or why it cannot export;
// from 1.140 a `settings` reason names its Setting (size, video, fps, quality, range).
type Reason struct{ Code, Clip, Setting string }

// MarshalJSON writes the reference's [code, clip] with null for "" ([settings, null, setting] for a setting).
func (r Reason) MarshalJSON() ([]byte, error) {
	if r.Setting != "" {
		return json.Marshal([]any{r.Code, nil, r.Setting})
	}
	if r.Clip == "" {
		return json.Marshal([]any{r.Code, nil})
	}
	return json.Marshal([]any{r.Code, r.Clip})
}

// Plan is an export plan's rule part (export_plan).
type Plan struct {
	StreamCopy     bool        `json:"stream_copy"`
	Reasons        []Reason    `json:"reasons"`
	Blocked        []Reason    `json:"blocked"`
	VideoBitrate   *int        `json:"video_bitrate"`
	EstimatedBytes int         `json:"estimated_bytes"`
	Sounds         []PlanSound `json:"sounds"`
	Bitrate        int         `json:"-"` // the conform bitrate, also for a copy plan's fallback
	// 1.140: with settings, the output (export_plan's) and the settings as resolved
	Output   *ExportOutput `json:"output,omitempty"`
	Settings *Resolved     `json:"settings,omitempty"`
	// 1.168, studio's: a slowed clip's ready Slow-mo fill version by clip id (its picture is read 1:1)
	Fills map[string]string `json:"-"`
}

// PlanSound is one sound the mix reads (API 1.32): its clip, track and the facts it is resampled from (nil: unknown,
// ffmpeg reads them).
type PlanSound struct {
	Clip       string `json:"clip"`
	Track      string `json:"track"`
	SampleRate *int   `json:"sample_rate"`
	Channels   *int   `json:"channels"`
}

func ratio(s string) (int, int) {
	a, b, _ := strings.Cut(s, "/")
	n, _ := strconv.Atoi(a)
	d, err := strconv.Atoi(b)
	if err != nil || d == 0 {
		d = 1
	}
	return n, d
}

// ExportPlan is the export plan of a normalized document: stream copy only when every V1 clip is a whole, probed
// H.264 take in MP4/MOV matching the target and the first clip; sound is always re-encoded. st (1.140, ResolveExport):
// what differs from the sequence is a `settings` reason first, and the bit rates and estimate are the output's; nil =
// as before.
func ExportPlan(doc Doc, takes map[string]Take, st *Resolved) Plan {
	g, tg := NewGrid(doc.Target), doc.Target
	p := Plan{Reasons: []Reason{}, Blocked: []Reason{}, Settings: st}
	for _, t := range doc.Tracks {
		for _, c := range t.Clips {
			if c.Offline && !c.Off { // 1.115: an off clip is not read
				p.Blocked = append(p.Blocked, Reason{Code: "offline", Clip: c.ID})
			}
		}
	}
	if len(doc.Tracks[0].Clips) == 0 { // sound alone has no picture to export
		p.Blocked = append(p.Blocked, Reason{Code: "empty"})
	}
	if st != nil {
		o := st.Output
		og := NewGrid(Target{FPS: o.FPS})
		p.Output = &o
		for _, x := range []struct {
			item string
			bad  bool
		}{{"size", o.Width != tg.Width || o.Height != tg.Height}, {"video", o.VideoCodec != "h264"},
			{"fps", og.num*g.den != og.den*g.num}, {"quality", st.Quality != nil && *st.Quality != "auto"},
			{"range", st.Range != nil}} {
			if x.bad {
				p.Reasons = append(p.Reasons, Reason{Code: "settings", Setting: x.item})
			}
		}
	}
	var first *Stream
	why := func(code, cid string) { p.Reasons = append(p.Reasons, Reason{Code: code, Clip: cid}) }
	for _, c := range doc.Tracks[0].Clips {
		cid := c.ID
		if c.Take() == "" || c.Off { // 1.115: an off clip is laid as an empty slot
			why("gap", cid)
			continue
		}
		tk, ok := takes[c.Take()]
		if !ok {
			continue
		}
		if tk.Kind == "image" {
			why("image", cid)
			continue
		}
		if c.TransitionIn != nil {
			why("transition", cid)
		}
		s := tk.Stream
		if s == nil {
			why("not_probed", cid)
			continue
		}
		fn, fd := ratio(s.FrameRate)
		sar, field := "", ""
		if s.SAR != nil {
			sar = *s.SAR
		}
		if s.FieldOrder != nil {
			field = *s.FieldOrder
		}
		for _, check := range []struct {
			code string
			bad  bool
		}{{"container", s.Container != "mp4" && s.Container != "mov"}, {"codec", s.Codec != "h264"},
			{"pixel_format", s.PixFmt != "yuv420p"}, {"size", s.Width != tg.Width || s.Height != tg.Height},
			{"aspect", s.SAR != nil && sar != "1:1"},
			{"field_order", s.FieldOrder != nil && field != "progressive" && field != "unknown"},
			{"frame_rate", fn*g.den != fd*g.num}, {"speed", c.Speed != ""}, // speed: 1.113
			{"trimmed", g.F(val(c.In)) != 0 || g.F(val(c.Out)) != g.F(tk.DurationS)}} {
			if check.bad {
				why(check.code, cid)
			}
		}
		if first == nil {
			first = s
			continue
		}
		for _, check := range []struct {
			code string
			bad  bool
		}{{"profile", s.Profile != first.Profile}, {"level", s.Level != first.Level},
			{"time_base", s.TimeBase != first.TimeBase}, {"colour", !sameColour(s.Color, first.Color)},
			{"parameter_sets", s.ExtradataSHA256 != first.ExtradataSHA256}} {
			if check.bad {
				why(check.code, cid)
			}
		}
	}
	p.StreamCopy = len(p.Reasons) == 0 && len(p.Blocked) == 0
	p.Bitrate = min(max(Rnd(float64(tg.Width*tg.Height)*float64(g.num)/float64(g.den)*0.15), 1_000_000), 40_000_000)
	dur, abr := g.S(doc.Frames), 192000
	if st != nil { // 1.140: a copy is the whole sequence at its own rate; a re-encode the output's frames
		p.Bitrate, abr = st.Output.VideoBitrate, st.Output.AudioBitrate
		if !p.StreamCopy {
			dur = NewGrid(Target{FPS: st.Output.FPS}).S(st.Output.Frames)
		}
	}
	if p.StreamCopy {
		sum := 0
		for _, c := range doc.Tracks[0].Clips {
			sum += int(takes[c.Take()].Bytes)
		}
		p.EstimatedBytes = sum + Rnd(float64(abr)*dur/8)
	} else {
		bitrate := p.Bitrate
		p.VideoBitrate = &bitrate
		p.EstimatedBytes = Rnd(float64(bitrate+abr) * dur / 8)
	}
	inputs, seen := int64(0), map[string]bool{}
	for _, t := range doc.Tracks {
		for _, c := range t.Clips {
			if tk, ok := takes[c.Take()]; ok && !c.Off && !seen[c.Take()] {
				seen[c.Take()], inputs = true, inputs+tk.Bytes
			}
		}
	}
	if dur > MaxExportS || p.EstimatedBytes > MaxExportBytes || inputs > MaxExportInputs {
		p.Blocked = append(p.Blocked, Reason{Code: "too_large"})
	}
	p.Sounds = []PlanSound{}
	for ti, t := range doc.Tracks {
		for _, c := range t.Clips {
			tk, ok := takes[c.Take()]
			if !ok || c.Offline || c.Off || *c.Mute || *t.Mute || (ti == 0 && !(tk.Kind == "video" && tk.HasAudio)) {
				continue
			}
			s := PlanSound{Clip: c.ID, Track: t.Name, SampleRate: tk.SampleRate}
			if tk.Kind == "audio" {
				one := 1
				s.Channels = &one
			}
			p.Sounds = append(p.Sounds, s)
		}
	}
	return p
}

// ExportSettings is the export's settings (API 1.140, openapi ExportSettings): the preset's values, then each field
// given. FPS and Audio.SampleRate tell null (the sequence's) from absent (the preset's).
type ExportSettings struct {
	Preset    *string         `json:"preset,omitempty"`
	Video     *string         `json:"video,omitempty"`
	Container *string         `json:"container,omitempty"` // 1.142: mp4 | mov
	Size      *string         `json:"size,omitempty"`
	FPS       json.RawMessage `json:"fps,omitempty"`
	Quality   *string         `json:"quality,omitempty"`
	Audio     *struct {
		SampleRate json.RawMessage `json:"sample_rate,omitempty"`
		Kbps       *int            `json:"kbps,omitempty"`
	} `json:"audio,omitempty"`
	Range *ExportRange `json:"range,omitempty"`
	Name  *string      `json:"name,omitempty"`
}

// ExportRange is In–out in sequence seconds.
type ExportRange struct {
	In  float64 `json:"in"`
	Out float64 `json:"out"`
}

// Resolved is ExportSettingsResolved, with the output it makes (export_settings).
type Resolved struct {
	Preset    string  `json:"preset"`
	Video     string  `json:"video"`
	Container string  `json:"container"` // 1.142
	Size      string  `json:"size"`
	FPS       *int    `json:"fps"`
	Quality   *string `json:"quality"`
	Audio     struct {
		SampleRate int `json:"sample_rate"`
		Kbps       int `json:"kbps"`
	} `json:"audio"`
	Range  *ExportRange `json:"range"`
	Name   *string      `json:"name"`
	Output ExportOutput `json:"-"`
}

// ExportOutput is what the file will be: size, rate, its frames (the range at its rate), codecs and bit rates;
// Start and End the range in sequence frames.
type ExportOutput struct {
	Width        int     `json:"width"`
	Height       int     `json:"height"`
	FPS          float64 `json:"fps"`
	Frames       int     `json:"frames"`
	SampleRate   int     `json:"sample_rate"`
	Container    string  `json:"container"`
	VideoCodec   string  `json:"video_codec"`
	AudioBitrate int     `json:"audio_bitrate"`
	VideoBitrate int     `json:"-"`
	Start, End   int     `json:"-"`
}

type exportPreset struct {
	video, size, quality  string // quality "": none (ProRes)
	fps, sampleRate, kbps int    // 0: the sequence's
}

var (
	exportPresets = map[string]exportPreset{"match": {"h264", "sequence", "auto", 0, 0, 192},
		"youtube_1080p": {"h264", "1080p", "auto", 0, 48000, 384}, "youtube_4k": {"h264", "4k", "auto", 0, 48000, 384},
		"reel": {"h264", "1080p", "auto", 30, 48000, 256}, "prores_master": {"prores", "sequence", "", 0, 48000, 384}}
	exportBox     = map[string][2]int{"720p": {1280, 720}, "1080p": {1920, 1080}, "4k": {3840, 2160}}
	exportMbps    = map[string][4]float64{"720p": {2.5, 5, 7.5, 10}, "1080p": {4, 8, 12, 16}, "4k": {20, 40, 50, 60}}
	exportQuality = []string{"small", "auto", "high", "max"}
)

// ProResBPP is ProRes 422 HQ's bits per pixel per frame (~220 Mb/s at 1920 × 1080, 29.97 fps), for the estimate.
const ProResBPP = 3.54

// Check is the settings' shape check ("" when good): the 400's detail.
func (s *ExportSettings) Check() string {
	in := func(p *string, ok ...string) bool { return p == nil || slices.Contains(ok, *p) }
	var fps, sr *int
	switch {
	case !in(s.Preset, "match", "youtube_1080p", "youtube_4k", "reel", "prores_master"):
		return "settings.preset must be match, youtube_1080p, youtube_4k, reel or prores_master"
	case !in(s.Video, "h264", "hevc", "prores"):
		return "settings.video must be h264, hevc or prores"
	case !in(s.Container, "mp4", "mov"):
		return "settings.container must be mp4 or mov"
	case !in(s.Size, "sequence", "720p", "1080p", "4k"):
		return "settings.size must be sequence, 720p, 1080p or 4k"
	case len(s.FPS) > 0 && (json.Unmarshal(s.FPS, &fps) != nil || fps != nil && !slices.Contains([]int{24, 25, 30, 60}, *fps)):
		return "settings.fps must be 24, 25, 30, 60 or null"
	case !in(s.Quality, exportQuality...):
		return "settings.quality must be small, auto, high or max"
	case s.Audio != nil && len(s.Audio.SampleRate) > 0 && (json.Unmarshal(s.Audio.SampleRate, &sr) != nil ||
		sr != nil && *sr != 44100 && *sr != 48000):
		return "settings.audio.sample_rate must be 44100, 48000 or null"
	case s.Audio != nil && s.Audio.Kbps != nil && !slices.Contains([]int{128, 192, 256, 384}, *s.Audio.Kbps):
		return "settings.audio.kbps must be 128, 192, 256 or 384"
	case s.Range != nil && (s.Range.In < 0 || s.Range.Out <= 0):
		return "settings.range: in must be 0 or more and out more than 0"
	case s.Name != nil && len([]rune(*s.Name)) > 200:
		return "settings.name must be at most 200 characters"
	}
	return ""
}

// ResolveExport is export_settings (contracts/README.md, Timeline: export settings): s resolved on doc (normalized),
// with its output. The error is the 422's detail. s must have passed Check.
func ResolveExport(s *ExportSettings, doc Doc) (Resolved, error) {
	tg, g := doc.Target, NewGrid(doc.Target)
	r := Resolved{Preset: "match"}
	if s.Preset != nil {
		r.Preset = *s.Preset
	}
	p := exportPresets[r.Preset]
	quality, sr, kbps := p.quality, p.sampleRate, p.kbps
	r.Video, r.Size = p.video, p.size
	if p.fps > 0 {
		r.FPS = &p.fps
	}
	if s.Video != nil {
		r.Video = *s.Video
	}
	if s.Size != nil {
		r.Size = *s.Size
	}
	if len(s.FPS) > 0 {
		r.FPS = nil
		_ = json.Unmarshal(s.FPS, &r.FPS)
	}
	if s.Quality != nil {
		quality = *s.Quality
	}
	if a := s.Audio; a != nil {
		if len(a.SampleRate) > 0 {
			var v *int
			_ = json.Unmarshal(a.SampleRate, &v)
			sr = 0
			if v != nil {
				sr = *v
			}
		}
		if a.Kbps != nil {
			kbps = *a.Kbps
		}
	}
	if sr == 0 {
		sr = tg.SampleRate
	}
	r.Audio.SampleRate, r.Audio.Kbps = sr, kbps
	w, h := tg.Width, tg.Height
	if r.Preset == "reel" && w*16 != h*9 {
		return r, errors.New("Reel 9:16 needs a 9:16 sequence")
	}
	r.Container = "mp4" // 1.142: absent = mov for ProRes, else mp4
	if r.Video == "prores" {
		r.Container = "mov"
	}
	if s.Container != nil {
		if r.Video == "prores" && *s.Container != "mov" {
			return r, errors.New("ProRes needs .mov")
		}
		r.Container = *s.Container
	}
	if box, ok := exportBox[r.Size]; ok {
		bw, bh := box[0], box[1]
		if w < h {
			bw, bh = bh, bw
		}
		k := min(float64(bw)/float64(w), float64(bh)/float64(h))
		w, h = 2*Rnd(float64(w)*k/2), 2*Rnd(float64(h)*k/2)
	}
	fps := tg.FPS
	if r.FPS != nil {
		fps = float64(*r.FPS)
	}
	og := NewGrid(Target{FPS: fps, SampleRate: sr})
	a, b := 0, doc.Frames
	if s.Range != nil {
		a, b = g.F(s.Range.In), g.F(s.Range.Out)
		if a < 0 || b > doc.Frames || b-a < 1 {
			return r, errors.New("the range must be inside the sequence, at least one frame")
		}
		r.Range = &ExportRange{In: g.S(a), Out: g.S(b)}
	}
	frames := Rnd(g.S(b-a) * float64(og.num) / float64(og.den))
	var bitrate int
	if r.Video == "prores" {
		bitrate = Rnd(float64(w*h*og.num) / float64(og.den) * ProResBPP)
	} else {
		quality = cmp.Or(quality, "auto")
		r.Quality = &quality
		class := "4k"
		if m := min(w, h); m <= 720 {
			class = "720p"
		} else if m <= 1080 {
			class = "1080p"
		}
		mbps := exportMbps[class][slices.Index(exportQuality, quality)]
		if float64(og.num)/float64(og.den) > 30 {
			mbps *= 1.5
		}
		bitrate = min(max(Rnd(mbps*1_000_000), 1_000_000), 100_000_000)
	}
	if s.Name != nil {
		if n := strings.TrimSpace(*s.Name); n != "" {
			r.Name = &n
		}
	}
	r.Output = ExportOutput{Width: w, Height: h, FPS: fps, Frames: frames, SampleRate: sr, Container: r.Container,
		VideoCodec: r.Video, AudioBitrate: kbps * 1000, VideoBitrate: bitrate, Start: a, End: b}
	return r, nil
}

// sameColour compares two colour tag sets by value (null tags included).
func sameColour(a, b map[string]any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

// Keyframes is Workflow.keyframes: the rows a New shot binds a first (and with Last, a last) frame into; from API
// 1.37, when First is set, two image params instead (WorkflowFrameParams: First, LastParam, nil for none).
type Keyframes struct {
	Param, Image, Seconds string
	Last                  bool
	First                 string
	LastParam             *string
}

// FrameParams is a workflow's studio.keyframes (API 1.37): the image params a New shot binds its frames into.
type FrameParams struct {
	First string  `json:"first"`
	Last  *string `json:"last,omitempty"`
}

// MarshalJSON writes the shape WorkflowKeyframes names: the rows', or {first, last}.
func (k Keyframes) MarshalJSON() ([]byte, error) {
	if k.First != "" {
		return json.Marshal(map[string]any{"first": k.First, "last": k.LastParam})
	}
	return json.Marshal(map[string]any{"param": k.Param, "image": k.Image, "seconds": k.Seconds, "last": k.Last})
}

// UnmarshalJSON reads either shape (fixtures).
func (k *Keyframes) UnmarshalJSON(data []byte) error {
	var raw struct {
		Param, Image, Seconds, First string
		Last                         json.RawMessage
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*k = Keyframes{Param: raw.Param, Image: raw.Image, Seconds: raw.Seconds, First: raw.First}
	if len(raw.Last) == 0 { // `last` left out
		return nil
	}
	if raw.First != "" {
		return json.Unmarshal(raw.Last, &k.LastParam)
	}
	return json.Unmarshal(raw.Last, &k.Last)
}

// ShotKeyframes is which frames a New shot can bind (shot_keyframes): from API 1.37 the workflow's studio.keyframes
// when its first path names an unwired image param on a known, not bypassed node (its last the same, else nil); else
// the workflow's one rows param, unwired on a known, not bypassed node, with one Image field and a `position:
// seconds` field; nil when there is not exactly one.
func ShotKeyframes(nodes map[string]registry.Node, schemas map[string]registry.NodeSchema, frames *FrameParams) *Keyframes {
	imageParam := func(path *string) bool {
		if path == nil {
			return false
		}
		id, name, _ := strings.Cut(*path, ".")
		n, ok := nodes[id]
		s, known := schemas[n.Kind]
		if _, wired := n.In[name]; !ok || !known || n.Bypass || wired {
			return false
		}
		return slices.ContainsFunc(s.Params, func(p registry.Param) bool { return p.Name == name && p.Type == "image" })
	}
	if frames != nil && imageParam(&frames.First) {
		kf := &Keyframes{First: frames.First}
		if imageParam(frames.Last) {
			kf.LastParam = frames.Last
		}
		return kf
	}
	var found []Keyframes
	for _, id := range sortedKeys(nodes) {
		n := nodes[id]
		s, ok := schemas[n.Kind]
		if !ok || n.Bypass {
			continue
		}
		for _, p := range s.Params {
			image, isImage := p.ImageInput()
			if !isImage || image == "" || p.Type != "rows" {
				continue
			}
			var pos []string
			for _, name := range sortedKeys(p.Item) {
				var field struct {
					Position string `json:"position"`
				}
				if json.Unmarshal(p.Item[name], &field) == nil && field.Position == "seconds" {
					pos = append(pos, name)
				}
			}
			if _, wired := n.In[p.Name]; len(pos) == 0 || wired {
				continue
			}
			found = append(found, Keyframes{Param: id + "." + p.Name, Image: image, Seconds: pos[0],
				Last: p.Max != nil && *p.Max >= 2})
		}
	}
	if len(found) != 1 {
		return nil
	}
	return &found[0]
}

// sortedKeys is m's keys in order.
func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}

// Step is one re-render step: clip_<id>, its clip, and its binds (`<param>[<row>]` ← `clip_<other>.<at>_frame`).
type Step struct {
	Step  string            `json:"step"`
	Clip  string            `json:"clip"`
	Binds map[string]string `json:"binds"`
}

// RerenderError is why a re-render cannot be built: the code and the clip ("" for none).
type RerenderError struct{ Code, Clip string }

// RerenderSteps is re-render's order and binds (rerender_steps). clips nil = every V1 clip with a take; keyframes:
// workflow id → its ShotKeyframes (absent: none); media: workflow id → its media param paths (API 1.19): a media input
// holding a take of another selected clip binds `<param>` ← `clip_<other>.takes` and runs after it.
func RerenderSteps(doc Doc, takes map[string]Take, clips []string, keyframes map[string]*Keyframes, media map[string][]string) ([]Step, *RerenderError) {
	var v1 []Clip // 1.32: named audio-track clips (lines) too
	for ti, t := range doc.Tracks {
		for _, c := range t.Clips {
			if !c.Off && ((clips != nil && slices.Contains(clips, c.ID)) || (clips == nil && ti == 0 && c.Take() != "")) { // 1.115
				v1 = append(v1, c)
			}
		}
	}
	if len(v1) > MaxRerender {
		return nil, &RerenderError{Code: "too_many"}
	}
	for _, c := range v1 {
		tk, ok := takes[c.Take()]
		switch {
		case c.Take() == "":
			return nil, &RerenderError{"empty", c.ID}
		case !ok:
			return nil, &RerenderError{"offline", c.ID}
		case tk.MadeWith == nil:
			return nil, &RerenderError{"not_made", c.ID}
		}
	}
	owner := map[string]string{}
	for _, c := range v1 {
		for _, a := range c.Alternatives {
			owner[a] = c.ID
		}
	}
	deps, binds := map[string]map[string]bool{}, map[string]map[string]string{}
	for _, c := range v1 {
		deps[c.ID], binds[c.ID] = map[string]bool{}, map[string]string{}
	}
	for _, c := range v1 {
		mw := takes[c.Take()].MadeWith
		for _, path := range media[mw.WorkflowID] {
			ref, _ := mw.Inputs[path].(map[string]any)
			tid, _ := ref["take_id"].(string)
			if src := owner[tid]; src != "" && src != c.ID {
				binds[c.ID][path] = "clip_" + src + ".takes"
				deps[c.ID][src] = true
			}
		}
		kf := keyframes[mw.WorkflowID]
		if kf == nil {
			continue
		}
		if kf.First != "" { // API 1.37: frames as image params, bound by their path
			for _, path := range []*string{&kf.First, kf.LastParam} {
				if path == nil {
					continue
				}
				ref, _ := mw.Inputs[*path].(map[string]any)
				tid, _ := ref["take_id"].(string)
				if fo := takes[tid].FrameOf; fo != nil {
					if src := owner[fo.TakeID]; src != "" && src != c.ID {
						binds[c.ID][*path] = "clip_" + src + "." + fo.At + "_frame"
						deps[c.ID][src] = true
					}
				}
			}
			continue
		}
		rows, _ := mw.Inputs[kf.Param].([]any)
		for r, row := range rows {
			item, _ := row.(map[string]any)
			ref, _ := item[kf.Image].(map[string]any)
			tid, _ := ref["take_id"].(string)
			fo := takes[tid].FrameOf
			if fo == nil {
				continue
			}
			if src := owner[fo.TakeID]; src != "" && src != c.ID {
				binds[c.ID][kf.Param+"["+strconv.Itoa(r+1)+"]"] = "clip_" + src + "." + fo.At + "_frame"
				deps[c.ID][src] = true
			}
		}
	}
	var order []string
	left := make([]string, 0, len(v1))
	for _, c := range v1 {
		left = append(left, c.ID)
	}
	done := map[string]bool{}
	for len(left) > 0 {
		i := slices.IndexFunc(left, func(x string) bool {
			for dep := range deps[x] {
				if !done[dep] {
					return false
				}
			}
			return true
		})
		if i < 0 {
			return nil, &RerenderError{"rerender_cycle", left[0]}
		}
		order, done[left[i]] = append(order, left[i]), true
		left = slices.Delete(left, i, i+1)
	}
	steps := []Step{}
	for _, x := range order {
		steps = append(steps, Step{Step: "clip_" + x, Clip: x, Binds: binds[x]})
	}
	return steps, nil
}
