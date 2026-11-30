package timeline

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"slices"
)

// The agents' reads of a document (contracts/README.md, Timeline: edits by ops; API 1.49): the diff an /edits call
// answers, the agent view and what V1 shows at a time. Each is check.py's function of the same name, held to it by
// fixtures/timelines/{diffs,agent_view,frame_time}.json.

// Diff is t_diff: what changed from one normalized document to another, by clip id.
type Diff struct {
	Added    []string   `json:"added"`
	Removed  []string   `json:"removed"`
	Changed  []Change   `json:"changed"`
	Tracks   TrackDiff  `json:"tracks"`
	Duration [2]float64 `json:"duration"`
	Markers  TrackDiff  `json:"markers"`           // 1.50: markers by id (changed: at, name, color)
	Ducking  []*Ducking `json:"ducking,omitempty"` // 1.106: [before, after], only when it changed
	Target   []Target   `json:"target,omitempty"`  // 1.113: [before, after], only when it changed (the canvas op)
}

// Change is one clip's, track's or (1.50) marker's changed fields, each [before, after] (absent = null).
type Change struct {
	Clip   string            `json:"clip,omitempty"`
	Track  string            `json:"track,omitempty"`
	Marker string            `json:"marker,omitempty"`
	Fields map[string][2]any `json:"fields"`
}

// TrackDiff is the tracks part of a Diff, by name.
type TrackDiff struct {
	Added   []string `json:"added"`
	Removed []string `json:"removed"`
	Changed []Change `json:"changed"`
}

var diffFields = []string{"take_id", "in", "out", "hold", "at", "gain_db", "mute", "transition_in", "alternatives",
	"shot", "offline", "track", "link", "fade_in", "fade_out", "crossfade", "speed", "fit", "off"} // link: 1.50; the fades:
// 1.106; speed and fit: 1.113; off: 1.115

// fieldsOf is v as JSON fields (numbers as float64, as the reference compares them).
func fieldsOf(v any) map[string]any {
	raw, _ := json.Marshal(v)
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	if a, ok := m["alternatives"]; ok && a == nil {
		m["alternatives"] = []any{}
	}
	return m
}

// changes is the fields among keys that differ between a and b.
func changes(a, b map[string]any, keys []string) map[string][2]any {
	out := map[string][2]any{}
	for _, k := range keys {
		if !reflect.DeepEqual(a[k], b[k]) {
			out[k] = [2]any{a[k], b[k]}
		}
	}
	return out
}

