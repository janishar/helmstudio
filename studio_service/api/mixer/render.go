package mixer

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
)

// The offline render of a mix (contracts/README.md "Mixer: render", API 1.149; plan 64 phase 5 and its "Render
// mapping"): one ffmpeg filter graph per output file, built here and run by the runner as a media job of kind mix.
// Every effect maps to one ffmpeg filter the web engine matches (plan 64, Render mapping).

// SampleRate is every render's rate: stereo, 16-bit WAV.
const SampleRate = 48000

// Render modes: mix (the tracks and the master fader), master (plus the reference match, the loudness target and the
// limiters), stems (each track alone through its strip, in one ZIP), send (the stems as takes, then a sequence), takes
// (API 1.154, Send to Magic: send's stems as takes, no sequence).
var RenderModes = []string{"mix", "master", "stems", "send", "takes"}

// perTrack is a mode that renders each track alone.
func perTrack(mode string) bool { return mode == "stems" || mode == "send" || mode == "takes" }

// MaxTail is the longest ring-out a render adds after the last clip (reverb and delay tails).
const MaxTail = 10.0

// Reverb rooms: the bus's impulse decays by 60 dB over Decay seconds after PreDelay of silence.
var Rooms = map[string]struct{ Decay, PreDelay float64 }{"room": {0.8, 0.005}, "plate": {1.6, 0}, "hall": {2.5, 0.02}}

// MaxTaps is the most echoes one delay renders (a feedback that would ring longer is cut there).
const MaxTaps = 32

// MaxEcho is the latest echo, seconds: aecho refuses a delay over 90 000 ms.
const MaxEcho = 90.0

// Render is a mix job's plan (cmd.media.job `mix`).
type Render struct {
	Seconds    float64   `json:"seconds"`
	SampleRate int       `json:"sample_rate"`
	Outputs    []Output  `json:"outputs"`
	Loudness   *Loudness `json:"loudness,omitempty"`
	Match      *Match    `json:"match,omitempty"`
}

// Output is one file the job writes: name "mix" or a track id, and its ffmpeg arguments ({in:n}, {out}; a master's
// filter graph holds {match} and {loudness}, which the runner fills: README, Mixer: render).
type Output struct {
	Name string   `json:"name"`
	Args []string `json:"args"`
}

// Loudness is a master's two-pass target: LUFS nil is the reference's integrated loudness.
type Loudness struct {
	LUFS *float64 `json:"lufs"`
}

// Match is a master's reference match: the input index of the reference take and the strength 0-1.
type Match struct {
	Reference int     `json:"reference"`
	Strength  float64 `json:"strength"`
}

// RenderOptions are a render's choices: its mode, a master's target (nil: the document's, or the reference's
// loudness when it matches), and each take's index in the job's inputs.
type RenderOptions struct {
	Mode string
	LUFS *float64
	// NoTarget: a master with no loudness step (as mixed; the reference match and limiters kept)
	NoTarget bool
	Inputs   map[string]int
}

// Audible is whether track t plays in a mix or master: not off or muted, and soloed when any track is.
func (d Doc) Audible(t *Track) bool {
	if t.Mute || t.Off {
		return false
	}
	return t.Solo || !slices.ContainsFunc(d.Tracks, func(o *Track) bool { return o.Solo && !o.Mute && !o.Off })
}

// Rendered are the tracks a render of mode plays: a mix or master the audible ones, stems and send every unmuted
// one; each with at least one clip.
func (d Doc) Rendered(mode string) []int {
	var out []int
	for i, t := range d.Tracks {
		if len(t.Clips) > 0 && perTrack(mode) && !t.Mute && !t.Off || len(t.Clips) > 0 && d.Audible(t) {
			out = append(out, i)
		}
	}
	return out
}

