// Package mixer is a mix's document and the named ops that edit it (contracts/README.md "Mixer", API 1.148; plan 64
// phase 2): tracks of audio clips with their strips (gain, pan, mute, solo, EQ, compressor, reverb send, delay,
// limiter, automation), the master, sections and the tempo. Pure: no database. Times are seconds on the mix.
package mixer

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
)

// Limits of one mix.
const (
	MaxTracks   = 16
	MaxClips    = 1000
	MaxSections = 64
	MaxPoints   = 500
	MaxSeconds  = 3600.0 // every time on a mix
)

// Values the document takes.
var (
	Stems       = []string{"vocals", "drums", "bass", "guitar", "piano", "other"}
	Colours     = []string{"teal", "amber", "rose", "sky", "emerald", "indigo"}
	Notes       = []string{"1/4", "1/8", "1/8.", "1/16"}
	ReverbKinds = []string{"room", "hall", "plate"}
	Lanes       = []string{"volume", "pan", "reverb", "delay"}
	LUFS        = []float64{-14, -16, -9}
)

var (
	idPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

// Doc is one mix (MixDoc).
type Doc struct {
	BPM        *float64  `json:"bpm,omitempty"` // absent: 120 for a synced delay
	ReverbKind string    `json:"reverb_kind"`   // the one reverb bus's room
	Sections   []Section `json:"sections"`
	Tracks     []*Track  `json:"tracks"`
	Master     Master    `json:"master"`
}

// Section is a named marker; it runs to the next one (or the mix's end).
type Section struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	At   float64 `json:"at"`
}

// Track is one track and its strip; its place in Doc.Tracks is its order.
type Track struct {
	ID         string             `json:"id"`
	Name       string             `json:"name"`
	Stem       *string            `json:"stem,omitempty"`   // a stem's part (Split stems)
	Colour     *string            `json:"colour,omitempty"` // absent: by stem, else by place
	GainDB     float64            `json:"gain_db"`
	Pan        float64            `json:"pan"` // -100 (L) .. 100 (R)
	Mute       bool               `json:"mute"`
	Solo       bool               `json:"solo"`
	Off        bool               `json:"off,omitempty"` // turned off: kept in place, silent in play, render and export
	Clips      []*Clip            `json:"clips"`         // in time order, never overlapping
	EQ         *EQ                `json:"eq,omitempty"`
	Compressor *Compressor        `json:"compressor,omitempty"`
	Reverb     *Reverb            `json:"reverb,omitempty"`
	Delay      *Delay             `json:"delay,omitempty"`
	Limiter    *Limiter           `json:"limiter,omitempty"`
	Automation map[string][]Point `json:"automation,omitempty"` // volume (dB), pan, reverb (send dB), delay (mix %)
}

// Clip is a span of a take placed on a track: the take from In to Out seconds, starting at At on the mix.
type Clip struct {
	ID      string   `json:"id"`
	TakeID  string   `json:"take_id"`
	At      float64  `json:"at"`
	In      float64  `json:"in"`
	Out     float64  `json:"out"`
	GainDB  *float64 `json:"gain_db,omitempty"`
	FadeIn  *float64 `json:"fade_in,omitempty"`
	FadeOut *float64 `json:"fade_out,omitempty"`
	// API 1.155: an equal-power crossfade of this many seconds into the clip starting at its end, centred on the cut
	Crossfade *float64 `json:"crossfade,omitempty"`
}

// End is the clip's end on the mix.
func (c *Clip) End() float64 { return c.At + c.Out - c.In }

// MaxCrossfade is a clip's longest crossfade, seconds.
const MaxCrossfade = 1.0

// touches is whether clip b starts where a ends (within 1 ms).
func touches(a, b *Clip) bool { return math.Abs(b.At-a.End()) < 0.0005 }

// Xfades are the crossfades at clip k's edges on t (API 1.155): into it (the clip before's, when that one ends where
// k starts) and out of it (its own, when the next starts at its end); 0 none. Each plays half of it past the cut.
func Xfades(t *Track, k int) (in, out float64) {
	c := t.Clips[k]
	if k > 0 && t.Clips[k-1].Crossfade != nil && touches(t.Clips[k-1], c) {
		in = *t.Clips[k-1].Crossfade
	}
	if k+1 < len(t.Clips) && c.Crossfade != nil && touches(c, t.Clips[k+1]) {
		out = *c.Crossfade
	}
	return in, out
}

// dropCrossfades takes off every crossfade that no longer plays: no clip starts at its clip's end, or the next clip
// has less than half of it before its in (API 1.155; never a refusal, as the Timeline's).
func dropCrossfades(d *Doc) {
	for _, t := range d.Tracks {
		for k, c := range t.Clips {
			if c.Crossfade == nil {
				continue
			}
			if k+1 >= len(t.Clips) || !touches(c, t.Clips[k+1]) || t.Clips[k+1].In < *c.Crossfade/2-1e-9 {
				c.Crossfade = nil
			}
		}
	}
}