// DiffDocs is t_diff(before, after).
func DiffDocs(before, after Doc) Diff {
	type entry struct {
		id     string
		fields map[string]any
	}
	clips := func(d Doc) []entry {
		var out []entry
		for _, t := range d.Tracks {
			for _, c := range t.Clips {
				f := fieldsOf(c)
				f["track"] = t.Name
				out = append(out, entry{c.ID, f})
			}
		}
		return out
	}
	a, b := clips(before), clips(after)
	find := func(list []entry, id string) int {
		return slices.IndexFunc(list, func(e entry) bool { return e.id == id })
	}
	out := Diff{Added: []string{}, Removed: []string{}, Changed: []Change{},
		Tracks:   TrackDiff{Added: []string{}, Removed: []string{}, Changed: []Change{}},
		Duration: [2]float64{before.DurationS, after.DurationS}}
	for _, e := range b {
		if i := find(a, e.id); i < 0 {
			out.Added = append(out.Added, e.id)
		} else if f := changes(a[i].fields, e.fields, diffFields); len(f) > 0 {
			out.Changed = append(out.Changed, Change{Clip: e.id, Fields: f})
		}
	}
	for _, e := range a {
		if find(b, e.id) < 0 {
			out.Removed = append(out.Removed, e.id)
		}
	}
	track := func(d Doc, name string) int {
		return slices.IndexFunc(d.Tracks, func(t Track) bool { return t.Name == name })
	}
	for _, t := range after.Tracks {
		if i := track(before, t.Name); i < 0 {
			out.Tracks.Added = append(out.Tracks.Added, t.Name)
		} else if f := changes(fieldsOf(before.Tracks[i]), fieldsOf(t), []string{"gain_db", "mute"}); len(f) > 0 {
			out.Tracks.Changed = append(out.Tracks.Changed, Change{Track: t.Name, Fields: f})
		}
	}
	for _, t := range before.Tracks {
		if track(after, t.Name) < 0 {
			out.Tracks.Removed = append(out.Tracks.Removed, t.Name)
		}
	}
	out.Markers = TrackDiff{Added: []string{}, Removed: []string{}, Changed: []Change{}}
	marker := func(d Doc, id string) int {
		return slices.IndexFunc(d.Markers, func(m Marker) bool { return m.ID == id })
	}
	for _, m := range after.Markers {
		if i := marker(before, m.ID); i < 0 {
			out.Markers.Added = append(out.Markers.Added, m.ID)
		} else if f := changes(fieldsOf(before.Markers[i]), fieldsOf(m), []string{"at", "name", "color"}); len(f) > 0 {
			out.Markers.Changed = append(out.Markers.Changed, Change{Marker: m.ID, Fields: f})
		}
	}
	for _, m := range before.Markers {
		if marker(after, m.ID) < 0 {
			out.Markers.Removed = append(out.Markers.Removed, m.ID)
		}
	}
	if !reflect.DeepEqual(fieldsOf(before)["ducking"], fieldsOf(after)["ducking"]) {
		out.Ducking = []*Ducking{before.Ducking, after.Ducking}
	}
	if before.Target != after.Target {
		out.Target = []Target{before.Target, after.Target}
	}
	return out
}

// AgentClip is one clip of the agent view.
type AgentClip struct {
	ID           string   `json:"id"`
	Track        string   `json:"track"`
	Index        int      `json:"index"`
	TakeID       *string  `json:"take_id"`
	Kind         string   `json:"kind"`
	In           *float64 `json:"in"`
	Out          *float64 `json:"out"`
	Hold         *float64 `json:"hold"`
	At           float64  `json:"at"`
	End          float64  `json:"end"`
	Length       float64  `json:"length"`
	AtF          int      `json:"at_f"`
	EndF         int      `json:"end_f"`
	LengthF      int      `json:"length_f"`
	GainDB       float64  `json:"gain_db"`
	Mute         bool     `json:"mute"`
	TransitionIn *int     `json:"transition_in"`
	Alternatives []string `json:"alternatives"`
	Shot         *ShotRef `json:"shot"`
	Number       *int     `json:"number"`
	Offline      bool     `json:"offline"`
	Link         *string  `json:"link"` // 1.50
	// 1.106: a clip's fades and Crossfade into next (with how it plays), an audio take's class
	FadeIn        *float64 `json:"fade_in,omitempty"`
	FadeOut       *float64 `json:"fade_out,omitempty"`
	Crossfade     *float64 `json:"crossfade,omitempty"`
	CrossfadeMode string   `json:"crossfade_mode,omitempty"`
	Sound         string   `json:"sound,omitempty"`
	// 1.113: a fill clip's speed and rate, a clip's own fit, a V1 picture made at another size or fps
	Speed  string  `json:"speed,omitempty"`
	Rate   float64 `json:"rate,omitempty"`
	Fit    string  `json:"fit,omitempty"`
	MadeAt *MadeAt `json:"made_at,omitempty"`
	// 1.115: a turned-off clip only; a V1 video clip's take has sound (Detach sound offers it)
	Off      bool  `json:"off,omitempty"`
	HasAudio *bool `json:"has_audio,omitempty"`
}

// fitWords are a fit's words in a History row (1.113).
var fitWords = map[string]string{"contain": "fit", "crop": "crop", "fit_width": "fit width", "fit_height": "fit height"}