// BuildRender plans the render of d in opts.Mode. Refusals are in the mixer's words (a 422).
func BuildRender(d Doc, opts RenderOptions) (Render, error) {
	if !slices.Contains(RenderModes, opts.Mode) {
		return Render{}, errors.New("mode is mix, master, stems, send or takes")
	}
	tracks := d.Rendered(opts.Mode)
	if len(tracks) == 0 {
		return Render{}, errors.New("Nothing plays: add a clip, or unmute a track.")
	}
	tail := 0.0
	for _, i := range tracks {
		tail = max(tail, d.tail(d.Tracks[i]))
	}
	seconds := round(d.Duration() + min(tail, MaxTail))
	r := Render{Seconds: seconds, SampleRate: SampleRate}
	total := int(math.Round(seconds * SampleRate))
	if perTrack(opts.Mode) {
		for _, i := range tracks {
			g := newGraph(opts.Inputs)
			out, send := g.track(d, i, total)
			if send != "" {
				ret := g.reverb(d.ReverbKind, []string{send})
				g.add("[%s][%s]amix=inputs=2:normalize=0:duration=longest,atrim=end_sample=%d[out]", out, ret, total)
			} else {
				g.add("[%s]atrim=end_sample=%d[out]", out, total)
			}
			r.Outputs = append(r.Outputs, Output{Name: d.Tracks[i].ID, Args: g.args()})
		}
		return r, nil
	}
	g := newGraph(opts.Inputs)
	var outs, sends []string
	for _, i := range tracks {
		out, send := g.track(d, i, total)
		outs = append(outs, out)
		if send != "" {
			sends = append(sends, send)
		}
	}
	if len(sends) > 0 {
		outs = append(outs, g.reverb(d.ReverbKind, sends))
	}
	m := d.Master
	steps := []string{sum(len(outs))}
	if m.GainDB != 0 {
		steps = append(steps, "volume="+db(m.GainDB))
	}
	if opts.Mode == "master" {
		if ref := m.Reference; ref != nil && ref.Match {
			idx, ok := opts.Inputs[ref.TakeID]
			if !ok {
				return Render{}, errors.New("The reference take is gone.")
			}
			r.Match = &Match{Reference: idx, Strength: num3(ref.Strength / 100)}
			steps = append(steps, "{match}")
		}
		target := m.LUFS
		if opts.LUFS != nil {
			target = opts.LUFS
		}
		if !opts.NoTarget && (target != nil || r.Match != nil) {
			r.Loudness = &Loudness{LUFS: target}
			steps = append(steps, "{loudness}")
		}
		if l := m.Limiter; l != nil && l.On {
			steps = append(steps, limiter(l))
		}
		// the master's last stage: -1 dB, whatever came before (plan 64: alimiter -1 dBTP)
		steps = append(steps, limiter(&Limiter{On: true, CeilingDB: -1, ReleaseMS: 50}))
	}
	steps = append(steps, fmt.Sprintf("atrim=end_sample=%d", total)) // last: a limiter's look-ahead adds its latency at the end
	g.add("[%s]%s[out]", strings.Join(outs, "]["), strings.Join(steps, ","))
	r.Outputs = []Output{{Name: "mix", Args: g.args()}}
	return r, nil
}

// tail is how long track t rings after its last clip: its reverb room, its delay's last echo.
func (d Doc) tail(t *Track) float64 {
	out := 0.0
	if t.Reverb != nil && t.Reverb.On {
		room := Rooms[d.ReverbKind]
		out = room.Decay + room.PreDelay
	}
	if g := t.Delay; g != nil && g.On {
		step, decays := d.echoes(g)
		out = max(out, step*float64(len(decays)))
	}
	return out
}

