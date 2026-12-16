package mixer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// The bus ops (API 1.158, plan 68): bus_add, bus, bus_move, bus_delete, route, send.

// BusNew is a bus as bus_add gives it (its id optional; an FX bus's effect over its type's defaults, absent a reverb).
type BusNew struct {
	ID     *string         `json:"id"`
	Kind   string          `json:"kind"`
	Name   *string         `json:"name"`
	Colour *string         `json:"colour"`
	Effect json.RawMessage `json:"effect"`
}

func opBusAdd(d *Doc, f fields) string {
	var n BusNew
	if err := strict(f.Bus, &n); err != nil {
		return "bus: " + err.Error()
	}
	switch n.Kind {
	case "fx":
		if d.count("fx") >= MaxFX {
			return fmt.Sprintf("A mix has at most %d FX buses.", MaxFX)
		}
	case "group":
		if d.count("group") >= MaxGroups {
			return fmt.Sprintf("A mix has at most %d groups.", MaxGroups)
		}
		if len(n.Effect) > 0 {
			return "A group has no effect."
		}
	default:
		return "bus: kind is fx or group"
	}
	id, why := freshID(d, n.ID, "b")
	if why != "" {
		return why
	}
	b := &Bus{ID: id, Kind: n.Kind, Colour: n.Colour}
	if n.Kind == "fx" {
		b.Effect = NewEffect("reverb")
		if len(n.Effect) > 0 {
			e, _, why := effectSet(b.Effect, n.Effect)
			if why != "" {
				return "bus.effect: " + why
			}
			b.Effect = e
		}
		b.Name = EffectName(b.Effect.Type)
	} else {
		b.Name = fmt.Sprintf("Group %d", d.count("group")+1)
	}
	if n.Name != nil {
		b.Name = strings.TrimSpace(*n.Name)
	}
	at := len(d.Buses)
	if f.After != nil {
		i := slices.IndexFunc(d.Buses, func(x *Bus) bool { return x.ID == *f.After })
		if i < 0 {
			return goneBus
		}
		at = i + 1
	}
	d.Buses = slices.Insert(d.Buses, at, b)
	return ""
}

// effectSet is e with the fields of raw over it: a type other than e's starts from that type's defaults (changed
// true); time_ms unsyncs a delay, note syncs it.
func effectSet(e *Effect, raw json.RawMessage) (*Effect, bool, string) {
	var head struct {
		Type *string `json:"type"`
	}
	if err := json.Unmarshal(raw, &head); err != nil {
		return nil, false, "an object"
	}
	out, changed := clone(e), false
	if head.Type != nil && *head.Type != e.Type {
		if !slices.Contains(Effects, *head.Type) {
			return nil, false, "type is one of " + strings.Join(Effects, ", ")
		}
		out, changed = NewEffect(*head.Type), true
	}
	why := applySet(raw, map[string]setter{
		"type": func(json.RawMessage, bool) error { return nil },
		"room": opt(&out.Room, false), "size": opt(&out.Size, false), "mix": opt(&out.Mix, false),
		"feedback": opt(&out.Feedback, false), "ping_pong": opt(&out.PingPong, false),
		"rate_hz": opt(&out.RateHz, false), "depth": opt(&out.Depth, false),
		"time_ms": func(v json.RawMessage, null bool) error {
			out.Note = nil
			return opt(&out.TimeMS, false)(v, null)
		},
		"note": func(v json.RawMessage, null bool) error {
			out.TimeMS = nil
			return opt(&out.Note, false)(v, null)
		},
	})
	return out, changed, strings.TrimPrefix(why, "set.")
}

func opBus(d *Doc, f fields) string {
	b := d.bus(f.ID)
	if b == nil {
		return goneBus
	}
	group := func(s setter) setter {
		return func(v json.RawMessage, null bool) error {
			if b.Kind != "group" {
				return fmt.Errorf("a group's, not an FX bus's")
			}
			return s(v, null)
		}
	}
	return applySet(f.Set, map[string]setter{
		"name": func(v json.RawMessage, null bool) error {
			if err := val(&b.Name)(v, null); err != nil {
				return err
			}
			b.Name = strings.TrimSpace(b.Name)
			return nil
		},
		"colour": opt(&b.Colour, false), "gain_db": val(&b.GainDB), "mute": val(&b.Mute), "off": val(&b.Off),
		"pan": group(val(&b.Pan)), "solo": group(val(&b.Solo)),
		"effect": func(v json.RawMessage, null bool) error {
			if b.Kind != "fx" {
				return fmt.Errorf("an FX bus's, not a group's")
			}
			if null {
				return errNull
			}
			e, changed, why := effectSet(b.Effect, v)
			if why != "" {
				return fmt.Errorf("%s", why)
			}
			b.Effect = e
			if changed { // another effect: its own lanes go
				maps.DeleteFunc(b.Automation, func(k string, _ []Point) bool { return strings.HasPrefix(k, "fx:") })
			}
			return nil
		},
	})
}