// CanvasSummary is a sequence's canvas change as its History row says it (1.113): "Sequence 1280 × 720 · 24 fps →
// 1080 × 1920 · 30 fps, crop", or "Sequence fit: crop" when only the fit changed; "" when nothing changed.
func CanvasSummary(was, now Target) string {
	fit := func(t Target) string { return fitWords[t.FitOf(Clip{})] }
	if was.Width == now.Width && was.Height == now.Height && was.FPS == now.FPS {
		if fit(was) == fit(now) {
			return ""
		}
		return "Sequence fit: " + fit(now)
	}
	return fmt.Sprintf("Sequence %d × %d · %g fps → %d × %d · %g fps, %s", was.Width, was.Height, was.FPS,
		now.Width, now.Height, now.FPS, fit(now))
}

// MadeAt is the size and (a video) fps a workflow made a take at (1.113).
type MadeAt struct {
	Width  int      `json:"width"`
	Height int      `json:"height"`
	FPS    *float64 `json:"fps"`
}

// MadeAtOf is t_made_at: tk's size and fps when a workflow made it (made_with) for another size or (a video) fps
// than target's, else nil. An upload, import, export or bake never was made for a size.
func MadeAtOf(tk Take, kind string, target Target) *MadeAt {
	if tk.MadeWith == nil || (kind != "video" && kind != "image") || tk.Width == 0 {
		return nil
	}
	var fps *float64
	if kind == "video" && tk.FPS != 0 {
		fps = new(tk.FPS)
	}
	if tk.Width == target.Width && tk.Height == target.Height && (fps == nil || math.Abs(*fps-target.FPS) < 1e-6) {
		return nil
	}
	return &MadeAt{tk.Width, tk.Height, fps}
}

// AgentMarker is one marker of the agent view (1.50).
type AgentMarker struct {
	ID    string  `json:"id"`
	At    float64 `json:"at"`
	AtF   int     `json:"at_f"`
	Name  *string `json:"name"`
	Color *string `json:"color"`
}

// AgentTrack is one track of the agent view.
type AgentTrack struct {
	Name   string  `json:"name"`
	Kind   string  `json:"kind"`
	GainDB float64 `json:"gain_db"`
	Mute   bool    `json:"mute"`
	Clips  int     `json:"clips"`
}

// AgentView is t_agent_view: a normalized document flat for an agent.
type AgentView struct {
	Target    Target              `json:"target"`
	DurationS float64             `json:"duration_s"`
	Frames    int                 `json:"frames"`
	Tracks    []AgentTrack        `json:"tracks"`
	Clips     []AgentClip         `json:"clips"`
	Links     map[string][]string `json:"links"`             // 1.50: each V1 clip's linked sound clips, in track order
	Markers   []AgentMarker       `json:"markers"`           // 1.50
	Ducking   *Ducking            `json:"ducking,omitempty"` // 1.106: when the sequence has it
}