// EQ is a 3-band EQ (low shelf, peak, high shelf).
type EQ struct {
	On     bool    `json:"on"`
	LowDB  float64 `json:"low_db"`
	MidDB  float64 `json:"mid_db"`
	HighDB float64 `json:"high_db"`
	LowHz  float64 `json:"low_hz"`
	MidHz  float64 `json:"mid_hz"`
	HighHz float64 `json:"high_hz"`
}

// Compressor is a track's compressor.
type Compressor struct {
	On          bool    `json:"on"`
	ThresholdDB float64 `json:"threshold_db"`
	Ratio       float64 `json:"ratio"`
	MakeupDB    float64 `json:"makeup_db"`
}

// Reverb is a track's send to the reverb bus.
type Reverb struct {
	On     bool    `json:"on"`
	SendDB float64 `json:"send_db"`
}

// Delay is a track's delay: a time in ms or a note synced to the bpm.
type Delay struct {
	On       bool     `json:"on"`
	TimeMS   *float64 `json:"time_ms,omitempty"`
	Note     *string  `json:"note,omitempty"`
	Feedback float64  `json:"feedback"` // %
	Mix      float64  `json:"mix"`      // %
	PingPong bool     `json:"ping_pong"`
}

// Limiter is a track's or the master's limiter.
type Limiter struct {
	On        bool    `json:"on"`
	CeilingDB float64 `json:"ceiling_db"`
	ReleaseMS float64 `json:"release_ms"`
}

// Reference is the master's reference track to match (tone, width, loudness).
type Reference struct {
	TakeID   string  `json:"take_id"`
	Strength float64 `json:"strength"` // %
	Match    bool    `json:"match"`
}

// Master is the master strip.
type Master struct {
	GainDB    float64    `json:"gain_db"`
	LUFS      *float64   `json:"lufs"` // -14, -16 or -9; null: as mixed
	Limiter   *Limiter   `json:"limiter,omitempty"`
	Reference *Reference `json:"reference,omitempty"`
}

// Point is one automation point: v at t seconds.
type Point struct {
	T float64 `json:"t"`
	V float64 `json:"v"`
}

// Effect defaults, as a new chip starts.
func newEQ() *EQ { return &EQ{On: true, LowHz: 120, MidHz: 1200, HighHz: 8000} }
func newCompressor() *Compressor {
	return &Compressor{On: true, ThresholdDB: -18, Ratio: 3}
}
func newReverb() *Reverb { return &Reverb{On: true, SendDB: -18} }
func newDelay() *Delay {
	n := "1/8"
	return &Delay{On: true, Note: &n, Feedback: 35, Mix: 20}
}
func newLimiter() *Limiter { return &Limiter{On: true, CeilingDB: -1, ReleaseMS: 50} }

// Empty is a new mix: no tracks, the master at -14 LUFS with its limiter on.
func Empty() Doc {
	lufs := -14.0
	return Doc{Master: Master{LUFS: &lufs, Limiter: newLimiter()}}.filled()
}

// filled gives nil lists their empty value and an unset reverb room its default.
func (d Doc) filled() Doc {
	if d.ReverbKind == "" {
		d.ReverbKind = "hall"
	}
	if d.Sections == nil {
		d.Sections = []Section{}
	}
	if d.Tracks == nil {
		d.Tracks = []*Track{}
	}
	for _, t := range d.Tracks {
		if t.Clips == nil {
			t.Clips = []*Clip{}
		}
		if len(t.Automation) == 0 {
			t.Automation = nil
		}
	}
	return d
}

// Clone is a deep copy of d.
func (d Doc) Clone() Doc {
	data, _ := json.Marshal(d)
	var out Doc
	_ = json.Unmarshal(data, &out)
	return out.filled()
}

// Parse decodes a stored or given document strictly (unknown fields refused).
func Parse(data []byte) (Doc, error) {
	var d Doc
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&d); err != nil {
		return Doc{}, err
	}
	return d.filled(), nil
}

// Duration is the mix's length: its last clip's end.
func (d Doc) Duration() float64 {
	n := 0.0
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			n = max(n, c.End())
		}
	}
	return round(n)
}

// Clips is how many clips the mix has.
func (d Doc) Clips() int {
	n := 0
	for _, t := range d.Tracks {
		n += len(t.Clips)
	}
	return n
}

// TakeIDs is every take the document names (clips, then the reference), each once.
func TakeIDs(d Doc) []string {
	var out []string
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			if !slices.Contains(out, c.TakeID) {
				out = append(out, c.TakeID)
			}
		}
	}
	if r := d.Master.Reference; r != nil && !slices.Contains(out, r.TakeID) {
		out = append(out, r.TakeID)
	}
	return out
}

