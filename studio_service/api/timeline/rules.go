// Package timeline: the timeline rules (contracts/README.md "Timeline rules"), a port of contracts/check.py's
// reference (t_normalize, t_edit, t_apply, t_cuts, snap_point, drop_index, frame_at, export_plan, shot_keyframes,
// rerender_steps) tested on every case of contracts/fixtures/timelines. Pure functions over the document: no
// database, no clock.
package timeline

import (
	"cmp"
	"encoding/json"
	"math"
	"slices"
	"strconv"
)

// Caps (contracts/README.md, Timeline).
const (
	MagnetPx       = 8   // an edge lands on a cut within this many screen pixels (API 1.166.1; 6 before)
	ImageHoldS     = 3.0 // an image take added to V1 holds this long
	MaxAudioTracks = 8
	MaxClips       = 1000
	MaxBytes       = 262144
	MaxAlts        = 32
	MaxRerender    = 22
	MaxMarkers     = 200  // 1.50: markers on a sequence
	DuckDB         = -12  // 1.106: ducking's default amount
	DuckEase       = 0.3  // 1.106: seconds the duck eases each side of a voice span
	SpeedMin       = 0.25 // 1.113: a fill clip's rate, what it plays ÷ its length
	SpeedMax       = 4

	// an export: at most 2 hours, an estimated 32 GiB written and 32 GiB of distinct takes read
	MaxExportS      = 7200
	MaxExportBytes  = 32 << 30
	MaxExportInputs = 32 << 30
)

// rates is the frame-rate table: fps as JSON writes it → the exact rate num/den.
var rates = []struct {
	fps      float64
	num, den int
}{{23.976, 24000, 1001}, {24, 24, 1}, {25, 25, 1}, {29.97, 30000, 1001}, {30, 30, 1}, {48, 48, 1}, {50, 50, 1},
	{59.94, 60000, 1001}, {60, 60, 1}}

// Rate is fps's exact rate num/den: the table's, or (1.113) any whole fps n 1-120 as n/1; ok false otherwise.
func Rate(fps float64) (num, den int, ok bool) {
	for _, r := range rates {
		if math.Abs(r.fps-fps) < 1e-6 {
			return r.num, r.den, true
		}
	}
	if fps >= 1 && fps <= 120 && fps == math.Trunc(fps) {
		return int(fps), 1, true
	}
	return 0, 0, false
}

// Rnd rounds half away from zero (Go's math.Round is exactly that).
func Rnd(x float64) int { return int(math.Round(x)) }

// Grid is the target's frame and sample grids: f(s) = rnd(s × num / den), s(f) = f × den / num, in that order.
type Grid struct{ num, den, sr int }

// NewGrid is the grid of target (an fps Rate refuses: its nearest whole number, at least 1).
func NewGrid(t Target) Grid {
	num, den, ok := Rate(t.FPS)
	if !ok {
		num, den = max(Rnd(t.FPS), 1), 1
	}
	return Grid{num, den, t.SampleRate}
}

// F is seconds as frames.
func (g Grid) F(s float64) int { return Rnd(s * float64(g.num) / float64(g.den)) }

// S is frames as seconds.
func (g Grid) S(f int) float64 { return float64(f*g.den) / float64(g.num) }

// Snap puts seconds on the frame grid.
func (g Grid) Snap(s float64) float64 { return g.S(g.F(s)) }

// Smp is seconds as samples.
func (g Grid) Smp(s float64) int { return Rnd(s * float64(g.sr)) }

// RateString is the exact rate as "num/den".
func (g Grid) RateString() string { return strconv.Itoa(g.num) + "/" + strconv.Itoa(g.den) }

// ------------------------------------------------------------------ the document

// Target is the sequence's geometry and rates.
type Target struct {
	Width      int     `json:"width"`
	Height     int     `json:"height"`
	FPS        float64 `json:"fps"`
	SampleRate int     `json:"sample_rate"`
	Fit        string  `json:"fit,omitempty"` // 1.113: contain, crop, fit_width or fit_height; "" = contain
}

// Fits are MagicFit's values (1.113: contain too).
var Fits = []string{"contain", "crop", "fit_width", "fit_height"}

