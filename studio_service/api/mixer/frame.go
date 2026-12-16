package mixer

import "math"

// FrameTrack is what one track plays at a time (MixFrame, API 1.149): its clip there and the second into its take,
// its level then (fader or volume lane, clip gain, fades; dB), pan, its out and sends (API 1.158), and its loudness
// estimated from its take's measured loudness (null: not measured, or nothing plays).
type FrameTrack struct {
	Track    string             `json:"track"`
	Name     string             `json:"name"`
	Audible  bool               `json:"audible"`
	Clip     *string            `json:"clip"`
	TakeID   *string            `json:"take_id"`
	OffsetS  *float64           `json:"offset_s"`
	LevelDB  *float64           `json:"level_db"`
	Pan      float64            `json:"pan"`
	Out      *string            `json:"out"`
	Sends    map[string]float64 `json:"sends"`
	DelayMix *float64           `json:"delay_mix"`
	LUFS     *float64           `json:"lufs"`
}

// FrameBus is a bus at a time (API 1.158): its level (fader or volume lane, dB), whether it passes sound, a group's
// pan and out.
type FrameBus struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Kind    string   `json:"kind"`
	Audible bool     `json:"audible"`
	LevelDB float64  `json:"level_db"`
	Pan     *float64 `json:"pan"`
	Out     *string  `json:"out"`
}

// Frame is the mix at a time: its section, every track and bus, and the master's estimated loudness and target.
type Frame struct {
	AtS     float64      `json:"at_s"`
	Section *string      `json:"section"`
	Tracks  []FrameTrack `json:"tracks"`
	Buses   []FrameBus   `json:"buses"`
	Master  FrameMaster  `json:"master"`
}

// sendsAt are a strip's sends that are on, by FX bus id: dB (or its lane) at t.
func sendsAt(sends map[string]*Send, lanes map[string][]Point, t float64) map[string]float64 {
	out := map[string]float64{}
	for id, s := range sends {
		if s != nil && s.On {
			v := s.SendDB
			if lane := lanes["send:"+id]; len(lane) > 0 {
				v = LaneAt(lane, t)
			}
			out[id] = *rounded(v)
		}
	}
	return out
}

// FrameMaster is the master at a time: its fader, the audible tracks' loudness summed (an estimate: no effects or
// pan law), its target.
type FrameMaster struct {
	GainDB float64  `json:"gain_db"`
	LUFS   *float64 `json:"lufs"`
	Target *float64 `json:"target"`
}

// FrameAt is d at t seconds; lufs is each take's measured integrated loudness (absent: not measured).
func FrameAt(d Doc, t float64, lufs map[string]float64) Frame {
	f := Frame{AtS: round(t), Tracks: []FrameTrack{}, Buses: []FrameBus{}, Master: FrameMaster{GainDB: d.Master.GainDB, Target: d.Master.LUFS}}
	for _, s := range d.Sections {
		if s.At <= t {
			f.Section = &s.Name
		}
	}
	power := 0.0
	for _, tr := range d.Tracks {
		ft := FrameTrack{Track: tr.ID, Name: tr.Name, Audible: d.Audible(tr), Pan: tr.Pan, Out: tr.Out,
			Sends: sendsAt(tr.Sends, tr.Automation, t)}
		if lane := tr.Automation["pan"]; len(lane) > 0 {
			ft.Pan = round(LaneAt(lane, t))
		}
		if dl := tr.Delay; dl != nil && dl.On {
			v := dl.Mix
			if lane := tr.Automation["delay"]; len(lane) > 0 {
				v = LaneAt(lane, t)
			}
			ft.DelayMix = rounded(v)
		}
		for _, c := range tr.Clips {
			if t < c.At || t >= c.End() {
				continue
			}
			into := t - c.At
			off := round(c.In + into/c.Ratio()) // API 1.174: a stretched clip's second of its take
			ft.Clip, ft.TakeID, ft.OffsetS = &c.ID, &c.TakeID, &off
			level := tr.GainDB
			if lane := tr.Automation["volume"]; len(lane) > 0 {
				level = LaneAt(lane, t)
			}
			level += ptr(c.GainDB)
			for _, g := range d.Chain(tr.Out) { // the groups it goes through
				level += busLevel(g, t)
			}
			fade := 1.0
			if fi := ptr(c.FadeIn); fi > 0 && into < fi {
				fade = into / fi
			}
			if fo := ptr(c.FadeOut); fo > 0 && c.End()-t < fo {
				fade = min(fade, (c.End()-t)/fo)
			}
			level = max(level+20*math.Log10(max(fade, 1e-3)), -60)
			ft.LevelDB = rounded(level)
			if l, ok := lufs[c.TakeID]; ok && l > -70 {
				ft.LUFS = rounded(l + level)
				if ft.Audible {
					power += math.Pow(10, *ft.LUFS/10)
				}
			}
		}
		f.Tracks = append(f.Tracks, ft)
	}
	for _, b := range d.Buses {
		fb := FrameBus{ID: b.ID, Name: b.Name, Kind: b.Kind, Audible: d.BusAudible(b), Out: b.Out}
		fb.LevelDB = *rounded(busLevel(b, t))
		if b.Kind == "group" {
			pan := b.Pan
			if lane := b.Automation["pan"]; len(lane) > 0 {
				pan = LaneAt(lane, t)
			}
			fb.Pan = rounded(pan)
		}
		f.Buses = append(f.Buses, fb)
	}
	if power > 0 {
		f.Master.LUFS = rounded(10*math.Log10(power) + d.Master.GainDB)
	}
	return f
}

// busLevel is bus b's fader at t: its volume lane, else its gain.
func busLevel(b *Bus, t float64) float64 {
	if lane := b.Automation["volume"]; len(lane) > 0 {
		return LaneAt(lane, t)
	}
	return b.GainDB
}

func rounded(v float64) *float64 {
	r := math.Round(v*10) / 10
	return &r
}
