// Package mixer is a mix's document and the named ops that edit it (contracts/README.md "Mixer", API 1.148; plan 64
// phase 2): tracks of audio clips with their strips (gain, pan, mute, solo, EQ, compressor, sends, delay, limiter,
// automation), the buses (API 1.158, plan 68: up to 4 FX buses and 4 groups), the master, sections and the tempo.
// Pure: no database. Times are seconds on the mix.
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
	MaxTracks     = 16
	MaxClips      = 1000
	MaxSections   = 64
	MaxPoints     = 500
	MaxTimePoints = 16       // a delay bus's Time lane
	MaxSeconds    = 3600.0   // every time on a mix
	MaxFX         = 4        // FX buses (API 1.158)
	MaxGroups     = 4        // groups
	MasterID      = "master" // the master's strip in an eq op
)

// Values the document takes.
var (
	Stems       = []string{"vocals", "drums", "bass", "guitar", "piano", "other"}
	Colours     = []string{"teal", "amber", "rose", "sky", "emerald", "indigo"}
	Notes       = []string{"1/4", "1/8", "1/8.", "1/16"}
	ReverbKinds = []string{"room", "hall", "plate"}
	LUFS        = []float64{-14, -16, -9}
	BusKinds    = []string{"fx", "group"}
	Effects     = []string{"reverb", "delay", "chorus"}
	BandTypes   = []string{"bell", "low_shelf", "high_shelf", "low_cut", "high_cut", "notch"}
)

var (
	idPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

// Doc is one mix (MixDoc).
type Doc struct {
	BPM      *float64  `json:"bpm,omitempty"` // absent: 120 for a synced delay
	Buses    []*Bus    `json:"buses"`         // API 1.158: FX buses and groups; their order is the strips' order
	Sections []Section `json:"sections"`
	Tracks   []*Track  `json:"tracks"`
	Master   Master    `json:"master"`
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
	Out        *string            `json:"out,omitempty"` // API 1.158: a group's id; absent: the master
	Clips      []*Clip            `json:"clips"`         // in time order, never overlapping
	EQ         *EQ                `json:"eq,omitempty"`
	Compressor *Compressor        `json:"compressor,omitempty"`
	Delay      *Delay             `json:"delay,omitempty"`
	Limiter    *Limiter           `json:"limiter,omitempty"`
	Sends      map[string]*Send   `json:"sends,omitempty"`      // API 1.158: by FX bus id
	Automation map[string][]Point `json:"automation,omitempty"` // volume (dB), pan, delay (mix %), send:<bus> (dB)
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
	// API 1.174: its own length and pitch, played from its stretch version; In and Out stay in the take's seconds
	Stretch *Stretch `json:"stretch,omitempty"`
}

// Stretch is a clip's stretch and pitch (MixStretch, API 1.174): Ratio its new length ÷ its own (0.5-2, kept to
// 0.001), Semitones its pitch (−12..12, kept to 0.01), Formants Rubber Band's preserve_formants.
type Stretch struct {
	Ratio     float64 `json:"ratio"`
	Semitones float64 `json:"semitones"`
	Formants  bool    `json:"formants"`
}

// Ratio is the clip's stretch ratio, 1 without one.
func (c *Clip) Ratio() float64 {
	if c.Stretch == nil {
		return 1
	}
	return c.Stretch.Ratio
}

// Len is the clip's length on the mix: (out − in) × its ratio.
func (c *Clip) Len() float64 { return (c.Out - c.In) * c.Ratio() }

// End is the clip's end on the mix.
func (c *Clip) End() float64 { return c.At + c.Len() }

// normStretch keeps a stretch to 0.001 and 0.01 and drops one that changes nothing (ratio 1, semitones 0).
func normStretch(c *Clip) {
	if s := c.Stretch; s != nil {
		s.Ratio, s.Semitones = math.Round(s.Ratio*1000)/1000, math.Round(s.Semitones*100)/100
		if s.Ratio == 1 && s.Semitones == 0 {
			c.Stretch = nil
		}
	}
}

// ClipName is clip k of t as the mixer says it: its track's name and its place on it ("Bass 1").
func ClipName(t *Track, k int) string { return fmt.Sprintf("%s %d", t.Name, k+1) }

// MaxCrossfade is a clip's longest crossfade, seconds.
const MaxCrossfade = 1.0

// gap is how close two clip edges count as one: under a millisecond (times are kept to it; a stretched clip's end is
// not on it, API 1.174).
const gap = 0.0009

// touches is whether clip b starts where a ends (within gap).
func touches(a, b *Clip) bool { return math.Abs(b.At-a.End()) < gap }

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
			// the next clip plays half of it before its in: from its version's in × ratio when stretched (API 1.174)
			if k+1 >= len(t.Clips) || !touches(c, t.Clips[k+1]) || t.Clips[k+1].In*t.Clips[k+1].Ratio() < *c.Crossfade/2-1e-9 {
				c.Crossfade = nil
			}
		}
	}
}