// FitOf is the fit a picture of clip c plays with: its own, else the sequence's, else contain.
func (t Target) FitOf(c Clip) string {
	switch {
	case c.Fit != "":
		return c.Fit
	case t.Fit != "":
		return t.Fit
	}
	return "contain"
}

// Dissolve is a clip's transition_in.
type Dissolve struct {
	Type   string `json:"type"`
	Frames int    `json:"frames"`
}

// ShotRef is a generation filling a slot: a New shot's run, or a Re-render batch's step. Status and Error are for
// answers only.
type ShotRef struct {
	RunID   string  `json:"run_id,omitempty"`
	BatchID string  `json:"batch_id,omitempty"`
	Step    string  `json:"step,omitempty"`
	Status  string  `json:"status,omitempty"`
	Error   *string `json:"error,omitempty"`
}

// Ref is the shot without its answer fields.
func (s ShotRef) Ref() ShotRef { return ShotRef{RunID: s.RunID, BatchID: s.BatchID, Step: s.Step} }

// Clip is a slot. Pointer fields are absent when nil (the reference's "key in clip").
type Clip struct {
	ID           string    `json:"id"`
	TakeID       *string   `json:"take_id"`
	In           *float64  `json:"in,omitempty"`
	Out          *float64  `json:"out,omitempty"`
	Hold         *float64  `json:"hold,omitempty"`
	At           *float64  `json:"at,omitempty"`
	GainDB       *float64  `json:"gain_db,omitempty"`
	Mute         *bool     `json:"mute,omitempty"`
	TransitionIn *Dissolve `json:"transition_in,omitempty"`
	Alternatives []string  `json:"alternatives"`
	Shot         *ShotRef  `json:"shot,omitempty"`
	Number       int       `json:"number,omitempty"` // V1: the shot number (API 1.29; Number gives it)
	Offline      bool      `json:"offline,omitempty"`
	Link         *string   `json:"link,omitempty"` // 1.50, an audio-track clip: the V1 clip it is linked to
	// 1.106: a clip with sound's fades and an audio-track clip's Crossfade into next, seconds (absent = none)
	FadeIn    *float64 `json:"fade_in,omitempty"`
	FadeOut   *float64 `json:"fade_out,omitempty"`
	Crossfade *float64 `json:"crossfade,omitempty"`
	// 1.113: speed fill (in..out retimed to fill hold) and a V1 picture's own fit ("" = absent)
	Speed string `json:"speed,omitempty"`
	Fit   string `json:"fit,omitempty"`
	// 1.115: turned off, kept in place (V1: black and silence for its length; an audio clip: silence)
	Off bool `json:"off,omitempty"`
	// 1.168: a slowed V1 video clip's new frames: rife or gimm (a fill version); "" = repeat (README, Slow-mo)
	Frames string `json:"frames,omitempty"`
}

// Slowed is whether c (normalized, on V1) is a fill clip playing slower than 1× (1.168, Slow-mo), in frames.
func (c Clip) Slowed(g Grid) bool {
	return c.Speed == "fill" && c.Hold != nil && g.F(val(c.Out))-g.F(val(c.In)) < g.F(*c.Hold)
}

// fill is whether c is a fill clip (1.113: timed by its hold, as an image).
func (c Clip) fill() bool { return c.Speed == "fill" && c.Hold != nil }

// Rate is a fill clip's rate, what it plays ÷ its length (1.113); 0 for any other clip.
func (c Clip) Rate() float64 {
	if c.Speed != "fill" || c.Hold == nil || *c.Hold == 0 {
		return 0
	}
	return (val(c.Out) - val(c.In)) / *c.Hold
}

// Ducking is a sequence's Duck music (1.106): music dips by DB wherever a voice clip plays.
type Ducking struct {
	On bool     `json:"on"`
	DB *float64 `json:"db,omitempty"`
}

// Amount is its dB (DuckDB without one).
func (k Ducking) Amount() float64 {
	if k.DB == nil {
		return DuckDB
	}
	return *k.DB
}

// Marker is a named point on the sequence (API 1.50).
type Marker struct {
	ID    string  `json:"id"`
	At    float64 `json:"at"`
	Name  *string `json:"name,omitempty"`
	Color *string `json:"color,omitempty"`
}

// Take returns the clip's take id, "" for an empty slot.
func (c Clip) Take() string {
	if c.TakeID == nil {
		return ""
	}
	return *c.TakeID
}

