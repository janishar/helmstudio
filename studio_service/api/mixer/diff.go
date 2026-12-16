package mixer

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
)

// IDDiff is what changed of one kind, by id, in document order.
type IDDiff struct {
	Added   []string `json:"added"`
	Removed []string `json:"removed"`
	Changed []string `json:"changed"`
}

// Diff is MixDiff: tracks (their strips, not their clips), clips, sections and buses (API 1.158).
type Diff struct {
	Tracks   IDDiff `json:"tracks"`
	Clips    IDDiff `json:"clips"`
	Sections IDDiff `json:"sections"`
	Buses    IDDiff `json:"buses"`
}

// byID is each item's JSON by its id, and the ids in order.
func byID[T any](items []T, id func(T) string) (map[string]string, []string) {
	out, order := map[string]string{}, []string{}
	for _, it := range items {
		data, _ := json.Marshal(it)
		out[id(it)], order = string(data), append(order, id(it))
	}
	return out, order
}

func diffBy[T any](a, b []T, id func(T) string) IDDiff {
	was, wasOrder := byID(a, id)
	now, nowOrder := byID(b, id)
	out := IDDiff{Added: []string{}, Removed: []string{}, Changed: []string{}}
	for _, k := range nowOrder {
		if old, ok := was[k]; !ok {
			out.Added = append(out.Added, k)
		} else if old != now[k] {
			out.Changed = append(out.Changed, k)
		}
	}
	for _, k := range wasOrder {
		if _, ok := now[k]; !ok {
			out.Removed = append(out.Removed, k)
		}
	}
	return out
}

// strips are d's tracks without their clips.
func strips(d Doc) []Track {
	out := []Track{}
	for _, t := range d.Tracks {
		s := *t
		s.Clips = nil
		out = append(out, s)
	}
	return out
}

// clipsOf are d's clips with their track.
type placed struct {
	Track string `json:"track"`
	Clip
}

func clipsOf(d Doc) []placed {
	out := []placed{}
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			out = append(out, placed{t.ID, *c})
		}
	}
	return out
}

// DiffDocs is what changed from a to b.
func DiffDocs(a, b Doc) Diff {
	return Diff{
		Tracks:   diffBy(strips(a), strips(b), func(t Track) string { return t.ID }),
		Clips:    diffBy(clipsOf(a), clipsOf(b), func(c placed) string { return c.ID }),
		Sections: diffBy(a.Sections, b.Sections, func(s Section) string { return s.ID }),
		Buses:    diffBy(a.Buses, b.Buses, func(x *Bus) string { return x.ID }),
	}
}

// DB is a level as the mixer says it: "−4.5 dB".
func DB(v float64) string { return strings.ReplaceAll(fmt.Sprintf("%.1f dB", v), "-", "−") }

// PanText is a pan as the strip says it: L12, C, R18.
func PanText(v float64) string {
	switch n := math.Round(v); {
	case n < 0:
		return fmt.Sprintf("L%d", int(-n))
	case n > 0:
		return fmt.Sprintf("R%d", int(n))
	}
	return "C"
}

// lufsText is a master target: "−14 LUFS", "as mixed".
func lufsText(p *float64) string {
	if p == nil {
		return "as mixed"
	}
	return strings.ReplaceAll(fmt.Sprintf("%g LUFS", *p), "-", "−")
}