// Agent is t_agent_view(doc, takes).
func Agent(doc Doc, takes map[string]Take) AgentView {
	g := NewGrid(doc.Target)
	out := AgentView{Target: doc.Target, DurationS: doc.DurationS, Frames: doc.Frames, Tracks: []AgentTrack{}, Clips: []AgentClip{},
		Links: map[string][]string{}, Markers: []AgentMarker{}, Ducking: doc.Ducking}
	for ti, t := range doc.Tracks {
		out.Tracks = append(out.Tracks, AgentTrack{Name: t.Name, Kind: t.Kind, GainDB: val(t.GainDB), Mute: t.Mute != nil && *t.Mute,
			Clips: len(t.Clips)})
		for i, c := range t.Clips {
			kind, a := Kind(c, takes), g.F(val(c.At))
			ln := Len(c, kind, g, ti > 0)
			ac := AgentClip{ID: c.ID, Track: t.Name, Index: i, TakeID: c.TakeID, Kind: kind, In: c.In, Out: c.Out, Hold: c.Hold,
				At: val(c.At), AtF: a, EndF: a + ln, LengthF: ln, GainDB: val(c.GainDB), Mute: c.Mute != nil && *c.Mute,
				Alternatives: append([]string{}, c.Alternatives...), Shot: c.Shot, Offline: c.Offline, Link: c.Link}
			if c.Link != nil {
				out.Links[*c.Link] = append(out.Links[*c.Link], c.ID)
			}
			switch {
			case ti == 0:
				ac.Length, ac.End = g.S(ln), g.S(a+ln)
			case c.Hold != nil:
				ac.Length, ac.End = *c.Hold, ac.At+*c.Hold
			default:
				ac.Length = val(c.Out) - val(c.In)
				ac.End = ac.At + ac.Length
			}
			if c.TransitionIn != nil {
				ac.TransitionIn = &c.TransitionIn.Frames
			}
			if c.Number > 0 {
				ac.Number = &c.Number
			}
			ac.FadeIn, ac.FadeOut, ac.Crossfade = c.FadeIn, c.FadeOut, c.Crossfade // 1.106
			if x := Xfade(doc, c, takes); ti > 0 && x != nil {
				ac.CrossfadeMode = x.Mode()
			}
			if ti > 0 && kind == "audio" {
				ac.Sound = takes[c.Take()].Sound
			}
			if c.Speed != "" { // 1.113
				ac.Speed, ac.Rate = c.Speed, c.Rate()
			}
			ac.Fit = c.Fit
			if tk, ok := takes[c.Take()]; ok && ti == 0 {
				ac.MadeAt = MadeAtOf(tk, kind, doc.Target)
				if kind == "video" {
					ac.HasAudio = new(tk.HasAudio)
				}
			}
			ac.Off = c.Off
			out.Clips = append(out.Clips, ac)
		}
	}
	for _, m := range doc.Markers {
		out.Markers = append(out.Markers, AgentMarker{ID: m.ID, At: m.At, AtF: g.F(m.At), Name: m.Name, Color: m.Color})
	}
	return out
}

// FrameTime is frame_at_time's answer: what V1 shows at a time.
type FrameTime struct {
	Empty   bool     `json:"empty"`
	Clip    *string  `json:"clip"`
	TakeID  *string  `json:"take_id"`
	Kind    *string  `json:"kind"`
	T       *float64 `json:"t"`
	Shown   *string  `json:"shown"`
	ShownT  *float64 `json:"shown_t"`
	Offline bool     `json:"offline,omitempty"`
}

// FrameAtTime is frame_at_time(doc, t, takes): the V1 clip under frames(t), no dissolve composited; a video's nearer
// stored frame, first (0) or last (seconds(frames(duration) − 1); a tie: first).
func FrameAtTime(doc Doc, t float64, takes map[string]Take) FrameTime {
	g := NewGrid(doc.Target)
	f, out := g.F(t), FrameTime{Empty: true}
	str := func(s string) *string { return &s }
	for _, c := range doc.Tracks[0].Clips {
		kind, a := Kind(c, takes), g.F(val(c.At))
		if a > f || f >= a+Len(c, kind, g, false) {
			continue
		}
		out.Clip = str(c.ID)
		if kind == "slot" || c.Off { // 1.115: an off clip shows nothing, as an empty slot
			return out
		}
		out.Empty, out.TakeID, out.Kind = false, c.TakeID, str(kind)
		switch {
		case c.Offline:
			out.Offline = true
		case kind == "image":
			out.Shown = str("image")
		default:
			src, last := Src(c, f, a, g), g.S(g.F(takes[c.Take()].DurationS)-1)
			out.T, out.Shown, out.ShownT = &src, str("last"), &last
			if 2*g.F(src) <= g.F(last) {
				out.Shown, out.ShownT = str("first"), new(0.0)
			}
		}
		return out
	}
	return out
}