func (c Clip) din() int {
	if c.TransitionIn == nil {
		return 0
	}
	return c.TransitionIn.Frames
}

// Track is V1 (video) or an audio track.
type Track struct {
	Name   string   `json:"name,omitempty"`
	Kind   string   `json:"kind"`
	GainDB *float64 `json:"gain_db,omitempty"`
	Mute   *bool    `json:"mute,omitempty"`
	Clips  []Clip   `json:"clips"`
}

// Doc is a document: as written (DurationS and Frames ignored) or normalized.
type Doc struct {
	Target    Target   `json:"target"`
	Tracks    []Track  `json:"tracks"`
	DurationS float64  `json:"duration_s"`
	Frames    int      `json:"frames"`
	Markers   []Marker `json:"markers,omitempty"` // 1.50: absent = none
	Ducking   *Ducking `json:"ducking,omitempty"` // 1.106: absent = off
}

// Clone is a deep copy (through JSON: every float survives the round trip).
func (d Doc) Clone() Doc {
	raw, _ := json.Marshal(d)
	var out Doc
	_ = json.Unmarshal(raw, &out)
	return out
}

// Take is what the rules know of a take the document names (the caller's: one that is missing is offline or not
// found).
type Take struct {
	Kind       string     `json:"kind"`
	DurationS  float64    `json:"duration_s"`
	HasAudio   bool       `json:"has_audio"`
	Bytes      int64      `json:"bytes"`
	SampleRate *int       `json:"sample_rate,omitempty"` // an audio take's own rate (API 1.32), nil unknown
	Sound      string     `json:"sound,omitempty"`       // 1.106, an audio take's class: music, sound or voice (ducking)
	Stream     *Stream    `json:"stream,omitempty"`
	MadeWith   *MadeWith  `json:"made_with,omitempty"`
	FrameOf    *FrameOf   `json:"frame_of,omitempty"`
	SourceMap  *SourceMap `json:"source_map,omitempty"`
	// Width and Height are a picture take's own size (API 1.112: a Magic send fits it to the canvas; 0 unknown)
	Width  int `json:"width,omitempty"`
	Height int `json:"height,omitempty"`
	// FPS is a video take's own rate (1.113: made_at; 0 unknown)
	FPS float64 `json:"fps,omitempty"`
	// RevoiceOf is the take a revoiced take changed (1.123: replace takes it on a clip of that take)
	RevoiceOf string `json:"revoice_of,omitempty"`
	// UpscaleOf is the take an upscaled take upscaled (1.124: the same rule)
	UpscaleOf string `json:"upscale_of,omitempty"`
}

// SourceMap is how a take made from a media take lines up with it (API 1.19, Take.source_map): output time = source
// time + OffsetS; [NewInS, NewOutS) is the generated part.
type SourceMap struct {
	TakeID  string  `json:"take_id"`
	OffsetS float64 `json:"offset_s"`
	NewInS  float64 `json:"new_in_s"`
	NewOutS float64 `json:"new_out_s"`
}

// MadeWith is the part of a take's made_with re-render reads.
type MadeWith struct {
	WorkflowID string         `json:"workflow_id"`
	Inputs     map[string]any `json:"inputs"`
}

// FrameOf names the video take a frame take is the first or last frame of.
type FrameOf struct {
	TakeID string `json:"take_id"`
	At     string `json:"at"`
}

// Stream is a video's stream facts (defs.schema.json videoStream).
type Stream struct {
	Container       string         `json:"container"`
	Codec           string         `json:"codec"`
	Profile         string         `json:"profile"`
	Level           int            `json:"level"`
	PixFmt          string         `json:"pix_fmt"`
	Width           int            `json:"width"`
	Height          int            `json:"height"`
	SAR             *string        `json:"sar"`
	FieldOrder      *string        `json:"field_order"`
	FrameRate       string         `json:"frame_rate"`
	TimeBase        string         `json:"time_base"`
	Color           map[string]any `json:"color"`
	ExtradataSHA256 string         `json:"extradata_sha256"`
}

// Problem is one broken rule: its code, track and clip ("" for none).
type Problem struct{ Code, Track, Clip string }