func same(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

// stripView is a track's or bus's strip as Describe compares it.
type stripView struct {
	name, look       string
	gain, pan        float64
	mute, solo, off  bool
	out              *string
	eq               *EQ
	comp, delay, lim any
	key              *string // the compressor's key (API 1.174), apart from comp
	effect           *Effect
	sends            map[string]*Send
	lanes            map[string][]Point
}

func trackView(t *Track) stripView {
	comp, key := unkeyed(t.Compressor)
	return stripView{t.Name, string(must([]any{t.Stem, t.Colour})), t.GainDB, t.Pan, t.Mute, t.Solo, t.Off, t.Out, t.EQ,
		comp, t.Delay, t.Limiter, key, nil, t.Sends, t.Automation}
}

func busView(b *Bus) stripView {
	comp, key := unkeyed(b.Compressor)
	return stripView{b.Name, string(must(b.Colour)), b.GainDB, b.Pan, b.Mute, b.Solo, b.Off, b.Out, b.EQ, comp,
		b.Delay, b.Limiter, key, b.Effect, b.Sends, b.Automation}
}

// unkeyed is a compressor without its key (as any: nil for none), and its key.
func unkeyed(c *Compressor) (any, *string) {
	if c == nil {
		return nil, nil
	}
	x := *c
	x.Key = nil
	return &x, c.Key
}

// StretchText is a stretch as the clip's badge says it: "120 % · +2 st", "80 %", "−1.5 st".
func StretchText(s *Stretch) string {
	var out []string
	if s.Ratio != 1 {
		out = append(out, fmt.Sprintf("%g %%", math.Round(s.Ratio*1000)/10))
	}
	if s.Semitones != 0 {
		out = append(out, strings.ReplaceAll(fmt.Sprintf("%+g st", s.Semitones), "-", "−"))
	}
	return strings.Join(out, " · ")
}

// stripOf is a track's or group's name on a, else on b.
func stripOf(a, b Doc, id string) string {
	return cmp.Or(b.stripName(id), a.stripName(id), id)
}

// busName is bus id's name on a, else on b.
func busName(a, b Doc, id *string) string {
	if id == nil {
		return "Master"
	}
	if x := b.bus(*id); x != nil {
		return x.Name
	}
	if x := a.bus(*id); x != nil {
		return x.Name
	}
	return *id
}

// laneName is a lane as the mixer says it: volume, pan, delay, send to Hall, Size.
func laneName(a, b Doc, lane string) string {
	if id, ok := strings.CutPrefix(lane, "send:"); ok {
		return "send to " + busName(a, b, &id)
	}
	if p, ok := strings.CutPrefix(lane, "fx:"); ok {
		return EffectName(p)
	}
	return lane
}

// bandText is a band as the EQ says it: "Bell 350 Hz −3 dB", "Low cut 30 Hz", "off".
func bandText(b Band) string {
	if !b.On {
		return "off"
	}
	kind := strings.ReplaceAll(EffectName(b.Type), "_", " ")
	hz := fmt.Sprintf("%g Hz", b.Hz)
	if b.Hz >= 1000 {
		hz = fmt.Sprintf("%g kHz", math.Round(b.Hz/100)/10)
	}
	if b.Type == "low_cut" || b.Type == "high_cut" {
		if b.Slope == 48 {
			return kind + " " + hz + " 48 dB/oct"
		}
		return kind + " " + hz
	}
	if b.Type == "notch" {
		return kind + " " + hz
	}
	return kind + " " + hz + " " + strings.ReplaceAll(fmt.Sprintf("%g dB", b.DB), "-", "−")
}

// describeStrip adds what changed on one strip (was nil: new).
func describeStrip(add func(string, ...any), a, b Doc, was, now stripView) {
	n := now.name
	if was.name != n {
		add("renamed %s to %s", was.name, n)
	}
	if was.gain != now.gain {
		add("%s volume %s → %s", n, strings.TrimSuffix(DB(was.gain), " dB"), DB(now.gain))
	}
	if was.pan != now.pan {
		add("%s pan %s → %s", n, PanText(was.pan), PanText(now.pan))
	}
	for _, x := range []struct {
		on, was bool
		yes, no string
	}{{now.mute, was.mute, "muted", "unmuted"}, {now.solo, was.solo, "soloed", "unsoloed"}, {now.off, was.off, "turned off", "turned on"}} {
		if x.on != x.was {
			add("%s %s", map[bool]string{true: x.yes, false: x.no}[x.on], n)
		}
	}
	if was.look != now.look {
		add("%s look", n)
	}
	if !same(was.out, now.out) {
		add("%s → %s", n, busName(a, b, now.out))
	}
	if !same(was.effect, now.effect) && now.effect != nil {
		add("%s %s", n, EffectName(now.effect.Type))
	}
	if was.eq == nil && now.eq != nil { // a new EQ: its bands that moved from the new EQ's
		if was.eq = newEQ(); same(was.eq, now.eq) {
			add("%s EQ", n)
		}
	}
	switch {
	case same(was.eq, now.eq):
	case now.eq == nil:
		add("%s EQ reset", n)
	case was.eq.On != now.eq.On:
		add("%s EQ", n)
	default:
		for i, band := range now.eq.Bands {
			if i < len(was.eq.Bands) && was.eq.Bands[i] != band {
				add("%s EQ band %d %s", n, i+1, bandText(band))
			}
		}
	}
	if !same(was.key, now.key) && now.comp != nil { // API 1.174 (a compressor reset says itself)
		switch {
		case now.key != nil:
			add("%s compressor keyed by %s", n, stripOf(a, b, *now.key))
		case was.key != nil && b.stripName(*was.key) == "":
			add("%s key off (%s deleted)", n, stripOf(a, b, *was.key))
		default:
			add("%s compressor key off", n)
		}
	}
	for _, e := range []struct {
		name     string
		was, now any
	}{{"Comp", was.comp, now.comp}, {"Delay", was.delay, now.delay}, {"Limiter", was.lim, now.lim}} {
		switch {
		case same(e.now, e.was):
		case string(must(e.now)) == "null":
			add("%s %s reset", n, e.name)
		default:
			add("%s %s", n, e.name)
		}
	}
	for _, id := range slices.Sorted(maps.Keys(merged(was.sends, now.sends))) {
		s, w := now.sends[id], was.sends[id]
		switch {
		case same(s, w):
		case s == nil:
			add("%s send to %s removed", n, busName(a, b, &id))
		case w != nil && w.Pre != s.Pre && w.SendDB == s.SendDB && w.On == s.On:
			add("%s send to %s %s", n, busName(a, b, &id), map[bool]string{true: "pre-fader", false: "post-fader"}[s.Pre])
		case !s.On:
			add("%s send to %s off", n, busName(a, b, &id))
		default:
			add("%s send to %s %s%s", n, busName(a, b, &id), DB(s.SendDB), map[bool]string{true: " pre-fader", false: ""}[s.Pre])
		}
	}
	for _, lane := range slices.Sorted(maps.Keys(merged(was.lanes, now.lanes))) {
		pts, old := now.lanes[lane], was.lanes[lane]
		switch {
		case same(pts, old):
		case len(pts) == 0:
			add("%s %s automation cleared", n, laneName(a, b, lane))
		default:
			add("%s %s automation %d point%s", n, laneName(a, b, lane), len(pts), plural(len(pts)))
		}
	}
}

// merged is every key of x and y.
func merged[V any](x, y map[string]V) map[string]bool {
	out := map[string]bool{}
	for k := range x {
		out[k] = true
	}
	for k := range y {
		out[k] = true
	}
	return out
}

// Describe is what changed from a to b in the mixer's words (History's line for an Assistant edit, the card's
// Change): "Drums volume −1.5 → −4.5 dB; Rain volume automation 4 points; Snare → Drums; New FX bus Wide (Chorus)".
func Describe(a, b Doc) string {
	var out []string
	add := func(format string, args ...any) { out = append(out, fmt.Sprintf(format, args...)) }
	for _, t := range b.Tracks {
		was := a.track(t.ID)
		if was == nil {
			add("added %s", t.Name)
			continue
		}
		describeStrip(add, a, b, trackView(was), trackView(t))
	}
	for _, t := range a.Tracks {
		if b.track(t.ID) == nil {
			add("removed %s", t.Name)
		}
	}
	if order := func(d Doc) []string {
		var ids []string
		for _, t := range d.Tracks {
			if a.track(t.ID) != nil && b.track(t.ID) != nil {
				ids = append(ids, t.ID)
			}
		}
		return ids
	}; !slices.Equal(order(a), order(b)) {
		add("moved tracks")
	}
	for _, x := range b.Buses {
		was := a.bus(x.ID)
		switch {
		case was != nil:
			describeStrip(add, a, b, busView(was), busView(x))
		case x.Kind == "fx":
			add("New FX bus %s (%s)", x.Name, EffectName(x.Effect.Type))
		default:
			add("New group %s", x.Name)
		}
	}
	for _, x := range a.Buses {
		if b.bus(x.ID) == nil {
			add("removed %s", x.Name)
		}
	}
	if order := func(d Doc) []string {
		var ids []string
		for _, x := range d.Buses {
			if a.bus(x.ID) != nil && b.bus(x.ID) != nil {
				ids = append(ids, x.ID)
			}
		}
		return ids
	}; !slices.Equal(order(a), order(b)) {
		add("moved buses")
	}
	c := DiffDocs(a, b).Clips
	for _, t := range b.Tracks { // API 1.174: a stretch is named, not counted as a changed clip
		for k, x := range t.Clips {
			was, on := a.clip(x.ID)
			if was == nil || same(was.Stretch, x.Stretch) {
				continue
			}
			if x.Stretch == nil {
				add("%s stretch off", ClipName(t, k))
			} else {
				add("%s stretch %s", ClipName(t, k), StretchText(x.Stretch))
			}
			y := *was
			if y.Stretch = x.Stretch; on.ID == t.ID && same(y, *x) {
				c.Changed = slices.DeleteFunc(c.Changed, func(id string) bool { return id == x.ID })
			}
		}
	}
	for _, x := range []struct {
		n    int
		verb string
	}{{len(c.Added), "added"}, {len(c.Changed), "changed"}, {len(c.Removed), "removed"}} {
		if x.n > 0 {
			add("%s %d clip%s", x.verb, x.n, plural(x.n))
		}
	}
	m, w := b.Master, a.Master
	if m.GainDB != w.GainDB {
		add("master volume %s → %s", strings.TrimSuffix(DB(w.GainDB), " dB"), DB(m.GainDB))
	}
	if !same(m.LUFS, w.LUFS) {
		add("master to %s", lufsText(m.LUFS))
	}
	if !same(m.EQ, w.EQ) {
		add("master EQ")
	}
	if !same(m.Limiter, w.Limiter) {
		add("master limiter")
	}
	if !same(m.Reference, w.Reference) {
		add("master reference")
	}
	if s := DiffDocs(a, b).Sections; len(s.Added)+len(s.Changed)+len(s.Removed) > 0 {
		add("sections")
	}
	if !same(a.BPM, b.BPM) {
		add("tempo")
	}
	if len(out) == 0 {
		return "no change"
	}
	if verb, _, _ := strings.Cut(out[0], " "); slices.Contains(verbs, verb) { // a track's name stays as it is
		out[0] = strings.ToUpper(out[0][:1]) + out[0][1:]
	}
	return strings.Join(out, "; ")
}

// verbs are Describe's own first words, capitalised when they start it.
var verbs = []string{"added", "removed", "renamed", "moved", "changed", "muted", "unmuted", "soloed", "unsoloed", "master",
	"sections", "tempo", "turned"}

func must(v any) []byte { data, _ := json.Marshal(v); return data }

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}
