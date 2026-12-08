package mixer

import (
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Buses (API 1.156, plan 68): an FX bus is one effect its sends feed, its return into the master; a group sums the
// tracks and groups routed to it through a strip like a track's into its out (the master or a parent group).

// Bus is an FX bus or a group (MixBus).
type Bus struct {
	ID         string             `json:"id"`
	Kind       string             `json:"kind"` // fx | group
	Name       string             `json:"name"`
	Colour     *string            `json:"colour,omitempty"`
	GainDB     float64            `json:"gain_db"`
	Pan        float64            `json:"pan,omitempty"` // a group's
	Mute       bool               `json:"mute"`
	Solo       bool               `json:"solo,omitempty"` // a group's: solos everything under it
	Off        bool               `json:"off,omitempty"`  // kept in place, silent
	Out        *string            `json:"out,omitempty"`  // a group's parent group; absent: the master
	Effect     *Effect            `json:"effect,omitempty"`
	EQ         *EQ                `json:"eq,omitempty"`
	Compressor *Compressor        `json:"compressor,omitempty"` // a group's
	Delay      *Delay             `json:"delay,omitempty"`      // a group's
	Limiter    *Limiter           `json:"limiter,omitempty"`    // a group's
	Sends      map[string]*Send   `json:"sends,omitempty"`      // a group's, by FX bus id
	Automation map[string][]Point `json:"automation,omitempty"` // volume; a group's pan, delay, send:<bus>; an FX bus's fx:<param>
}

// Effect is an FX bus's effect (MixEffect): a reverb (room, size %, mix %), a delay at 100 % wet (time_ms or note,
// feedback %, ping_pong) or a chorus (rate_hz, depth %); only its type's fields.
type Effect struct {
	Type     string   `json:"type"`
	Room     *string  `json:"room,omitempty"`
	Size     *float64 `json:"size,omitempty"` // % of the room's decay
	Mix      *float64 `json:"mix,omitempty"`  // % wet against the bus's own input
	TimeMS   *float64 `json:"time_ms,omitempty"`
	Note     *string  `json:"note,omitempty"`
	Feedback *float64 `json:"feedback,omitempty"`
	PingPong *bool    `json:"ping_pong,omitempty"`
	RateHz   *float64 `json:"rate_hz,omitempty"`
	Depth    *float64 `json:"depth,omitempty"`
}

// NewEffect is an effect of type at its defaults: Reverb Room 100 % 100 %; Delay 1/4, 35 %, ping-pong off; Chorus
// 0.8 Hz, 40 %.
func NewEffect(kind string) *Effect {
	f := func(v float64) *float64 { return &v }
	switch kind {
	case "delay":
		n, pp := "1/4", false
		return &Effect{Type: kind, Note: &n, Feedback: f(35), PingPong: &pp}
	case "chorus":
		return &Effect{Type: kind, RateHz: f(0.8), Depth: f(40)}
	}
	room := "room"
	return &Effect{Type: "reverb", Room: &room, Size: f(100), Mix: f(100)}
}

// FXParams are each effect's lanes (fx:<param>) and their ranges.
var FXParams = map[string][]struct {
	Name   string
	Lo, Hi float64
}{
	"reverb": {{"size", 50, 200}, {"mix", 0, 100}},
	"delay":  {{"time", 1, 2000}, {"feedback", 0, 95}},
	"chorus": {{"rate", 0.1, 10}, {"depth", 0, 100}},
}

// EffectName is an effect's name as the mixer says it.
func EffectName(kind string) string { return strings.ToUpper(kind[:1]) + kind[1:] }

func (e *Effect) check() string {
	has := map[string]bool{"room": e.Room != nil, "size": e.Size != nil, "mix": e.Mix != nil, "time_ms": e.TimeMS != nil,
		"note": e.Note != nil, "feedback": e.Feedback != nil, "ping_pong": e.PingPong != nil, "rate_hz": e.RateHz != nil,
		"depth": e.Depth != nil}
	own := map[string][]string{"reverb": {"room", "size", "mix"}, "delay": {"time_ms", "note", "feedback", "ping_pong"},
		"chorus": {"rate_hz", "depth"}}[e.Type]
	if own == nil {
		return "effect: type is one of " + strings.Join(Effects, ", ")
	}
	for _, k := range slices.Sorted(maps.Keys(has)) {
		if has[k] && !slices.Contains(own, k) {
			return fmt.Sprintf("effect: a %s has no %s", e.Type, k)
		}
	}
	switch e.Type {
	case "reverb":
		switch {
		case e.Room == nil || !slices.Contains(ReverbKinds, *e.Room):
			return "effect: room is one of " + strings.Join(ReverbKinds, ", ")
		case e.Size == nil || !in(*e.Size, 50, 200):
			return "effect: size is 50 to 200"
		case e.Mix == nil || !in(*e.Mix, 0, 100):
			return "effect: mix is 0 to 100"
		}
	case "delay":
		switch {
		case (e.TimeMS == nil) == (e.Note == nil):
			return "effect: time_ms or note, one of them"
		case e.TimeMS != nil && !in(*e.TimeMS, 1, 2000):
			return "effect: time_ms is 1 to 2000"
		case e.Note != nil && !slices.Contains(Notes, *e.Note):
			return "effect: note is one of " + strings.Join(Notes, ", ")
		case e.Feedback == nil || !in(*e.Feedback, 0, 95):
			return "effect: feedback is 0 to 95"
		case e.PingPong == nil:
			return "effect: ping_pong is required"
		}
	default:
		switch {
		case e.RateHz == nil || !in(*e.RateHz, 0.1, 10):
			return "effect: rate_hz is 0.1 to 10"
		case e.Depth == nil || !in(*e.Depth, 0, 100):
			return "effect: depth is 0 to 100"
		}
	}
	return ""
}

// check is "" or why b breaks a rule of its kind.
func (b *Bus) check(d *Doc) string {
	switch {
	case !slices.Contains(BusKinds, b.Kind):
		return "kind is fx or group"
	case b.Colour != nil && !slices.Contains(Colours, *b.Colour):
		return "colour is one of " + strings.Join(Colours, ", ")
	case !in(b.GainDB, -60, 12):
		return "gain_db is -60 to 12"
	case !in(b.Pan, -100, 100):
		return "pan is -100 to 100"
	}
	if b.Kind == "fx" {
		switch {
		case b.Effect == nil:
			return "an FX bus has an effect"
		case b.Pan != 0 || b.Solo || b.Out != nil || b.Compressor != nil || b.Delay != nil || b.Limiter != nil || b.Sends != nil:
			return "an FX bus has an effect, an EQ, a fader and mute (no pan, solo, out, compressor, delay, limiter or sends)"
		}
		return cmp.Or(b.Effect.check(), checkStrip(b.EQ, nil, nil, nil), d.checkLanes(b.ID, b.Automation))
	}
	if b.Effect != nil {
		return "a group has no effect"
	}
	return cmp.Or(checkStrip(b.EQ, b.Compressor, b.Delay, b.Limiter), d.checkSends(b.Sends), d.checkLanes(b.ID, b.Automation))
}

func (d *Doc) bus(id string) *Bus {
	for _, b := range d.Buses {
		if b.ID == id {
			return b
		}
	}
	return nil
}

// Bus is bus id (nil: none).
func (d *Doc) Bus(id string) *Bus { return d.bus(id) }

func (d *Doc) count(kind string) int {
	n := 0
	for _, b := range d.Buses {
		if b.Kind == kind {
			n++
		}
	}
	return n
}

// loop is a group that feeds itself through its outs, else nil.
func (d *Doc) loop() *Bus {
	for _, b := range d.Buses {
		seen := map[string]bool{}
		for g := b; g != nil && g.Out != nil; g = d.bus(*g.Out) {
			if seen[g.ID] {
				return b
			}
			seen[g.ID] = true
		}
	}
	return nil
}

// Chain are the groups out leads through, nearest first (a track's or a group's out).
func (d *Doc) Chain(out *string) []*Bus {
	var chain []*Bus
	for out != nil && len(chain) <= len(d.Buses) {
		g := d.bus(*out)
		if g == nil {
			break
		}
		chain = append(chain, g)
		out = g.Out
	}
	return chain
}

// feeds is whether group a is under group b (b is in a's chain).
func (d *Doc) feeds(a, b *Bus) bool {
	return slices.ContainsFunc(d.Chain(a.Out), func(x *Bus) bool { return x.ID == b.ID })
}

// soloing is whether any track or group is soloed and plays: not muted or off, nor any group it goes through.
func (d Doc) soloing() bool {
	plays := func(out *string) bool {
		return !slices.ContainsFunc(d.Chain(out), func(g *Bus) bool { return g.Mute || g.Off })
	}
	return slices.ContainsFunc(d.Tracks, func(o *Track) bool { return o.Solo && !o.Mute && !o.Off && plays(o.Out) }) ||
		slices.ContainsFunc(d.Buses, func(b *Bus) bool {
			return b.Kind == "group" && b.Solo && !b.Mute && !b.Off && plays(b.Out)
		})
}

// Audible is whether track t plays in a mix or master: not off or muted, nor any group it goes through; soloed
// (itself or a group it goes through) when any track or group is.
func (d Doc) Audible(t *Track) bool {
	if t.Mute || t.Off {
		return false
	}
	soloed := t.Solo
	for _, g := range d.Chain(t.Out) {
		if g.Mute || g.Off {
			return false
		}
		soloed = soloed || g.Solo
	}
	return soloed || !d.soloing()
}

// BusAudible is whether bus b passes sound: not off or muted, nor (a group) any group it goes through. FX returns
// are solo-safe.
func (d Doc) BusAudible(b *Bus) bool {
	if b.Mute || b.Off {
		return false
	}
	return !slices.ContainsFunc(d.Chain(b.Out), func(g *Bus) bool { return g.Mute || g.Off })
}

// laneRange is a lane's values on owner (a track, group or FX bus), or why owner has no such lane: volume (dB), pan,
// delay (mix %), send:<fx bus> (dB) on tracks and groups; volume and fx:<param> of its effect on an FX bus.
func (d *Doc) laneRange(owner, lane string) ([2]float64, string) {
	b := d.bus(owner)
	if b != nil && b.Kind == "fx" {
		if lane == "volume" {
			return [2]float64{-60, 12}, ""
		}
		p, ok := strings.CutPrefix(lane, "fx:")
		if !ok {
			return [2]float64{}, "an FX bus's lanes are volume and fx:<param>"
		}
		kind := ""
		if b.Effect != nil {
			kind = b.Effect.Type
		}
		for _, x := range FXParams[kind] {
			if x.Name == p {
				return [2]float64{x.Lo, x.Hi}, ""
			}
		}
		return [2]float64{}, fmt.Sprintf("%s is a %s: no %s lane.", b.Name, kind, EffectName(p))
	}
	switch lane {
	case "volume":
		return [2]float64{-60, 12}, ""
	case "pan":
		return [2]float64{-100, 100}, ""
	case "delay":
		return [2]float64{0, 100}, ""
	}
	if id, ok := strings.CutPrefix(lane, "send:"); ok {
		if fx := d.bus(id); fx != nil && fx.Kind == "fx" {
			return [2]float64{-60, 0}, ""
		}
		return [2]float64{}, "send:" + id + " is not an FX bus"
	}
	return [2]float64{}, "lanes are volume, pan, delay and send:<fx bus>"
}

// sortedKeys are m's keys, sorted.
func sortedKeys[V any](m map[string]V) []string { return slices.Sorted(maps.Keys(m)) }