// MarshalJSON writes the reference's [code, track, clip] with null for "".
func (p Problem) MarshalJSON() ([]byte, error) {
	null := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	return json.Marshal([]any{p.Code, null(p.Track), null(p.Clip)})
}

func val(p *float64) float64 {
	if p == nil {
		return 0
	}
	return *p
}

// Kind is a clip's kind: slot (an empty slot, or from 1.32 a New line's placeholder on an audio track), video, image
// or (1.32) audio; an offline clip by its fields (hold = image).
func Kind(c Clip, takes map[string]Take) string {
	tid := c.Take()
	if tid == "" {
		return "slot"
	}
	if tk, ok := takes[tid]; ok {
		return tk.Kind
	}
	if c.Hold != nil && c.Speed != "fill" { // a fill clip offline is still a video's (1.113)
		return "image"
	}
	return "video"
}

// Len is a clip's length in frames on the sequence (an audio-track clip: its end's frame minus its start's).
func Len(c Clip, kind string, g Grid, audio bool) int {
	if audio {
		return g.F(val(c.At)+audioS(c)) - g.F(val(c.At))
	}
	if kind == "video" && c.Hold == nil { // 1.113: a fill clip is timed by its hold
		return g.F(val(c.Out)) - g.F(val(c.In))
	}
	return g.F(val(c.Hold))
}

// audioS is an audio-track clip's length in seconds: out − in, or (1.32) a line placeholder's hold.
func audioS(c Clip) float64 {
	if c.Hold != nil {
		return *c.Hold
	}
	return val(c.Out) - val(c.In)
}

// aLen is an audio-track clip's length in target samples (a_len).
func aLen(c Clip, g Grid) int {
	if c.Hold != nil {
		return g.Smp(*c.Hold)
	}
	return g.Smp(val(c.Out)) - g.Smp(val(c.In))
}