// EQ is an 8-band parametric EQ (API 1.158): always 8 bands, in order.
type EQ struct {
	On    bool   `json:"on"`
	Bands []Band `json:"bands"`
}

// Band is one EQ band: a bell, a shelf, a cut or a notch (cuts and notch have no gain).
type Band struct {
	Type string  `json:"type"`
	Hz   float64 `json:"hz"`
	DB   float64 `json:"db"`
	Q    float64 `json:"q"`
	On   bool    `json:"on"`
	// Slope is a cut's dB/oct (API 1.166): 0 (absent) is 12; 48 is four 12 dB biquads in series, Q on the last.
	Slope int `json:"slope,omitempty"`
}

// ShelfQ is a shelf's Q that is the old 3-band EQ's slope 1 (1/√2, written 0.707; rendered as slope 1).
const ShelfQ = 0.707

// Compressor is a track's or group's compressor; Key (API 1.174) a sidechain: the track or group whose pre-fader sound
// drives it (absent: itself).
type Compressor struct {
	On          bool    `json:"on"`
	ThresholdDB float64 `json:"threshold_db"`
	Ratio       float64 `json:"ratio"`
	MakeupDB    float64 `json:"makeup_db"`
	Key         *string `json:"key,omitempty"`
}

// Send is a track's or group's send to an FX bus: after the pan (post, as the old reverb send), or pre-fader (after
// the limiter, before the fader, volume lane and pan).
type Send struct {
	On     bool    `json:"on"`
	SendDB float64 `json:"send_db"`
	Pre    bool    `json:"pre"`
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
	LUFS      *float64   `json:"lufs"`         // -14, -16 or -9; null: as mixed
	EQ        *EQ        `json:"eq,omitempty"` // API 1.158: on the sum, before the fader (mix and master)
	Limiter   *Limiter   `json:"limiter,omitempty"`
	Reference *Reference `json:"reference,omitempty"`
}

// Point is one automation point: v at t seconds.
type Point struct {
	T float64 `json:"t"`
	V float64 `json:"v"`
}

// NewBands are a new EQ's bands: 1-3 the old 3-band EQ's at 0 dB (on), 4-8 off.
func NewBands() []Band {
	return []Band{{"low_shelf", 120, 0, ShelfQ, true, 0}, {"bell", 1200, 0, 1, true, 0},
		{"high_shelf", 8000, 0, ShelfQ, true, 0}, {"low_cut", 30, 0, ShelfQ, false, 0}, {"bell", 250, 0, 1, false, 0},
		{"bell", 3000, 0, 1, false, 0}, {"notch", 6000, 0, 4, false, 0}, {"high_cut", 18000, 0, ShelfQ, false, 0}}
}

// Effect defaults, as a new chip starts.
func newEQ() *EQ { return &EQ{On: true, Bands: NewBands()} }
func newCompressor() *Compressor {
	return &Compressor{On: true, ThresholdDB: -18, Ratio: 3}
}
func newSend() *Send { return &Send{On: true, SendDB: -18} }
func newDelay() *Delay {
	n := "1/8"
	return &Delay{On: true, Note: &n, Feedback: 35, Mix: 20}
}
func newLimiter() *Limiter { return &Limiter{On: true, CeilingDB: -1, ReleaseMS: 50} }

// Empty is a new mix: no tracks, FX 1 "Reverb" (Room), the master at -14 LUFS with its limiter on.
func Empty() Doc {
	lufs := -14.0
	return Doc{Buses: []*Bus{{ID: "b1", Kind: "fx", Name: "Reverb", Effect: NewEffect("reverb")}},
		Master: Master{LUFS: &lufs, Limiter: newLimiter()}}.filled()
}