// echoes are a delay's step in seconds and each echo's level: the first at full, each next one × feedback, down to
// -60 dB, at most MaxTaps, none later than MaxEcho.
func (d Doc) echoes(g *Delay) (float64, []float64) {
	step := 0.0
	if g.TimeMS != nil {
		step = *g.TimeMS / 1000
	} else {
		bpm := 120.0
		if d.BPM != nil {
			bpm = *d.BPM
		}
		step = 60 / bpm * map[string]float64{"1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25}[*g.Note]
	}
	fb := g.Feedback / 100
	decays := []float64{1}
	for len(decays) < MaxTaps && fb > 0 && decays[len(decays)-1]*fb >= 0.001 && float64(len(decays)+1)*step <= MaxEcho {
		decays = append(decays, decays[len(decays)-1]*fb)
	}
	return step, decays
}

// graph is one ffmpeg run being built: its inputs (job input index, in -i order) and its filter chains.
type graph struct {
	jobInputs map[string]int
	inputs    []int
	chains    []string
}

func newGraph(inputs map[string]int) *graph { return &graph{jobInputs: inputs} }

func (g *graph) add(format string, a ...any) { g.chains = append(g.chains, fmt.Sprintf(format, a...)) }

// input is take's stream label in this run, adding it as an input the first time.
func (g *graph) input(take string) string {
	n := g.jobInputs[take]
	i := slices.Index(g.inputs, n)
	if i < 0 {
		i = len(g.inputs)
		g.inputs = append(g.inputs, n)
	}
	return strconv.Itoa(i) + ":a:0"
}

func (g *graph) args() []string {
	args := []string{"-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-nostats"}
	for _, n := range g.inputs {
		args = append(args, "-i", "{in:"+strconv.Itoa(n)+"}")
	}
	return append(args, "-filter_complex", strings.Join(g.chains, ";"), "-map", "[out]", "-map_metadata", "-1",
		"-c:a", "pcm_s16le", "-ar", strconv.Itoa(SampleRate), "-ac", "2", "-f", "wav", "{out}")
}

// track adds track i's clips and strip, padded to total samples: its output label and its reverb send's ("" none).
func (g *graph) track(d Doc, i, total int) (string, string) {
	t := d.Tracks[i]
	p := "t" + strconv.Itoa(i)
	var clips []string
	for k, c := range t.Clips {
		// API 1.155: a crossfade widens the clip by half of it at that edge, equal power (qsin) over all of it; while
		// it plays the clip's own fade there does not
		xin, xout := Xfades(t, k)
		from, to := c.In-xin/2, c.Out+xout/2
		steps := []string{fmt.Sprintf("[%s]atrim=start=%s:end=%s", g.input(c.TakeID), num(from), num(to)), "asetpts=PTS-STARTPTS",
			"aresample=" + strconv.Itoa(SampleRate), "aformat=sample_fmts=fltp:channel_layouts=stereo"}
		if c.GainDB != nil && *c.GainDB != 0 {
			steps = append(steps, "volume="+db(*c.GainDB))
		}
		if xin > 0 {
			steps = append(steps, "afade=t=in:st=0:d="+num(xin)+":curve=qsin")
		} else if f := ptr(c.FadeIn); f > 0 {
			steps = append(steps, "afade=t=in:st=0:d="+num(f)+":curve=tri")
		}
		if xout > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=qsin", num(to-from-xout), num(xout)))
		} else if f := ptr(c.FadeOut); f > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=tri", num(c.Out-c.In-f), num(f)))
		}
		if at := int(math.Round((c.At - xin/2) * SampleRate)); at > 0 {
			steps = append(steps, fmt.Sprintf("adelay=delays=%dS:all=1", at))
		}
		label := fmt.Sprintf("%sc%d", p, k)
		g.add("%s[%s]", strings.Join(steps, ","), label)
		clips = append(clips, label)
	}
	steps := []string{fmt.Sprintf("apad=whole_len=%d", total)}
	if len(clips) > 1 {
		steps = slices.Insert(steps, 0, sum(len(clips)))
	}
	if e := t.EQ; e != nil && e.On {
		for _, b := range []struct {
			kind   string
			hz, db float64
		}{{"lowshelf", e.LowHz, e.LowDB}, {"equalizer", e.MidHz, e.MidDB}, {"highshelf", e.HighHz, e.HighDB}} {
			if b.db != 0 {
				w := "t=s:w=1" // shelves: slope 1 (Web Audio's)
				if b.kind == "equalizer" {
					w = "t=q:w=1" // the peak: Q 1
				}
				steps = append(steps, fmt.Sprintf("%s=f=%s:%s:g=%s", b.kind, num(b.hz), w, num(b.db)))
			}
		}
	}
	if c := t.Compressor; c != nil && c.On {
		steps = append(steps, fmt.Sprintf("acompressor=threshold=%s:ratio=%s:attack=3:release=250:makeup=%s:knee=8:link=maximum:detection=peak",
			num(max(lin(c.ThresholdDB), 0.000976563)), num(c.Ratio), num(lin(c.MakeupDB))))
	}
	cur := p + "s"
	g.add("[%s]%s[%s]", strings.Join(clips, "]["), strings.Join(steps, ","), cur)
	if dl := t.Delay; dl != nil && dl.On {
		cur = g.delay(d, p, cur, dl, t.Automation["delay"])
	}
	steps = nil
	if l := t.Limiter; l != nil && l.On {
		steps = append(steps, limiter(l))
	}
	if lane := t.Automation["volume"]; len(lane) > 0 {
		steps = append(steps, fmt.Sprintf("volume=eval=frame:volume='pow(10,(%s)/20)'", laneExpr(lane)))
	} else if t.GainDB != 0 {
		steps = append(steps, "volume="+db(t.GainDB))
	}
	if lane := t.Automation["pan"]; len(lane) > 0 {
		if len(steps) > 0 {
			g.add("[%s]%s[%sf]", cur, strings.Join(steps, ","), p)
			cur, steps = p+"f", nil
		}
		cur = g.pan(p, cur, "("+laneExpr(lane)+")/100")
	} else if a, b, c, e := panGains(t.Pan / 100); t.Pan != 0 {
		steps = append(steps, fmt.Sprintf("pan=stereo|c0=%s*c0+%s*c1|c1=%s*c0+%s*c1", num(a), num(b), num(e), num(c)))
	}
	if len(steps) == 0 {
		steps = []string{"anull"}
	}
	r := t.Reverb
	if r == nil || !r.On {
		g.add("[%s]%s[%so]", cur, strings.Join(steps, ","), p)
		return p + "o", ""
	}
	g.add("[%s]%s,asplit=2[%so][%sr]", cur, strings.Join(steps, ","), p, p)
	send := "volume=" + db(r.SendDB)
	if lane := t.Automation["reverb"]; len(lane) > 0 {
		send = fmt.Sprintf("volume=eval=frame:volume='pow(10,(%s)/20)'", laneExpr(lane))
	}
	g.add("[%sr]%s[%sv]", p, send, p)
	return p + "o", p + "v"
}