// Normalize checks, snaps and fills a written document (t_normalize). takes: the caller's takes it names; a missing
// one is offline when previous (the stored revision) named it, else take_not_found.
func Normalize(doc Doc, takes map[string]Take, previous *Doc) (*Doc, []Problem) {
	var probs []Problem
	add := func(code, track, clip string) { probs = append(probs, Problem{code, track, clip}) }
	if raw, _ := json.Marshal(Doc{Target: doc.Target, Tracks: doc.Tracks, Markers: doc.Markers, Ducking: doc.Ducking}); len(raw) > MaxBytes {
		return nil, []Problem{{Code: "too_large"}}
	}
	tracks := doc.Tracks
	bad := len(tracks) == 0 || tracks[0].Kind != "video" || len(tracks) > 1+MaxAudioTracks
	for _, t := range tracks[min(1, len(tracks)):] {
		bad = bad || t.Kind != "audio"
	}
	if bad {
		return nil, []Problem{{Code: "track_layout"}}
	}
	total := 0
	for _, t := range tracks {
		total += len(t.Clips)
	}
	if total > MaxClips {
		return nil, []Problem{{Code: "too_many_clips"}}
	}
	g := NewGrid(doc.Target)
	known, shots := map[string]bool{}, map[string]ShotRef{}
	if previous != nil {
		for _, t := range previous.Tracks {
			for _, c := range t.Clips {
				known[c.Take()] = true
				for _, a := range c.Alternatives {
					known[a] = true
				}
				if c.Shot != nil {
					shots[c.ID] = c.Shot.Ref()
				}
			}
		}
	}
	type kc struct {
		n    Clip
		kind string
	}
	ids := map[string]bool{}
	var out []Track
	type end struct {
		track, clip string
		a, e        int
	}
	var ends []end
	v1ids := map[string]bool{}
	for _, c := range tracks[0].Clips {
		v1ids[c.ID] = true
	}
	for ti, t := range tracks {
		name, video := "V1", ti == 0
		if !video {
			name = "A" + strconv.Itoa(ti+1)
		}
		var clips []kc
		for _, c := range t.Clips {
			cid, tid := c.ID, c.Take()
			tk, has := takes[tid]
			kind := Kind(c, takes)
			if ids[cid] {
				add("duplicate_clip", name, cid)
			}
			ids[cid] = true
			if kind == "audio" && video { // 1.32: an audio take goes on A2-A9 only
				add("wrong_track", name, cid)
				continue
			}
			refs := slices.Clone(c.Alternatives)
			if tid != "" {
				refs = append([]string{tid}, refs...)
			}
			if slices.ContainsFunc(refs, func(x string) bool { _, in := takes[x]; return !in && !known[x] }) {
				add("take_not_found", name, cid)
			}
			if c.Shot != nil {
				if prev, ok := shots[cid]; !ok || prev != c.Shot.Ref() {
					add("shot_invalid", name, cid)
				}
			}
			n := Clip{ID: cid, TakeID: c.TakeID}
			switch {
			case kind == "video" || kind == "audio":
				fill := c.Speed == "fill" // 1.113: its own length in hold, what it plays in in / out
				if c.Hold != nil && !fill {
					add("hold_on_video", name, cid)
				}
				if fill && c.Hold == nil {
					add("hold_required", name, cid)
					continue
				}
				endS := c.Out
				if endS == nil && has {
					endS = new(tk.DurationS)
				}
				if endS == nil {
					add("out_required", name, cid)
					continue
				}
				if video {
					i, o := g.F(val(c.In)), g.F(*endS)
					if has && !(0 <= i && o-i >= 1 && o <= g.F(tk.DurationS)) {
						add("trim", name, cid)
					}
					n.In, n.Out = new(g.S(i)), new(g.S(o))
					if fill {
						speedRange(&n, c, o-i, g.F(*c.Hold), g, func(code string) { add(code, name, cid) })
					}
				} else {
					i, o := g.Smp(val(c.In)), g.Smp(*endS)
					if has && !(0 <= i && i < o && o <= g.Smp(tk.DurationS)) {
						add("trim", name, cid)
					}
					if has && kind == "video" && !tk.HasAudio {
						add("no_audio", name, cid)
					}
					if c.At == nil {
						add("at_required", name, cid)
						continue
					}
					n.In, n.Out, n.At = new(float64(i)/float64(g.sr)), new(float64(o)/float64(g.sr)), new(g.Snap(*c.At))
					if fill {
						speedRange(&n, c, o-i, g.Smp(g.Snap(*c.Hold)), g, func(code string) { add(code, name, cid) })
					}
				}
			case !video && !(kind == "slot" && c.Shot != nil): // 1.32: a New line placeholder is the exception
				add("wrong_track", name, cid)
				continue
			case !video:
				if c.In != nil || c.Out != nil {
					add("image_trim", name, cid)
				}
				if c.Hold == nil {
					add("hold_required", name, cid)
					continue
				}
				if c.At == nil {
					add("at_required", name, cid)
					continue
				}
				if g.F(*c.Hold) < 1 {
					add("hold", name, cid)
				}
				n.At, n.Hold = new(g.Snap(*c.At)), new(g.Snap(*c.Hold))
			default:
				if c.In != nil || c.Out != nil {
					add("image_trim", name, cid)
				}
				if c.Hold == nil {
					add("hold_required", name, cid)
					continue
				}
				if g.F(*c.Hold) < 1 {
					add("hold", name, cid)
				}
				n.Hold = new(g.Snap(*c.Hold))
			}
			if c.Speed != "" && kind != "video" && kind != "audio" { // 1.113: an image or an empty slot has no time
				add("speed_clip", name, cid)
			}
			if c.Fit != "" { // 1.113: a picture on V1 only
				if video && (kind == "video" || kind == "image") {
					n.Fit = c.Fit
				} else {
					add("fit_clip", name, cid)
				}
			}
			if c.Frames != "" && c.Frames != "repeat" { // 1.168: a slowed V1 video clip's fill (README, Slow-mo)
				if !video || kind != "video" {
					add("frames_clip", name, cid)
				} else if n.Slowed(g) { // not slowed (1× or faster): dropped, the original plays
					n.Frames = c.Frames
				}
			}
			n.GainDB, n.Mute, n.Off = new(val(c.GainDB)), new(c.Mute != nil && *c.Mute), c.Off
			if c.Link != nil { // 1.50: an audio-track clip linked to a V1 clip
				if video {
					add("link_track", name, cid)
				} else if !v1ids[*c.Link] {
					add("link_not_v1", name, cid)
				}
				link := *c.Link
				n.Link = &link
			}
			if c.TransitionIn != nil {
				if video {
					d := *c.TransitionIn
					n.TransitionIn = &d
				} else {
					add("dissolve_track", name, cid)
				}
			}
			for k, p := range map[string]*float64{"fade_in": c.FadeIn, "fade_out": c.FadeOut, "crossfade": c.Crossfade} {
				switch { // 1.106: on a clip with sound; a crossfade off V1
				case p == nil || *p == 0:
				case k == "crossfade" && video:
					add("crossfade_track", name, cid)
				case kind != "video" && kind != "audio":
					add("fade_clip", name, cid)
				case k == "fade_in":
					n.FadeIn = new(*p)
				case k == "fade_out":
					n.FadeOut = new(*p)
				default:
					n.Crossfade = new(*p)
				}
			}
			alts, all := []string{}, slices.Clone(c.Alternatives)
			if tid != "" {
				all = append(all, tid)
			}
			for _, a := range all {
				if !slices.Contains(alts, a) {
					alts = append(alts, a)
				}
			}
			for len(alts) > MaxAlts { // the oldest that is not the current one goes
				i := slices.IndexFunc(alts, func(a string) bool { return a != tid })
				alts = slices.Delete(alts, i, i+1)
			}
			n.Alternatives = alts
			if c.Shot != nil {
				ref := c.Shot.Ref()
				n.Shot = &ref
			}
			if video {
				n.Number = c.Number
			}
			if tid != "" && !has {
				n.Offline = true
			}
			clips = append(clips, kc{n, kind})
		}
		if video {
			pos := 0
			for i := range clips {
				clips[i].n.At = new(g.S(pos))
				pos += Len(clips[i].n, clips[i].kind, g, false)
				fades(&clips[i].n, Len(clips[i].n, clips[i].kind, g, false), g)
			}
			din := make([]int, len(clips)+1)
			for k, c := range clips {
				din[k] = c.n.din()
			}
			for k, c := range clips {
				n, kind, d := c.n, c.kind, din[k]
				switch {
				case d != 0 && k == 0:
					add("dissolve_first", name, n.ID)
				case d != 0 && (kind == "slot" || clips[k-1].kind == "slot"):
					add("dissolve_gap", name, n.ID)
				case d != 0:
					p, pk := clips[k-1].n, clips[k-1].kind
					ptk, phas := takes[p.Take()]
					// 1.113: a fill clip holds its first and last frames
					if (pk == "video" && phas && p.Hold == nil && g.F(val(p.Out))+d/2 > g.F(ptk.DurationS)) || (kind == "video" && n.Hold == nil && g.F(val(n.In))-d/2 < 0) {
						add("dissolve_handles", name, n.ID)
					}
				}
				half := din[k+1] / 2
				if k > 0 {
					half += din[k] / 2
				}
				if half != 0 && half > Len(n, kind, g, false) {
					add("dissolve_length", name, n.ID)
				}
			}
		} else {
			slices.SortStableFunc(clips, func(a, b kc) int { return cmp.Compare(*a.n.At, *b.n.At) })
			prevEnd, seen := 0, false
			for _, c := range clips {
				a := g.Smp(*c.n.At)
				e := a + aLen(c.n, g)
				if seen && a < prevEnd {
					add("overlap", name, c.n.ID)
				}
				prevEnd, seen = max(e, prevEnd), true
				ends = append(ends, end{name, c.n.ID, a, e})
			}
			for i := range clips { // 1.106: fades clamped; a crossfade into the clip on its end frame, else dropped
				n := &clips[i].n
				ln := Len(*n, "video", g, true)
				fades(n, ln, g)
				if n.Crossfade == nil {
					continue
				}
				d := 0
				for j, m := range clips {
					if j != i && g.F(*m.n.At) == g.F(*n.At)+ln {
						d = min(g.F(*n.Crossfade), ln, Len(m.n, "video", g, true))
						break
					}
				}
				n.Crossfade = nil
				if d > 0 {
					n.Crossfade = new(g.S(d))
				}
			}
		}
		nt := Track{Name: name, Kind: t.Kind, GainDB: new(val(t.GainDB)), Mute: new(t.Mute != nil && *t.Mute), Clips: []Clip{}}
		for _, c := range clips {
			nt.Clips = append(nt.Clips, c.n)
		}
		out = append(out, nt)
	}
	frames := 0
	if v1 := out[0].Clips; len(v1) > 0 {
		last := v1[len(v1)-1]
		frames = g.F(*last.At) + Len(last, Kind(last, takes), g, false)
		for _, e := range ends {
			// alpha.11 row 5: an audio-track clip may run past the picture's end (a music or voiceover tail; the
			// export trims it to the picture); from 1.135 one starting at or after the end is past_end.
			if e.a >= g.Smp(g.S(frames)) {
				add("past_end", e.track, e.clip)
			}
		}
	} else {
		for _, e := range ends {
			frames = max(frames, g.F(float64(e.e)/float64(g.sr)))
		}
	}
	var marks []Marker // 1.50: snapped to frames, sorted by time then id; none = no markers
	if len(doc.Markers) > MaxMarkers {
		add("too_many_markers", "", "")
	}
	mids := map[string]bool{}
	for _, m := range doc.Markers {
		if mids[m.ID] {
			add("duplicate_marker", "", m.ID)
		}
		mids[m.ID] = true
		if len(out[0].Clips) > 0 && g.F(m.At) > frames {
			add("marker_past_end", "", m.ID)
		}
		marks = append(marks, Marker{ID: m.ID, At: g.Snap(m.At), Name: m.Name, Color: m.Color})
	}
	slices.SortStableFunc(marks, func(a, b Marker) int { return cmp.Or(cmp.Compare(a.At, b.At), cmp.Compare(a.ID, b.ID)) })
	if len(probs) > 0 {
		slices.SortStableFunc(probs, func(a, b Problem) int {
			return cmp.Or(cmp.Compare(a.Code, b.Code), cmp.Compare(a.Track, b.Track), cmp.Compare(a.Clip, b.Clip))
		})
		return nil, probs
	}
	return &Doc{Target: doc.Target, Tracks: out, DurationS: g.S(frames), Frames: frames, Markers: marks, Ducking: doc.Ducking}, nil
}