// filled gives nil lists their empty value.
func (d Doc) filled() Doc {
	if d.Buses == nil {
		d.Buses = []*Bus{}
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
		for _, c := range t.Clips {
			normStretch(c)
		}
		if len(t.Automation) == 0 {
			t.Automation = nil
		}
		if len(t.Sends) == 0 {
			t.Sends = nil
		}
	}
	for _, b := range d.Buses {
		if len(b.Automation) == 0 {
			b.Automation = nil
		}
		if len(b.Sends) == 0 {
			b.Sends = nil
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

// UnmarshalJSON decodes a document strictly (unknown fields refused), the shape before API 1.158 upgraded first
// (Upgrade): a stored one, or one an agent saved and gives create_mix.
func (d *Doc) UnmarshalJSON(data []byte) error {
	data, _, err := Upgrade(data)
	if err != nil {
		return err
	}
	type plain Doc
	var p plain
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return err
	}
	*d = Doc(p).filled()
	return nil
}

// Parse decodes a stored or given document strictly (unknown fields refused; the old shape upgraded).
func Parse(data []byte) (Doc, error) {
	var d Doc
	if err := json.Unmarshal(data, &d); err != nil {
		return Doc{}, err
	}
	return d, nil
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
	for _, b := range d.Buses {
		out = append(out, b.ID)
	}
	return out
}

// FreshID is prefix plus the lowest number no id on d (nor taken) uses: t1, c3, s2, b1.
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

// checkEQ is "" or why an EQ breaks a rule: 8 bands, each a type, 20 Hz-20 kHz, ±18 dB, Q 0.1-18, slope 12 or 48.
func checkEQ(e *EQ) string {
	if len(e.Bands) != 8 {
		return "eq: 8 bands"
	}
	for i, b := range e.Bands {
		switch {
		case !slices.Contains(BandTypes, b.Type):
			return fmt.Sprintf("eq: band %d: type is one of %s", i+1, strings.Join(BandTypes, ", "))
		case !in(b.Hz, 20, 20000):
			return fmt.Sprintf("eq: band %d: hz is 20 to 20000", i+1)
		case !in(b.DB, -18, 18):
			return fmt.Sprintf("eq: band %d: db is -18 to 18", i+1)
		case !in(b.Q, 0.1, 18):
			return fmt.Sprintf("eq: band %d: q is 0.1 to 18", i+1)
		case b.Slope != 0 && b.Slope != 12 && b.Slope != 48:
			return fmt.Sprintf("eq: band %d: slope is 12 or 48", i+1)
		}
	}
	return ""
}

// checkStrip is "" or why a strip's effects break a rule (a track's or a group's; an FX bus's EQ).
func checkStrip(eq *EQ, c *Compressor, g *Delay, l *Limiter) string {
	if eq != nil {
		if why := checkEQ(eq); why != "" {
			return why
		}
	}
	if c != nil && (!in(c.ThresholdDB, -60, 0) || !in(c.Ratio, 1, 20) || !in(c.MakeupDB, 0, 24)) {
		return "compressor: threshold_db -60 to 0, ratio 1 to 20, makeup_db 0 to 24"
	}
	if g != nil {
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
	if l != nil {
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

// checkSends is "" or why sends break a rule: each to an FX bus, -60 to 0 dB.
func (d *Doc) checkSends(sends map[string]*Send) string {
	for _, id := range sortedKeys(sends) {
		if b := d.bus(id); b == nil || b.Kind != "fx" {
			return "sends: " + id + " is not an FX bus"
		}
		if s := sends[id]; s == nil || !in(s.SendDB, -60, 0) {
			return "sends: send_db is -60 to 0"
		}
	}
	return ""
}

// checkLanes is "" or why a strip's automation breaks a rule: lanes it has (laneRange), points in time order, values
// in range.
func (d *Doc) checkLanes(owner string, auto map[string][]Point) string {
	for _, lane := range sortedKeys(auto) {
		points := auto[lane]
		r, why := d.laneRange(owner, lane)
		switch {
		case why != "":
			return "automation: " + why
		case len(points) > MaxPoints:
			return fmt.Sprintf("automation %s has at most %d points", lane, MaxPoints)
		case lane == "fx:time" && len(points) > MaxTimePoints: // one echo line per point, live and in the render
			return fmt.Sprintf("automation fx:time has at most %d points", MaxTimePoints)
		}
		for k, p := range points {
			switch {
			case !in(p.T, 0, MaxSeconds) || k > 0 && p.T <= points[k-1].T:
				return fmt.Sprintf("automation %s: points in time order, 0 to 3600 s", lane)
			case !in(p.V, r[0], r[1]):
				return fmt.Sprintf("automation %s: values are %g to %g", lane, r[0], r[1])
			}
		}
	}
	return ""
}

// Check is "" or the first rule d breaks: ids unique (tracks, clips, sections and buses share one namespace) and
// well formed, at most 16 tracks, 4 FX buses and 4 groups, clips in time order on their track and never overlapping,
// every time 0 to 3600 s, a clip's in before its out and fades within it, take ids as UUIDs, levels, pans and effects
// in range, outputs to groups and no loop, sends to FX buses, lanes the strip has with points in time order, sections
// in time order, the master's target one of -14, -16, -9 or none.
func Check(d Doc) string {
	switch {
	case len(d.Tracks) > MaxTracks:
		return fmt.Sprintf("a mix has at most %d tracks", MaxTracks)
	case d.Clips() > MaxClips:
		return fmt.Sprintf("a mix has at most %d clips", MaxClips)
	case len(d.Sections) > MaxSections:
		return fmt.Sprintf("a mix has at most %d sections", MaxSections)
	case d.count("fx") > MaxFX:
		return fmt.Sprintf("a mix has at most %d FX buses", MaxFX)
	case d.count("group") > MaxGroups:
		return fmt.Sprintf("a mix has at most %d groups", MaxGroups)
	case d.BPM != nil && !in(*d.BPM, 20, 300):
		return "bpm is 20 to 300"
	}
	seen := map[string]bool{}
	id := func(where, v string) string {
		switch {
		case !idPattern.MatchString(v):
			return where + ": id must be 1-40 letters, digits, _ or -"
		case v == MasterID:
			return where + ": id master is the master's"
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
	out := func(where string, o *string) string {
		if o != nil {
			if b := d.bus(*o); b == nil || b.Kind != "group" {
				return where + ": out is a group's id"
			}
		}
		return ""
	}
	for i, b := range d.Buses {
		w := fmt.Sprintf("buses[%d]", i)
		if why := cmp.Or(id(w, b.ID), name(w, b.Name, 40), out(w, b.Out)); why != "" {
			return why
		}
		if why := b.check(&d); why != "" {
			return w + ": " + why
		}
	}
	if b := d.loop(); b != nil {
		return "buses: " + b.Name + " feeds itself"
	}
	for i, t := range d.Tracks {
		w := fmt.Sprintf("tracks[%d]", i)
		if why := cmp.Or(id(w, t.ID), name(w, t.Name, 80), out(w, t.Out)); why != "" {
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
		if why := cmp.Or(checkStrip(t.EQ, t.Compressor, t.Delay, t.Limiter), d.checkSends(t.Sends),
			d.checkLanes(t.ID, t.Automation)); why != "" {
			return w + ": " + why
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
			case k > 0 && c.At < t.Clips[k-1].End()-gap:
				return cw + ": it overlaps the clip before it"
			case c.Stretch != nil && (!in(c.Stretch.Ratio, 0.5, 2) || !in(c.Stretch.Semitones, -12, 12)):
				return cw + ": stretch: ratio 0.5 to 2, semitones -12 to 12"
			case c.GainDB != nil && !in(*c.GainDB, -60, 12):
				return cw + ": gain_db is -60 to 12"
			case c.FadeIn != nil && !in(*c.FadeIn, 0, 10), c.FadeOut != nil && !in(*c.FadeOut, 0, 10):
				return cw + ": fades are 0 to 10 s"
			case ptr(c.FadeIn)+ptr(c.FadeOut) > c.Len()+1e-9:
				return cw + ": its fades are longer than it"
			case c.Crossfade != nil && (*c.Crossfade <= 0 || *c.Crossfade > MaxCrossfade):
				return cw + ": crossfade is more than 0 and at most 1 s"
			case c.Crossfade != nil && *c.Crossfade > c.Len()+1e-9:
				return cw + ": its crossfade is longer than it"
			}
		}
	}
	if why := d.checkKeys(); why != "" {
		return why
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
	case m.EQ != nil && checkEQ(m.EQ) != "":
		return "master: " + checkEQ(m.EQ)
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