// round is t to the millisecond.
func round(t float64) float64 { return math.Round(t*1000) / 1000 }

func (d *Doc) track(id string) *Track {
	for _, t := range d.Tracks {
		if t.ID == id {
			return t
		}
	}
	return nil
}

// Clip is clip id and its track (nil, nil: none).
func (d *Doc) Clip(id string) (*Clip, *Track) { return d.clip(id) }

// clip is clip id and its track.
func (d *Doc) clip(id string) (*Clip, *Track) {
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			if c.ID == id {
				return c, t
			}
		}
	}
	return nil, nil
}

func (d *Doc) ids() []string {
	var out []string
	for _, t := range d.Tracks {
		out = append(out, t.ID)
		for _, c := range t.Clips {
			out = append(out, c.ID)
		}
	}
	for _, s := range d.Sections {
		out = append(out, s.ID)
	}
	return out
}

// FreshID is prefix plus the lowest number no id on d (nor taken) uses: t1, c3, s2.
func (d *Doc) FreshID(prefix string, taken ...string) string {
	used := append(d.ids(), taken...)
	for n := 1; ; n++ {
		if id := fmt.Sprintf("%s%d", prefix, n); !slices.Contains(used, id) {
			return id
		}
	}
}

// in is whether v is in [lo, hi].
func in(v, lo, hi float64) bool { return v >= lo && v <= hi && !math.IsNaN(v) }

// laneRange is each automation lane's values.
var laneRange = map[string][2]float64{"volume": {-60, 12}, "pan": {-100, 100}, "reverb": {-60, 0}, "delay": {0, 100}}

// checkEffects is "" or why a track's effects break a rule.
func checkEffects(t *Track) string {
	if e := t.EQ; e != nil {
		switch {
		case !in(e.LowDB, -18, 18) || !in(e.MidDB, -18, 18) || !in(e.HighDB, -18, 18):
			return "eq: gains are -18 to 18 dB"
		case !in(e.LowHz, 20, 500) || !in(e.MidHz, 200, 8000) || !in(e.HighHz, 2000, 20000):
			return "eq: low_hz 20-500, mid_hz 200-8000, high_hz 2000-20000"
		}
	}
	if c := t.Compressor; c != nil && (!in(c.ThresholdDB, -60, 0) || !in(c.Ratio, 1, 20) || !in(c.MakeupDB, 0, 24)) {
		return "compressor: threshold_db -60 to 0, ratio 1 to 20, makeup_db 0 to 24"
	}
	if r := t.Reverb; r != nil && !in(r.SendDB, -60, 0) {
		return "reverb: send_db is -60 to 0"
	}
	if g := t.Delay; g != nil {
		switch {
		case (g.TimeMS == nil) == (g.Note == nil):
			return "delay: time_ms or note, one of them"
		case g.TimeMS != nil && !in(*g.TimeMS, 1, 2000):
			return "delay: time_ms is 1 to 2000"
		case g.Note != nil && !slices.Contains(Notes, *g.Note):
			return "delay: note is one of " + strings.Join(Notes, ", ")
		case !in(g.Feedback, 0, 95) || !in(g.Mix, 0, 100):
			return "delay: feedback 0 to 95, mix 0 to 100"
		}
	}
	if l := t.Limiter; l != nil {
		return checkLimiter("limiter", l)
	}
	return ""
}

func checkLimiter(where string, l *Limiter) string {
	if !in(l.CeilingDB, -12, 0) || !in(l.ReleaseMS, 1, 1000) {
		return where + ": ceiling_db -12 to 0, release_ms 1 to 1000"
	}
	return ""
}

