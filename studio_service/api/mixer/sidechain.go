package mixer

import (
	"fmt"
	"slices"
	"strconv"
)

// Sidechain (API 1.174, plan 85 §3): a compressor's key is a track's or a group's pre-fader tap (where a pre send
// leaves). Its rules, the source a deleted strip leaves, and what the render builds for the keys.

// keyedStrip is a track's or group's compressor with a key.
type keyedStrip struct {
	id, name string
	comp     *Compressor
}

// keyed are the strips whose compressor has a key, tracks then groups, in document order.
func (d *Doc) keyed() []keyedStrip {
	var out []keyedStrip
	for _, t := range d.Tracks {
		if t.Compressor != nil && t.Compressor.Key != nil {
			out = append(out, keyedStrip{t.ID, t.Name, t.Compressor})
		}
	}
	for _, b := range d.Buses {
		if b.Kind == "group" && b.Compressor != nil && b.Compressor.Key != nil {
			out = append(out, keyedStrip{b.ID, b.Name, b.Compressor})
		}
	}
	return out
}

// stripName is a track's or group's name ("" for none).
func (d *Doc) stripName(id string) string {
	if t := d.track(id); t != nil {
		return t.Name
	}
	if b := d.bus(id); b != nil && b.Kind == "group" {
		return b.Name
	}
	return ""
}

// outOf is where a track's or group's sound goes: its group's id, "" for the master.
func (d *Doc) outOf(id string) string {
	var out *string
	if t := d.track(id); t != nil {
		out = t.Out
	} else if b := d.bus(id); b != nil {
		out = b.Out
	}
	if out == nil {
		return ""
	}
	return *out
}

// checkKeys is "" or why a key breaks a rule: never the strip itself, a track or a group, and no loop through outputs
// and keys together (a group keying a strip inside it, two strips keying each other).
func (d *Doc) checkKeys() string {
	keys := d.keyed()
	for _, k := range keys {
		switch {
		case *k.comp.Key == k.id:
			return k.name + " can't key itself."
		case d.stripName(*k.comp.Key) == "":
			return "No track or group " + *k.comp.Key + "."
		}
	}
	// edges: a strip into its group, a key's source into the strip it keys
	next := func(id string) []string {
		var out []string
		if o := d.outOf(id); o != "" {
			out = append(out, o)
		}
		for _, k := range keys {
			if *k.comp.Key == id {
				out = append(out, k.id)
			}
		}
		return out
	}
	reaches := func(from, to string) bool {
		seen, todo := map[string]bool{}, []string{from}
		for len(todo) > 0 {
			id := todo[len(todo)-1]
			todo = todo[:len(todo)-1]
			if id == to {
				return true
			}
			if !seen[id] {
				seen[id] = true
				todo = append(todo, next(id)...)
			}
		}
		return false
	}
	for _, k := range keys {
		if reaches(k.id, *k.comp.Key) {
			return fmt.Sprintf("That makes a loop: %s keys %s.", d.stripName(*k.comp.Key), k.name)
		}
	}
	return ""
}

// dropKeys takes off every key on id (a track or group being deleted).
func (d *Doc) dropKeys(id string) {
	for _, k := range d.keyed() {
		if *k.comp.Key == id {
			k.comp.Key = nil
		}
	}
}

// keySounds is whether source id's tap carries sound: not muted or off, nor a group it goes through (solo aside: solo
// never silences a key); a track with clips, a group with such a track under it.
func (d Doc) keySounds(id string) bool {
	if t := d.track(id); t != nil {
		return len(t.Clips) > 0 && d.unmuted(t)
	}
	b := d.bus(id)
	if b == nil || b.Kind != "group" || !d.BusAudible(b) {
		return false
	}
	return slices.ContainsFunc(d.Tracks, func(t *Track) bool {
		return len(t.Clips) > 0 && d.unmuted(t) && slices.Contains(d.Chain(t.Out), b)
	})
}

// prefix is a track's or group's labels' prefix in a graph: t<index> or g<bus index>.
func (d Doc) prefix(id string) string {
	if i := slices.IndexFunc(d.Tracks, func(t *Track) bool { return t.ID == id }); i >= 0 {
		return "t" + strconv.Itoa(i)
	}
	return "g" + strconv.Itoa(slices.IndexFunc(d.Buses, func(b *Bus) bool { return b.ID == id }))
}

// keyExtras are what a graph of tracks (indices) and groups also builds for the keys of what it builds: each key
// source that sounds but is not in it (solo hides it, another stem has it), a group with every track that plays under
// it and the groups between; tracks in order, groups in bus order. Nothing it builds is heard (their outputs go to
// anullsink, no sends).
func (d Doc) keyExtras(tracks []int, groups []*Bus) ([]int, []*Bus) {
	built := map[string]bool{}
	for _, i := range tracks {
		built[d.Tracks[i].ID] = true
	}
	for _, b := range groups {
		built[b.ID] = true
	}
	extra := map[string]bool{}
	var need func(id string)
	need = func(id string) {
		if built[id] {
			return
		}
		built[id], extra[id] = true, true
		b := d.bus(id)
		if b == nil {
			return
		}
		for _, t := range d.Tracks {
			chain := d.Chain(t.Out)
			if k := slices.Index(chain, b); k >= 0 && len(t.Clips) > 0 && d.unmuted(t) {
				need(t.ID)
				for _, g := range chain[:k] {
					need(g.ID)
				}
			}
		}
	}
	for more := true; more; {
		more = false
		for _, k := range d.keyed() {
			if built[k.id] && k.comp.On && !built[*k.comp.Key] && d.keySounds(*k.comp.Key) {
				need(*k.comp.Key)
				more = true
			}
		}
	}
	var xt []int
	var xg []*Bus
	for i, t := range d.Tracks {
		if extra[t.ID] {
			xt = append(xt, i)
		}
	}
	for _, b := range d.Buses {
		if extra[b.ID] {
			xg = append(xg, b)
		}
	}
	return xt, xg
}

// Reads are the tracks (indices) a render of mode reads clips of: the ones it plays and the key sources it builds.
func (d Doc) Reads(mode string) []int {
	tracks := d.Rendered(mode)
	groups, _ := d.played(tracks)
	xt, _ := d.keyExtras(tracks, groups)
	out := append(slices.Clone(tracks), xt...)
	slices.Sort(out)
	return slices.Compact(out)
}
