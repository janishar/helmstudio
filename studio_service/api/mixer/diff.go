package mixer

import (
	"encoding/json"
	"fmt"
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

// Diff is MixDiff: tracks (their strips, not their clips), clips and sections.
type Diff struct {
	Tracks   IDDiff `json:"tracks"`
	Clips    IDDiff `json:"clips"`
	Sections IDDiff `json:"sections"`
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

// effectNames are a strip's chips in its order, with their field.
var effectNames = []struct {
	name string
	get  func(*Track) any
}{
	{"EQ", func(t *Track) any { return t.EQ }},
	{"Comp", func(t *Track) any { return t.Compressor }},
	{"Reverb", func(t *Track) any { return t.Reverb }},
	{"Delay", func(t *Track) any { return t.Delay }},
	{"Limiter", func(t *Track) any { return t.Limiter }},
}

// Describe is what changed from a to b in the mixer's words (History's line for an Assistant edit, the card's
// Change): "Drums volume −1.5 → −4.5 dB; Rain volume automation 4 points".
func Describe(a, b Doc) string {
	var out []string
	add := func(format string, args ...any) { out = append(out, fmt.Sprintf(format, args...)) }
	for _, t := range b.Tracks {
		was := a.track(t.ID)
		if was == nil {
			add("added %s", t.Name)
			continue
		}
		if was.Name != t.Name {
			add("renamed %s to %s", was.Name, t.Name)
		}
		if was.GainDB != t.GainDB {
			add("%s volume %s → %s", t.Name, strings.TrimSuffix(DB(was.GainDB), " dB"), DB(t.GainDB))
		}
		if was.Pan != t.Pan {
			add("%s pan %s → %s", t.Name, PanText(was.Pan), PanText(t.Pan))
		}
		for _, x := range []struct {
			on, was bool
			yes, no string
		}{{t.Mute, was.Mute, "muted", "unmuted"}, {t.Solo, was.Solo, "soloed", "unsoloed"}, {t.Off, was.Off, "turned off", "turned on"}} {
			if x.on != x.was {
				add("%s %s", map[bool]string{true: x.yes, false: x.no}[x.on], t.Name)
			}
		}
		if !same(was.Stem, t.Stem) || !same(was.Colour, t.Colour) {
			add("%s look", t.Name)
		}
		for _, e := range effectNames {
			now, old := e.get(t), e.get(was)
			switch {
			case same(now, old):
			case string(must(now)) == "null":
				add("%s %s reset", t.Name, e.name)
			default:
				add("%s %s", t.Name, e.name)
			}
		}
		for _, lane := range Lanes {
			now, old := t.Automation[lane], was.Automation[lane]
			switch {
			case same(now, old):
			case len(now) == 0:
				add("%s %s automation cleared", t.Name, lane)
			default:
				add("%s %s automation %d point%s", t.Name, lane, len(now), plural(len(now)))
			}
		}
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
	c := DiffDocs(a, b).Clips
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
	if !same(m.Limiter, w.Limiter) {
		add("master limiter")
	}
	if !same(m.Reference, w.Reference) {
		add("master reference")
	}
	if s := DiffDocs(a, b).Sections; len(s.Added)+len(s.Changed)+len(s.Removed) > 0 {
		add("sections")
	}
	if !same(a.BPM, b.BPM) || a.ReverbKind != b.ReverbKind {
		add("tempo and reverb room")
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
	"sections", "tempo"}

func must(v any) []byte { data, _ := json.Marshal(v); return data }

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}