// Check is "" or the first rule d breaks: ids unique (tracks, clips and sections share one namespace) and well formed,
// at most 16 tracks, clips in time order on their track and never overlapping, every time 0 to 3600 s, a clip's in
// before its out and fades within it, take ids as UUIDs, levels, pans and effects in range, automation points in time
// order, sections in time order, the master's target one of -14, -16, -9 or none.
func Check(d Doc) string {
	switch {
	case len(d.Tracks) > MaxTracks:
		return fmt.Sprintf("a mix has at most %d tracks", MaxTracks)
	case d.Clips() > MaxClips:
		return fmt.Sprintf("a mix has at most %d clips", MaxClips)
	case len(d.Sections) > MaxSections:
		return fmt.Sprintf("a mix has at most %d sections", MaxSections)
	case d.BPM != nil && !in(*d.BPM, 20, 300):
		return "bpm is 20 to 300"
	case !slices.Contains(ReverbKinds, d.ReverbKind):
		return "reverb_kind is one of " + strings.Join(ReverbKinds, ", ")
	}
	seen := map[string]bool{}
	id := func(where, v string) string {
		switch {
		case !idPattern.MatchString(v):
			return where + ": id must be 1-40 letters, digits, _ or -"
		case seen[v]:
			return where + ": id " + v + " is used twice"
		}
		seen[v] = true
		return ""
	}
	name := func(where, v string, n int) string {
		if strings.TrimSpace(v) == "" || len([]rune(v)) > n {
			return fmt.Sprintf("%s: name must be 1-%d characters", where, n)
		}
		return ""
	}
	for i, t := range d.Tracks {
		w := fmt.Sprintf("tracks[%d]", i)
		if why := cmp.Or(id(w, t.ID), name(w, t.Name, 80)); why != "" {
			return why
		}
		switch {
		case t.Stem != nil && !slices.Contains(Stems, *t.Stem):
			return w + ": stem is one of " + strings.Join(Stems, ", ")
		case t.Colour != nil && !slices.Contains(Colours, *t.Colour):
			return w + ": colour is one of " + strings.Join(Colours, ", ")
		case !in(t.GainDB, -60, 12):
			return w + ": gain_db is -60 to 12"
		case !in(t.Pan, -100, 100):
			return w + ": pan is -100 to 100"
		}
		if why := checkEffects(t); why != "" {
			return w + ": " + why
		}
		for lane, points := range t.Automation {
			r, ok := laneRange[lane]
			switch {
			case !ok:
				return w + ": automation lanes are " + strings.Join(Lanes, ", ")
			case len(points) > MaxPoints:
				return fmt.Sprintf("%s: automation %s has at most %d points", w, lane, MaxPoints)
			}
			for k, p := range points {
				switch {
				case !in(p.T, 0, MaxSeconds) || k > 0 && p.T <= points[k-1].T:
					return fmt.Sprintf("%s: automation %s: points in time order, 0 to 3600 s", w, lane)
				case !in(p.V, r[0], r[1]):
					return fmt.Sprintf("%s: automation %s: values are %g to %g", w, lane, r[0], r[1])
				}
			}
		}
		for k, c := range t.Clips {
			cw := fmt.Sprintf("%s.clips[%d]", w, k)
			if why := id(cw, c.ID); why != "" {
				return why
			}
			switch {
			case !uuidPattern.MatchString(c.TakeID):
				return cw + ": take ids are UUIDs"
			case !in(c.At, 0, MaxSeconds) || !in(c.In, 0, MaxSeconds) || !in(c.Out, 0, MaxSeconds) || c.End() > MaxSeconds:
				return cw + ": times are 0 to 3600 s"
			case c.Out-c.In < 0.01:
				return cw + ": out must be after in"
			case k > 0 && c.At < t.Clips[k-1].End()-1e-9:
				return cw + ": it overlaps the clip before it"
			case c.GainDB != nil && !in(*c.GainDB, -60, 12):
				return cw + ": gain_db is -60 to 12"
			case c.FadeIn != nil && !in(*c.FadeIn, 0, 10), c.FadeOut != nil && !in(*c.FadeOut, 0, 10):
				return cw + ": fades are 0 to 10 s"
			case ptr(c.FadeIn)+ptr(c.FadeOut) > c.Out-c.In+1e-9:
				return cw + ": its fades are longer than it"
			case c.Crossfade != nil && (*c.Crossfade <= 0 || *c.Crossfade > MaxCrossfade):
				return cw + ": crossfade is more than 0 and at most 1 s"
			case c.Crossfade != nil && *c.Crossfade > c.Out-c.In+1e-9:
				return cw + ": its crossfade is longer than it"
			}
		}
	}
	for i, s := range d.Sections {
		w := fmt.Sprintf("sections[%d]", i)
		if why := cmp.Or(id(w, s.ID), name(w, s.Name, 40)); why != "" {
			return why
		}
		if !in(s.At, 0, MaxSeconds) || i > 0 && s.At <= d.Sections[i-1].At {
			return w + ": sections in time order, 0 to 3600 s, one per time"
		}
	}
	m := d.Master
	switch {
	case !in(m.GainDB, -60, 12):
		return "master: gain_db is -60 to 12"
	case m.LUFS != nil && !slices.Contains(LUFS, *m.LUFS):
		return "master: lufs is -14, -16 or -9 (null: as mixed)"
	case m.Reference != nil && !uuidPattern.MatchString(m.Reference.TakeID):
		return "master: reference take_id is a UUID"
	case m.Reference != nil && !in(m.Reference.Strength, 0, 100):
		return "master: reference strength is 0 to 100"
	case m.Limiter != nil:
		return checkLimiter("master: limiter", m.Limiter)
	}
	return ""
}

func ptr(p *float64) float64 {
	if p == nil {
		return 0
	}
	return *p
}