// speedRange gives n a fill clip's hold and speed (1.113) and checks its rate: span (what it plays) against ln (its
// length), frames on V1, samples on an audio track, within SpeedMin-SpeedMax compared exactly.
func speedRange(n *Clip, c Clip, span, ln int, g Grid, add func(string)) {
	if g.F(*c.Hold) < 1 {
		add("hold")
	}
	n.Hold, n.Speed = new(g.Snap(*c.Hold)), "fill"
	if float64(span) > SpeedMax*float64(ln) || float64(span) < SpeedMin*float64(ln) {
		add("speed_range")
	}
}

// fades snaps and clamps a clip's fades to its length ln frames (1.106): fade_in ≤ ln, fade_out ≤ ln − fade_in; 0 is
// absent.
func fades(n *Clip, ln int, g Grid) {
	fi := min(g.F(val(n.FadeIn)), ln)
	fo := min(g.F(val(n.FadeOut)), ln-fi)
	n.FadeIn, n.FadeOut = nil, nil
	if fi > 0 {
		n.FadeIn = new(g.S(fi))
	}
	if fo > 0 {
		n.FadeOut = new(g.S(fo))
	}
}

// Number gives V1's shot numbers as studio stores doc over stored (nil: a new sequence; contracts/README.md,
// Timeline rules: shot numbers): a clip id stored V1 has keeps its number, a clip carrying a number no other has keeps
// it (undo bringing a removed clip back), any other gets the highest so far + 1, in order.
func Number(doc *Doc, stored *Doc) {
	if len(doc.Tracks) == 0 {
		return
	}
	was, top := map[string]int{}, 0
	if stored != nil && len(stored.Tracks) > 0 {
		for _, c := range stored.Tracks[0].Clips {
			was[c.ID], top = c.Number, max(top, c.Number)
		}
	}
	clips, used := doc.Tracks[0].Clips, map[int]bool{}
	for i := range clips {
		if n := was[clips[i].ID]; n > 0 {
			clips[i].Number, used[n] = n, true
		}
	}
	for i := range clips {
		c := &clips[i]
		if was[c.ID] > 0 {
			continue
		}
		if c.Number > 0 && !used[c.Number] {
			used[c.Number] = true
		} else {
			c.Number = 0
		}
	}
	for n := range used {
		top = max(top, n)
	}
	for i := range clips {
		if clips[i].Number == 0 {
			top++
			clips[i].Number = top
		}
	}
}
