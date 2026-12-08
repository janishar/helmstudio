package mixer

import "math"

// FrameTrack is what one track plays at a time (MixFrame, API 1.149): its clip there and the second into its take,
// its level then (fader or volume lane, clip gain, fades; dB), pan, sends, and its loudness estimated from its take's
// measured loudness (null: not measured, or nothing plays).
type FrameTrack struct {
	Track    string   `json:"track"`
	Name     string   `json:"name"`
	Audible  bool     `json:"audible"`
	Clip     *string  `json:"clip"`
	TakeID   *string  `json:"take_id"`
	OffsetS  *float64 `json:"offset_s"`
	LevelDB  *float64 `json:"level_db"`
	Pan      float64  `json:"pan"`
	ReverbDB *float64 `json:"reverb_db"`
	DelayMix *float64 `json:"delay_mix"`
	LUFS     *float64 `json:"lufs"`
}

// Frame is the mix at a time: its section, every track, and the master's estimated loudness and target.
type Frame struct {
	AtS     float64      `json:"at_s"`
	Section *string      `json:"section"`
	Tracks  []FrameTrack `json:"tracks"`
	Master  FrameMaster  `json:"master"`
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
	f := Frame{AtS: round(t), Tracks: []FrameTrack{}, Master: FrameMaster{GainDB: d.Master.GainDB, Target: d.Master.LUFS}}
	for _, s := range d.Sections {
		if s.At <= t {
			f.Section = &s.Name
		}
	}
	power := 0.0
	for _, tr := range d.Tracks {
		ft := FrameTrack{Track: tr.ID, Name: tr.Name, Audible: d.Audible(tr), Pan: tr.Pan}
		if lane := tr.Automation["pan"]; len(lane) > 0 {
			ft.Pan = round(LaneAt(lane, t))
		}
		if r := tr.Reverb; r != nil && r.On {
			v := r.SendDB
			if lane := tr.Automation["reverb"]; len(lane) > 0 {
				v = LaneAt(lane, t)
			}
			ft.ReverbDB = rounded(v)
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
			off := round(c.In + into)
			ft.Clip, ft.TakeID, ft.OffsetS = &c.ID, &c.TakeID, &off
			level := tr.GainDB
			if lane := tr.Automation["volume"]; len(lane) > 0 {
				level = LaneAt(lane, t)
			}
			level += ptr(c.GainDB)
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
	if power > 0 {
		f.Master.LUFS = rounded(10*math.Log10(power) + d.Master.GainDB)
	}
	return f
}

func rounded(v float64) *float64 {
	r := math.Round(v*10) / 10
	return &r
}