// delay adds a delay on cur: the dry part (1 - mix) and the echoes (mix), its lane's mix over time when it has one;
// ping-pong sends the mono sum's echoes left, right, left.
func (g *graph) delay(d Doc, p, cur string, dl *Delay, lane []Point) string {
	step, decays := d.echoes(dl)
	echo := func(from int, every int) string {
		var ds, gs []string
		for k := from; k < len(decays); k += every {
			ds, gs = append(ds, num(step*1000*float64(k+1))), append(gs, num(decays[k]))
		}
		return "aecho=0:1:" + strings.Join(ds, "|") + ":" + strings.Join(gs, "|")
	}
	mix := num(dl.Mix / 100)
	dry, wet := "volume="+num(1-dl.Mix/100), "volume="+mix
	if len(lane) > 0 {
		m := "(" + laneExpr(lane) + ")/100"
		dry, wet = "volume=eval=frame:volume='1-"+m+"'", "volume=eval=frame:volume='"+m+"'"
	}
	g.add("[%s]asplit=2[%sd][%sw]", cur, p, p)
	if dl.PingPong && len(decays) > 1 {
		g.add("[%sw]pan=mono|c0=0.5*c0+0.5*c1,asplit=2[%swl][%swr]", p, p, p)
		g.add("[%swl]%s[%sel]", p, echo(0, 2), p)
		g.add("[%swr]%s[%ser]", p, echo(1, 2), p)
		g.add("[%sel][%ser]join=inputs=2:channel_layout=stereo,%s[%sx]", p, p, wet, p)
	} else {
		g.add("[%sw]%s,%s[%sx]", p, echo(0, 1), wet, p)
	}
	g.add("[%sd]%s[%sy]", p, dry, p)
	g.add("[%sy][%sx]%s[%se]", p, p, sum(2), p)
	return p + "e"
}

// pan adds a pan that moves (expr: -1 to 1 over t) on cur, Web Audio's StereoPannerNode for a stereo input.
func (g *graph) pan(p, cur, expr string) string {
	at := func(f string) string { return fmt.Sprintf("volume=eval=frame:volume='st(0,%s);%s'", expr, f) }
	g.add("[%s]channelsplit=channel_layout=stereo[%sL][%sR]", cur, p, p)
	g.add("[%sL]asplit=2[%sL1][%sL2]", p, p, p)
	g.add("[%sR]asplit=2[%sR1][%sR2]", p, p, p)
	g.add("[%sL1]%s[%sa]", p, at("if(lte(ld(0),0),1,cos(ld(0)*PI/2))"), p)
	g.add("[%sR1]%s[%sb]", p, at("if(lte(ld(0),0),cos((ld(0)+1)*PI/2),0)"), p)
	g.add("[%sR2]%s[%sc]", p, at("if(lte(ld(0),0),sin((ld(0)+1)*PI/2),1)"), p)
	g.add("[%sL2]%s[%sq]", p, at("if(lte(ld(0),0),0,sin(ld(0)*PI/2))"), p)
	g.add("[%sa][%sb]%s[%sl]", p, p, sum(2), p)
	g.add("[%sc][%sq]%s[%sr2]", p, p, sum(2), p)
	g.add("[%sl][%sr2]join=inputs=2:channel_layout=stereo[%sp]", p, p, p)
	return p + "p"
}