func opBusMove(d *Doc, f fields) string {
	i := slices.IndexFunc(d.Buses, func(x *Bus) bool { return x.ID == f.ID })
	if i < 0 {
		return goneBus
	}
	j := i + *f.By
	if j < 0 || j >= len(d.Buses) {
		return "That bus can't move further."
	}
	d.Buses[i], d.Buses[j] = d.Buses[j], d.Buses[i]
	return ""
}

// opBusDelete deletes a bus: a group's tracks and groups go to its own out; an FX bus's sends and send lanes go.
func opBusDelete(d *Doc, f fields) string {
	b := d.bus(f.ID)
	if b == nil {
		return goneBus
	}
	d.Buses = slices.DeleteFunc(d.Buses, func(x *Bus) bool { return x.ID == b.ID })
	if b.Kind == "group" {
		d.dropKeys(b.ID) // API 1.174: the compressors it keyed key themselves again
		for _, t := range d.Tracks {
			if t.Out != nil && *t.Out == b.ID {
				t.Out = b.Out
			}
		}
		for _, g := range d.Buses {
			if g.Out != nil && *g.Out == b.ID {
				g.Out = b.Out
			}
		}
		return ""
	}
	drop := func(sends map[string]*Send, auto map[string][]Point) {
		delete(sends, b.ID)
		delete(auto, "send:"+b.ID)
	}
	for _, t := range d.Tracks {
		drop(t.Sends, t.Automation)
	}
	for _, g := range d.Buses {
		drop(g.Sends, g.Automation)
	}
	return ""
}

// opRoute sets the output of tracks and groups: a group, or null for the master. A group never feeds itself, nor a
// group under it (`That makes a loop: Drums feeds Perc.`).
func opRoute(d *Doc, f fields) string {
	var to *string
	if string(bytes.TrimSpace(f.To)) != "null" {
		var id string
		if json.Unmarshal(f.To, &id) != nil {
			return "to is a group's id or null"
		}
		if g := d.bus(id); g == nil || g.Kind != "group" {
			return "That group is gone."
		}
		to = &id
	}
	for _, id := range f.Tracks {
		if t := d.track(id); t != nil {
			t.Out = to
			continue
		}
		b := d.bus(id)
		switch {
		case b == nil:
			return goneTrack
		case b.Kind == "fx":
			return "An FX bus goes to the master."
		case to != nil && *to == b.ID:
			return "A group can't feed itself."
		case to != nil && d.feeds(d.bus(*to), b):
			return fmt.Sprintf("That makes a loop: %s feeds %s.", d.bus(*to).Name, b.Name)
		}
		b.Out = to
	}
	return ""
}

// opSend sets a track's or group's send to an FX bus: the fields given over what it has (a new one: on, -18 dB,
// post); null takes it off.
func opSend(d *Doc, f fields) string {
	s := d.strip(f.From)
	switch {
	case s == nil:
		return goneTrack
	case s.sends == nil:
		return "Sends are a track's or a group's."
	}
	var id string
	if json.Unmarshal(f.Bus, &id) != nil {
		return "bus is an FX bus's id"
	}
	if b := d.bus(id); b == nil || b.Kind != "fx" {
		return "That FX bus is gone."
	}
	if string(bytes.TrimSpace(f.Set)) == "null" {
		delete(*s.sends, id)
		return ""
	}
	if *s.sends == nil {
		*s.sends = map[string]*Send{}
	}
	snd := orNew((*s.sends)[id], newSend)
	(*s.sends)[id] = snd
	return applySet(f.Set, map[string]setter{"on": val(&snd.On), "send_db": val(&snd.SendDB), "pre": val(&snd.Pre)})
}