// panGains are StereoPannerNode's gains for a stereo input at p (-1 to 1): out L = a·L + b·R, out R = e·L + c·R.
func panGains(p float64) (a, b, c, e float64) {
	if p <= 0 {
		x := (p + 1) * math.Pi / 2
		return 1, clean(math.Cos(x)), clean(math.Sin(x)), 0
	}
	x := p * math.Pi / 2
	return clean(math.Cos(x)), 0, 1, clean(math.Sin(x))
}

// reverb adds the reverb bus: the sends summed through the room's impulse (stereo noise falling 60 dB over its decay
// after its pre-delay, scaled to unit energy); its return's label.
func (g *graph) reverb(kind string, sends []string) string {
	room := Rooms[kind]
	pre, dec := num(room.PreDelay), num(room.Decay)
	noise := func(r string) string {
		return fmt.Sprintf("if(lt(t,%s),0,(%s)*exp(-6.907755*(t-%s)/%s))", pre, r, pre, dec)
	}
	g.add("aevalsrc=exprs='%s|%s':s=%d:d=%s[ir]", noise("2*random(0)-1"), noise("2*random(0)-1+0*random(0)"), SampleRate,
		num(room.PreDelay+room.Decay))
	in := sends[0]
	if len(sends) > 1 {
		g.add("[%s]%s[bus]", strings.Join(sends, "]["), sum(len(sends)))
		in = "bus"
	}
	g.add("[%s][ir]afir=irnorm=2:irfmt=input[rev]", in)
	return "rev"
}

// laneExpr is an automation lane as an ffmpeg expression of t: the first value before the first point, the last
// after the last, straight lines between (v0 + Σ slope·clip(t - tk, 0, dk), summed as a balanced tree: ffmpeg refuses
// an expression nested past about 100 deep).
func laneExpr(points []Point) string {
	terms := []string{num(points[0].V)}
	for k := 1; k < len(points); k++ {
		a, b := points[k-1], points[k]
		if b.V != a.V {
			terms = append(terms, fmt.Sprintf("%s*clip(t-%s,0,%s)", num((b.V-a.V)/(b.T-a.T)), num(a.T), num(b.T-a.T)))
		}
	}
	var tree func([]string) string
	tree = func(r []string) string {
		if len(r) == 1 {
			return r[0]
		}
		return "(" + tree(r[:len(r)/2]) + "+" + tree(r[len(r)/2:]) + ")"
	}
	return tree(terms)
}

// LaneAt is a lane's value at t (laneExpr's line).
func LaneAt(points []Point, t float64) float64 {
	if t <= points[0].T {
		return points[0].V
	}
	for k := 1; k < len(points); k++ {
		if t < points[k].T {
			a, b := points[k-1], points[k]
			return a.V + (b.V-a.V)*(t-a.T)/(b.T-a.T)
		}
	}
	return points[len(points)-1].V
}

func limiter(l *Limiter) string {
	return fmt.Sprintf("alimiter=limit=%s:attack=5:release=%s:level=false:latency=true", num(lin(l.CeilingDB)), num(l.ReleaseMS))
}

// sum mixes n streams as they are (no normalising), as long as the longest.
func sum(n int) string { return fmt.Sprintf("amix=inputs=%d:normalize=0:duration=longest", n) }

func lin(dB float64) float64 { return math.Pow(10, dB/20) }

func db(v float64) string { return num(v) + "dB" }

// num writes a number the way ffmpeg reads it: 6 places, no exponent, no trailing zeros.
func num(v float64) string {
	if math.Abs(v) < 1e-9 {
		return "0"
	}
	return strings.TrimRight(strings.TrimRight(strconv.FormatFloat(v, 'f', 6, 64), "0"), ".")
}

func num3(v float64) float64 { return math.Round(v*1000) / 1000 }

// clean is v with float noise under 1e-9 taken off (cos(π/2)).
func clean(v float64) float64 {
	if math.Abs(v) < 1e-9 {
		return 0
	}
	return v
}
